#!/usr/bin/env python3
"""Owner-local native messaging worker for Project-only Auto Continue.

Reuses the installed OmniMCP transport; never exports cookies, device profiles,
verification material, or user messages to Brave. All writes are at-most-once.
"""
from __future__ import annotations

import json
import os
import re
import sqlite3
import stat
import struct
import sys
import threading
import time
import uuid
from pathlib import Path

UUID = re.compile(r"^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$")
PROJECT = re.compile(r"^g-p-[a-fA-F0-9]{32}$")
MAX_INPUT = 4096
MAX_RUNNING = 12


class Scheduler:
    def __init__(self, path: Path, backend):
        path = Path(path)
        path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        try:
            directory_fd = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
            try:
                if os.fstat(directory_fd).st_uid != os.getuid():
                    raise PermissionError("Private state directory must be user-owned")
                # OmniMCP can create the parent before this host starts, using
                # the caller's default mode. Restrict this dedicated app root.
                os.fchmod(directory_fd, 0o700)
            finally:
                os.close(directory_fd)
        except OSError as exc:
            raise PermissionError("Private state directory required") from exc
        if path.is_symlink():
            raise PermissionError("Refusing symlink database")
        self.db = sqlite3.connect(path, check_same_thread=False)
        os.chmod(path, 0o600)
        self.db.row_factory = sqlite3.Row
        self.db.executescript("""
            PRAGMA journal_mode=WAL;
            PRAGMA synchronous=FULL;
            CREATE TABLE IF NOT EXISTS runs(
                chat TEXT PRIMARY KEY, project TEXT NOT NULL, scope TEXT NOT NULL,
                run_id TEXT NOT NULL, phase TEXT NOT NULL,
                last_final TEXT, expected_user TEXT,
                next_at INTEGER, submitted_at INTEGER, stream_done_at INTEGER,
                sent INTEGER NOT NULL DEFAULT 0, attempted INTEGER NOT NULL DEFAULT 0,
                updated_at INTEGER NOT NULL, reason TEXT NOT NULL DEFAULT ''
            );
        """)
        if "stream_done_at" not in {r["name"] for r in self.db.execute("PRAGMA table_info(runs)")}:
            self.db.execute("ALTER TABLE runs ADD COLUMN stream_done_at INTEGER")
        if "start_id" not in {r["name"] for r in self.db.execute("PRAGMA table_info(runs)")}:
            self.db.execute("ALTER TABLE runs ADD COLUMN start_id TEXT")
        self.db.commit()
        self.db.execute(
            "UPDATE runs SET phase='reconciling',next_at=NULL,reason='Read-only check of submitted user ID after restart' "
            "WHERE phase='sending' AND attempted=1"
        )
        self.db.execute(
            "UPDATE runs SET phase='review',next_at=NULL,reason='Process restarted during unverified submit; inspect chat' "
            "WHERE phase='sending' AND attempted=0"
        )
        self.db.commit()
        self.lock = threading.RLock()
        self.backend = backend

    def _row(self, chat):
        return self.db.execute("SELECT * FROM runs WHERE chat=?", (chat,)).fetchone()

    def _public(self, row):
        if row is None:
            return None
        return dict(chat=row["chat"], project=row["project"], runId=row["run_id"],
                    phase=row["phase"], nextAt=row["next_at"] or 0,
                    sent=row["sent"], reason=row["reason"], updatedAt=row["updated_at"])

    def status(self, chat):
        with self.lock:
            return self._public(self._row(chat))

    def active_chats(self):
        with self.lock:
            return [r["chat"] for r in self.db.execute(
                "SELECT chat FROM runs WHERE phase IN ('waiting','sending','verifying','reconciling')"
            ).fetchall()]

    def _set(self, chat, phase, **fields):
        with self.lock:
            if not self._row(chat):
                return None
            allowed = {"next_at", "last_final", "expected_user", "sent", "attempted",
                       "submitted_at", "stream_done_at", "reason"}
            if set(fields) - allowed:
                raise ValueError("Unknown state field")
            changes = {"phase": phase, "updated_at": int(time.time() * 1000), **fields}
            columns = ",".join(k + "=?" for k in changes)
            self.db.execute("UPDATE runs SET " + columns + " WHERE chat=?",
                            (*changes.values(), chat))
            self.db.commit()
            return self._public(self._row(chat))

    def start(self, chat, project, *, now=None, start_id=None, restart_of=None, restart_phase=None):
        start_id = start_id or str(uuid.uuid4())
        if not isinstance(start_id, str) or not UUID.fullmatch(start_id):
            raise ValueError("Valid start_id required")
        now = int(time.time() * 1000) if now is None else int(now)
        if not isinstance(chat, str) or not UUID.fullmatch(chat) or not isinstance(project, str) or not PROJECT.fullmatch(project):
            raise ValueError("Expected existing UUID Project chat")
        configured, scope = self.backend.binding()
        if project != configured:
            raise ValueError("Project mismatch; this backend cannot control the selected chat")
        with self.lock:
            old = self._row(chat)
            if old and (old["scope"] != scope or old["project"] != project):
                return self._set(chat, "review", next_at=None,
                                 reason="Authenticated Project/account changed")
            if old and old["start_id"] == start_id:
                return self._public(old)
            if old and old["phase"] in ("waiting", "sending", "verifying", "reconciling"):
                if old["scope"] != scope:
                    return self._set(chat, "review", next_at=None, reason="Authenticated account changed")
                return self._public(old)
            if old and old["phase"] == "review":
                raise ValueError("Uncertain prior send; inspect the chat before restarting")
            # Fresh request IDs alone do not authorize reviving a terminal run.
            # The caller must have observed that exact terminal run first.
            if old and old["phase"] in ("stopped", "paused"):
                if restart_of != old["run_id"] or restart_phase != old["phase"]:
                    raise ValueError("Terminal run requires confirmed restart fence")
            elif restart_of is not None or restart_phase is not None:
                raise ValueError("Restart fence is stale or no terminal run exists")
            if len(self.active_chats()) >= MAX_RUNNING:
                raise ValueError("Native agent concurrent chat limit reached")
            self.db.execute("INSERT OR REPLACE INTO runs("
                            "chat,project,scope,run_id,phase,last_final,expected_user,next_at,"
                            "submitted_at,sent,attempted,updated_at,reason,start_id) "
                            "VALUES(?,?,?,?,'waiting',NULL,NULL,NULL,NULL,0,0,?,?,?)",
                            (chat, project, scope, str(uuid.uuid4()), now,
                             "Waiting for verified final text", start_id))
            self.db.commit()
        return self.status(chat)

    def stop(self, chat):
        with self.lock:
            row = self._row(chat)
            if not row:
                return None
            if row["phase"] in ("sending", "verifying", "reconciling"):
                return self._set(chat, "review", next_at=None, reason="Possible attempted send; inspect chat")
            return self._set(chat, "stopped", next_at=None, reason="Stopped by user")

    def step(self, chat, *, now=None):
        synthetic_now = now is not None
        now = int(time.time() * 1000) if now is None else int(now)
        with self.lock:
            row = self._row(chat)
            if not row or row["phase"] not in ("waiting", "verifying", "reconciling"):
                return self._public(row)
            configured, scope = self.backend.binding()
            if configured != row["project"] or scope != row["scope"]:
                return self._set(chat, "review", next_at=None, reason="Configured Project/account changed")
            run = row["run_id"]
            phase = row["phase"]
            expected = row["expected_user"] if phase in ("verifying", "reconciling") else None
        try:
            observation = self.backend.observe(chat, expected_user=expected, expected_scope=scope)
            kind = observation.get("kind")
            fid = observation.get("final_id")
            with self.lock:
                row = self._row(chat)
                if not row or row["run_id"] != run or row["phase"] != phase:
                    return self._public(row)
                if kind == "empty":
                    return self._set(chat, "stopped", next_at=None, reason="Assistant final reply is empty")
                if kind != "nonempty" or not isinstance(fid, str) or not fid:
                    if (phase == "verifying" and kind == "pending" and
                            observation.get("user") == expected and expected and
                            row["stream_done_at"] is not None and
                            now - row["stream_done_at"] >= 5000):
                        return self._set(chat, "stopped", next_at=None,
                                         reason="Completed native stream had no final text")
                    if phase in ("verifying", "reconciling") and now - (row["submitted_at"] or now) > 180000:
                        return self._set(chat, "review", next_at=None, reason="Submitted final is unverified; no replay")
                    return self._public(row)
                if phase in ("verifying", "reconciling"):
                    self._set(chat, "waiting", last_final=fid, expected_user=None,
                              next_at=now + 5000,
                              sent=row["sent"] + (1 if phase == "reconciling" else 0),
                              reason="Verified final; continue in 5 seconds")
                    return self.status(chat)
                if row["last_final"] != fid or row["next_at"] is None:
                    return self._set(chat, "waiting", last_final=fid,
                                     next_at=now + 5000,
                                     reason="Verified final; continue in 5 seconds")
                if now < row["next_at"]:
                    return self._public(row)
                if self.backend.binding() != (configured, scope):
                    return self._set(chat, "review", next_at=None,
                                     reason="Authenticated Project/account changed after read")
                user_id = str(uuid.uuid4())
                self._set(chat, "sending", expected_user=user_id, attempted=0,
                          submitted_at=now, stream_done_at=None, next_at=None, reason="Submission intent recorded")
            def attempted():
                with self.lock:
                    current = self._row(chat)
                    if current and current["run_id"] == run and current["phase"] == "sending":
                        self._set(chat, "sending", attempted=1, reason="One POST attempted; no automatic retry")
            self.backend.submit(chat, user_id, attempted, expected_scope=scope)
            done_at = now if synthetic_now else int(time.time() * 1000)
            with self.lock:
                current = self._row(chat)
                if current and current["run_id"] == run and current["phase"] == "sending":
                    return self._set(chat, "verifying", stream_done_at=done_at,
                                     sent=current["sent"] + 1,
                                     reason="Stream complete; verifying exact user final")
                return self._public(current)
        except Exception as exc:
            with self.lock:
                current = self._row(chat)
                if not current or current["run_id"] != run or current["phase"] not in ("waiting", "sending", "verifying", "reconciling"):
                    return self._public(current)
                # No automatic replay after a possible POST, regardless of error.
                attempted = current["phase"] in ("sending", "verifying", "reconciling") or current["attempted"]
                return self._set(chat, "review" if attempted else "paused", next_at=None,
                                 reason=("Delivery uncertain; inspect the chat" if attempted else
                                         "Read/authentication unavailable; inspect OmniMCP setup"))

class OmniBackend:
    def __init__(self, state: Path):
        from omnimcp.core.execution import Context
        from omnimcp.core.state import Store
        self.base_context = Context(Store(state / "omni-context"))
        self.base_context.deadline = float("inf")

    def binding(self):
        from omnimcp.adapters import chatgpt as api
        from omnimcp.chatgpt_protocol import scope_for
        s = api.load_session(require_ticket=False)
        if s.get("authentication") != "http_vm_v1":
            raise ValueError("OmniMCP browser-free HTTP setup required")
        return s["project_id"], scope_for(s)

    def _context(self, seconds=90):
        from omnimcp.core.execution import Context
        ctx = Context(self.base_context.store)
        ctx.deadline = time.monotonic() + seconds
        return ctx

    def observe(self, chat, expected_user=None, expected_scope=None):
        from omnimcp.adapters import chatgpt as api
        from omnimcp.chatgpt_auth import renew
        from omnimcp.chatgpt_protocol import scope_for
        ctx = self._context(75)
        session = renew(ctx, api.session_path(), ctx.deadline, integrity=False)
        if expected_scope and scope_for(session) != expected_scope:
            raise ValueError("Authenticated account changed during read")
        transport = api.Transport(session, ctx, ctx.deadline)
        conversation = api._conversation(transport, chat)
        mapping = conversation.get("mapping")
        if not isinstance(mapping, dict):
            return {"kind": "unknown"}
        node = conversation.get("current_node")
        seen = set()
        candidates = []
        latest = None
        while isinstance(node, str) and node not in seen and len(seen) < 50000:
            seen.add(node)
            m = (mapping.get(node) or {}).get("message") or {}
            if m.get("author", {}).get("role") == "user":
                latest = m.get("id")
                break
            if (m.get("author", {}).get("role") == "assistant"
                and m.get("recipient") == "all"
                and m.get("channel") in (None, "final")
                and m.get("end_turn") is True
                and m.get("status") == "finished_successfully"
                and not m.get("metadata", {}).get("is_visually_hidden_from_conversation")):
                candidates.append(m)
            node = (mapping.get(node) or {}).get("parent")
        if not latest:
            return {"kind": "unknown"}
        if expected_user and latest != expected_user:
            return {"kind": "other-user"}
        if not candidates:
            return {"kind": "pending", "user": latest}
        m = candidates[0]
        contents = m.get("content") or {}
        parts = contents.get("parts")
        if contents.get("attachments") or m.get("metadata", {}).get("attachments"):
            kind = "nonempty"
        elif isinstance(parts, list):
            if any((isinstance(p, str) and p.strip()) or (isinstance(p, dict) and p)
                   for p in parts):
                kind = "nonempty"
            elif contents.get("content_type") == "text" and all(isinstance(p, str) for p in parts):
                kind = "empty"
            else:
                kind = "unknown"
        elif isinstance(contents.get("text"), str):
            kind = "nonempty" if contents["text"].strip() else "empty"
        else:
            kind = "unknown"
        return {"kind": kind, "final_id": m.get("id"), "user": latest}

    def submit(self, chat, user_id, on_attempt, expected_scope=None):
        from omnimcp.adapters import chatgpt as api
        from omnimcp.chatgpt_protocol import scope_for
        ctx = self._context(600)
        project, scope = self.binding()
        if expected_scope and scope != expected_scope:
            raise ValueError("Authenticated account changed before submission")

        class Progress:
            def __init__(self, base):
                self.base = base
                self.chatgpt_message_id = user_id
                self.chatgpt_expected_scope = expected_scope or scope
                self.chatgpt_require_idle = True
            def __getattr__(self, key):
                return getattr(self.base, key)
            def progress(self, value):
                if value.get("submitted"):
                    on_attempt()

        result = api.run(Progress(ctx), "continue", conversation_id=chat, timeout_s=600)
        if result.get("status") != "ok" or not result.get("stream_done") or result.get("submitted_message_id") != user_id:
            raise RuntimeError("Unconfirmed submission")

def main():
    db = Path(os.environ.get("LC5S_AGENT_DB") or
              Path.home() / ".local/state/leader-auto-continue/agent.sqlite3")
    engine = Scheduler(db, OmniBackend(db.parent))
    write_lock = threading.Lock()
    busy = set()
    running = True

    def send_reply(value):
        raw = json.dumps(value, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
        with write_lock:
            sys.stdout.buffer.write(struct.pack("<I", len(raw)) + raw)
            sys.stdout.buffer.flush()

    def worker():
        while running:
            for chat in engine.active_chats():
                if chat in busy:
                    continue
                if len(busy) >= MAX_RUNNING:
                    break
                busy.add(chat)
                def handle(one):
                    try:
                        engine.step(one)
                    finally:
                        busy.discard(one)
                threading.Thread(target=handle, args=(chat,), daemon=True).start()
            time.sleep(1)

    threading.Thread(target=worker, daemon=True).start()
    while True:
        header = sys.stdin.buffer.read(4)
        if not header:
            break
        if len(header) != 4:
            break
        length = struct.unpack("<I", header)[0]
        if length < 1 or length > MAX_INPUT:
            break
        data = sys.stdin.buffer.read(length)
        if len(data) != length:
            break
        request_id = None
        try:
            payload = json.loads(data)
            request_id = payload.get("id")
            op = payload.get("op")
            chat = payload.get("chat")
            if op == "hello":
                project, _ = engine.backend.binding()
                result = {"ok": True, "project": project, "mode": "omnimcp-project"}
            elif op == "start":
                start_id = payload.get("startId")
                if not isinstance(start_id, str) or not UUID.fullmatch(start_id):
                    raise ValueError("Fresh startId required")
                result = {"ok": True, "state": engine.start(
                    chat, payload.get("project"), start_id=start_id,
                    restart_of=payload.get("restartOf"), restart_phase=payload.get("restartPhase"))}
            elif op == "status":
                if not isinstance(chat, str) or not UUID.fullmatch(chat):
                    raise ValueError("Invalid chat")
                result = {"ok": True, "state": engine.status(chat)}
            elif op == "stop":
                if not isinstance(chat, str) or not UUID.fullmatch(chat):
                    raise ValueError("Invalid chat")
                result = {"ok": True, "state": engine.stop(chat)}
            else:
                raise ValueError("Unsupported operation")
        except Exception as exc:
            result = {"ok": False, "error": ("Unsupported or unavailable: " + type(exc).__name__)}
        send_reply({"id": request_id, **result})
    running = False

if __name__ == "__main__":
    main()
