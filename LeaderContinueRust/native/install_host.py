#!/usr/bin/env python3
"""Register the Project-only OmniMCP native host for an explicitly trusted Brave extension."""
from __future__ import annotations
import argparse
import json
import os
import re
import shlex
import stat
import subprocess
import tempfile
from pathlib import Path

HOST_NAME = "com.yesko.leader_continue"
ID_RE = re.compile(r"^[a-p]{32}$")


def install(extension_id: str, python_path: Path, host_path: Path, home: Path):
    if not ID_RE.fullmatch(extension_id):
        raise ValueError("Extension ID must be 32 lowercase a-p characters")
    python_path = python_path.expanduser().absolute()
    if not python_path.exists():
        raise ValueError("Installed OmniMCP Python executable unavailable")
    host_path = host_path.resolve(strict=True)
    if python_path.is_dir() or not os.access(python_path, os.X_OK):
        raise ValueError("Installed OmniMCP Python executable unavailable")
    subprocess.run([str(python_path), "-c", "import omnimcp.adapters.chatgpt"], check=True,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10)
    if host_path.name != "agent_host.py" or not host_path.is_file():
        raise ValueError("Unexpected host source")
    wrapper = host_path.with_name("run_host.sh")
    source = "#!/bin/sh\nexec " + shlex.quote(str(python_path)) + " " + shlex.quote(str(host_path)) + "\n"
    fd, temp = tempfile.mkstemp(dir=host_path.parent, prefix=".native-")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(source)
        os.chmod(temp, 0o700)
        os.replace(temp, wrapper)
    finally:
        if os.path.exists(temp):
            os.unlink(temp)
    target_dir = home / ".config/BraveSoftware/Brave-Browser/NativeMessagingHosts"
    target_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
    if target_dir.is_symlink() or target_dir.stat().st_uid != os.getuid():
        raise PermissionError("Native host directory must belong to current user")
    config = {
        "name": HOST_NAME,
        "description": "Owner-local Project-only Auto Continue using OmniMCP",
        "path": str(wrapper),
        "type": "stdio",
        "allowed_origins": ["chrome-extension://" + extension_id + "/"],
    }
    dest = target_dir / (HOST_NAME + ".json")
    if dest.is_symlink():
        raise PermissionError("Refusing symlink NativeMessaging manifest")
    fd, temp = tempfile.mkstemp(dir=target_dir, prefix=".lc5s-")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(config, f, indent=2)
            f.write("\n")
        os.chmod(temp, 0o600)
        os.replace(temp, dest)
    finally:
        if os.path.exists(temp):
            os.unlink(temp)
    return dest


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--extension-id", required=True)
    parser.add_argument("--omnimcp-python", required=True)
    args = parser.parse_args()
    dest = install(args.extension_id, Path(args.omnimcp_python),
                   Path(__file__).with_name("agent_host.py"), Path.home())
    print("Native Messaging host registered:", dest)


if __name__ == "__main__":
    main()
