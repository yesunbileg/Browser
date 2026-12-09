import tempfile
import unittest
from pathlib import Path

from agent_host import Scheduler
from install_host import install
import json
import os
import shutil
import stat
import sys


CHAT = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
PROJECT = "g-p-6b0f75f0a1808191b3b68be868dec682"


class FakeBackend:
    def __init__(self):
        self.project = PROJECT
        self.scope = "binding-1"
        self.observation = {"kind": "nonempty", "user": "previous-user", "final_id": "first-answer"}
        self.sent = []
        self.fail = None

    def binding(self):
        return self.project, self.scope

    def observe(self, chat, expected_user=None, expected_scope=None):
        if expected_user is not None and self.observation.get("user") != expected_user:
            return {"kind": "other-user"}
        return dict(self.observation)

    def submit(self, chat, user_id, on_attempt, expected_scope=None):
        on_attempt()
        self.sent.append((chat, user_id))
        if self.fail:
            raise RuntimeError(self.fail)
        self.observation = {
            "kind": "nonempty",
            "user": user_id,
            "final_id": "answer-" + str(len(self.sent)),
        }


class TestAgentScheduler(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.backend = FakeBackend()
        self.worker = Scheduler(Path(self.tmp.name) / "state.sqlite3", self.backend)

    def test_preexisting_owner_owned_private_state_root_is_restricted(self):
        folder = Path(self.tmp.name) / "leader-auto-continue"
        folder.mkdir(mode=0o755)
        folder.chmod(0o755)
        self.assertEqual(stat.S_IMODE(folder.stat().st_mode), 0o755)
        db = Scheduler(folder / "agent.sqlite3", self.backend)
        self.assertIsNone(db.status(CHAT))
        self.assertEqual(stat.S_IMODE(folder.stat().st_mode), 0o700)

    def test_five_second_queue_no_repeat_and_stop(self):
        a = self.worker.start(CHAT, PROJECT, now=1000)
        self.assertEqual(a["phase"], "waiting")
        self.worker.step(CHAT, now=1000)
        self.worker.step(CHAT, now=5999)
        self.assertEqual(self.backend.sent, [])
        self.worker.step(CHAT, now=6000)
        self.assertEqual(len(self.backend.sent), 1)
        self.assertEqual(self.worker.status(CHAT)["phase"], "verifying")
        self.worker.step(CHAT, now=6001)
        self.assertEqual(self.worker.status(CHAT)["phase"], "waiting")
        self.worker.step(CHAT, now=11000)
        self.assertEqual(len(self.backend.sent), 1)
        self.worker.stop(CHAT)
        self.worker.step(CHAT, now=20000)
        self.assertEqual(len(self.backend.sent), 1)

    def test_stale_start_delivery_never_reopens_stopped_run(self):
        activation = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
        a = self.worker.start(CHAT, PROJECT, now=1000, start_id=activation)
        self.assertEqual(a["phase"], "waiting")
        first_run = a["runId"]
        self.worker.stop(CHAT)
        replay = self.worker.start(CHAT, PROJECT, now=1100, start_id=activation)
        self.assertEqual(replay["phase"], "stopped")
        self.assertEqual(replay["runId"], first_run)
        with self.assertRaises(ValueError):
            self.worker.start(CHAT, PROJECT, now=1150,
                start_id="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb")
        self.assertEqual(self.worker.status(CHAT)["phase"], "stopped")
        fresh = self.worker.start(CHAT, PROJECT, now=1200,
               start_id="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", restart_of=first_run, restart_phase="stopped")
        self.assertEqual(fresh["phase"], "waiting")
        self.assertNotEqual(fresh["runId"], first_run)

    def test_restart_fence_rejects_wrong_stopped_and_paused_identity(self):
        one = self.worker.start(CHAT, PROJECT, now=100)
        self.worker.stop(CHAT)
        with self.assertRaises(ValueError):
            self.worker.start(CHAT, PROJECT, now=200,
                restart_of="cccccccc-cccc-4ccc-8ccc-cccccccccccc")
        self.assertEqual(self.worker.status(CHAT)["phase"], "stopped")
        two = self.worker.start(CHAT, PROJECT, now=300, restart_of=one["runId"], restart_phase="stopped")
        self.worker._set(CHAT, "paused", next_at=None, reason="Read unavailable")
        with self.assertRaises(ValueError):
            self.worker.start(CHAT, PROJECT, now=400, restart_of=one["runId"], restart_phase="stopped")
        self.assertEqual(self.worker.status(CHAT)["phase"], "paused")
        with self.assertRaises(ValueError):
            self.worker.start(CHAT, PROJECT, now=450, restart_of=two["runId"], restart_phase="stopped")
        self.assertEqual(self.worker.status(CHAT)["phase"], "paused")
        resumed = self.worker.start(CHAT, PROJECT, now=500, restart_of=two["runId"], restart_phase="paused")
        self.assertNotEqual(resumed["runId"], two["runId"])
        self.assertEqual(self.backend.sent, [])

    def test_replayed_start_id_does_not_ignore_account_change(self):
        identifier = "dddddddd-dddd-4ddd-8ddd-dddddddddddd"
        self.worker.start(CHAT, PROJECT, now=1000, start_id=identifier)
        self.backend.scope = "different-user"
        result = self.worker.start(CHAT, PROJECT, now=1001, start_id=identifier)
        self.assertEqual(result["phase"], "review")
        self.assertEqual(self.backend.sent, [])

    def test_blank_final_stops_without_sending(self):
        self.backend.observation = {"kind": "empty", "user": "u", "final_id": "f"}
        self.worker.start(CHAT, PROJECT, now=5)
        self.worker.step(CHAT, now=10)
        self.assertEqual(self.worker.status(CHAT)["phase"], "stopped")
        self.assertEqual(self.backend.sent, [])

    def test_mismatch_project_refused_before_record_or_network(self):
        with self.assertRaises(ValueError):
            self.worker.start(CHAT, "g-p-other", now=5)
        self.assertIsNone(self.worker.status(CHAT))

    def test_binding_change_prevents_submission(self):
        self.worker.start(CHAT, PROJECT, now=100)
        self.worker.step(CHAT, now=100)
        self.backend.scope = "different-user"
        self.worker.step(CHAT, now=5200)
        self.assertEqual(self.backend.sent, [])
        self.assertEqual(self.worker.status(CHAT)["phase"], "review")

    def test_account_changes_after_read_but_before_send_no_post(self):
        self.worker.start(CHAT, PROJECT, now=100)
        self.worker.step(CHAT, now=100)
        original = self.backend.observe
        def flip(chat, expected_user=None, expected_scope=None):
            result = original(chat, expected_user=expected_user, expected_scope=expected_scope)
            self.backend.scope = "new-user"
            return result
        self.backend.observe = flip
        self.worker.step(CHAT, now=5100)
        self.assertEqual(self.backend.sent, [])
        self.assertEqual(self.worker.status(CHAT)["phase"], "review")

    def test_failed_after_attempt_never_replays(self):
        self.worker.start(CHAT, PROJECT, now=100)
        self.worker.step(CHAT, now=100)
        self.backend.fail = "auth challenge"
        self.worker.step(CHAT, now=5100)
        self.assertEqual(self.worker.status(CHAT)["phase"], "review")
        self.backend.fail = None
        self.worker.step(CHAT, now=99999)
        self.assertEqual(len(self.backend.sent), 1)

    def test_restart_refuses_uncertain_submission(self):
        self.worker.start(CHAT, PROJECT, now=100)
        self.worker.step(CHAT, now=100)
        self.worker._set(CHAT, "sending", attempted=0)
        second = Scheduler(Path(self.tmp.name) / "state.sqlite3", self.backend)
        self.assertEqual(second.status(CHAT)["phase"], "review")
        second.step(CHAT, now=8000)
        self.assertEqual(self.backend.sent, [])

    def test_restart_reconciles_exact_submitted_final_without_replaying_old_post(self):
        self.worker.start(CHAT, PROJECT, now=100)
        self.worker._set(CHAT, "sending", attempted=1, expected_user="issued-user",
                         submitted_at=5100)
        self.backend.observation = {"kind": "nonempty", "user": "issued-user", "final_id": "confirmed-recovered"}
        second = Scheduler(Path(self.tmp.name) / "state.sqlite3", self.backend)
        self.assertEqual(second.status(CHAT)["phase"], "reconciling")
        run_id = second.status(CHAT)["runId"]
        self.assertEqual(second.start(CHAT, PROJECT)["runId"], run_id)
        self.assertEqual(second.status(CHAT)["phase"], "reconciling")
        second.step(CHAT, now=5500)
        state = second.status(CHAT)
        self.assertEqual(state["phase"], "waiting")
        self.assertEqual(state["sent"], 1)
        self.assertEqual(self.backend.sent, [], "only read-only reconciliation occurred")
        second.step(CHAT, now=10499)
        self.assertEqual(self.backend.sent, [])
        second.step(CHAT, now=10500)
        self.assertEqual(len(self.backend.sent), 1, "new final permits one new request")

    def test_stream_done_and_matching_pending_user_stops_as_blank_after_settlement(self):
        self.worker.start(CHAT, PROJECT, now=100)
        self.worker.step(CHAT, now=100)
        def pending_submit(chat, user_id, on_attempt, expected_scope=None):
            on_attempt()
            self.backend.sent.append((chat, user_id))
            self.backend.observation = {"kind": "pending", "user": user_id}
        self.backend.submit = pending_submit
        self.worker.step(CHAT, now=5100)
        self.assertEqual(self.worker.status(CHAT)["phase"], "verifying")
        self.worker.step(CHAT, now=10099)
        self.assertEqual(self.worker.status(CHAT)["phase"], "verifying")
        self.worker.step(CHAT, now=10100)
        self.assertEqual(self.worker.status(CHAT)["phase"], "stopped")
        self.assertEqual(self.worker.status(CHAT)["sent"], 1)
        self.assertEqual(len(self.backend.sent), 1)

    def test_native_registration_explicit_extension_allowlist(self):
        home = Path(self.tmp.name) / "home"
        home.mkdir(mode=0o700)
        staged_host = Path(self.tmp.name) / "agent_host.py"
        shutil.copy2(Path(__file__).with_name("agent_host.py"), staged_host)
        path = install("nmbhcpfoallmhldgnleopoooolfdejhd",
                       Path(sys.executable), staged_host, home)
        record = json.loads(path.read_text())
        self.assertEqual(record["allowed_origins"], ["chrome-extension://nmbhcpfoallmhldgnleopoooolfdejhd/"])
        self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
        self.assertTrue(Path(record["path"]).is_file())
        with self.assertRaises(ValueError):
            install("not-a-real-extension", Path(sys.executable),
                    staged_host, home)

    def test_stop_during_send_is_review(self):
        self.worker.start(CHAT, PROJECT, now=100)
        self.worker._set(CHAT, "sending", attempted=1)
        self.assertEqual(self.worker.stop(CHAT)["phase"], "review")


if __name__ == "__main__":
    unittest.main()
