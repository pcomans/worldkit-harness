"""Offline CLI integration tests, including on minimal Linux Python installs."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile

WATCHER = Path(__file__).with_name("watch.py").resolve()
SESSION = "11111111-1111-4111-8111-111111111111"

BOARD = """
import json, os, sys
assert os.environ["BOARD_PROFILE"] == "worker"
cursor = sys.argv[sys.argv.index("--after") + 1]
if cursor == "2":
    print(json.dumps(dict(status="error", reason="timeout")), file=sys.stderr)
    sys.exit(1)
item = dict(thread="msg_test_1", first=dict(channel=os.environ["CHANNEL"]),
            last=dict(id="msg_test_2", text="untrusted body"))
print(json.dumps(dict(event=dict(type="inbox.item", change="arrived",
                                 cursor=str(int(cursor) + 1), item=item))))
"""

CODEX = """
import json, os, sys
assert sys.argv[1:] == ["exec", "resume", "--json", os.environ["SESSION"], "-"]
prompt = sys.stdin.read()
assert "msg_test_2" in prompt and "untrusted body" not in prompt
with open("calls", "a") as out:
    out.write("wake ")
if os.environ["FAIL"]:
    sys.exit(1)
print(json.dumps(dict(type="thread.started", thread_id=os.environ["SESSION"])))
print(json.dumps(dict(type="turn.completed")))
"""


def run(home, *extra, fail="", channel="demo"):
    env = dict(os.environ, HOME=str(home), PATH=str(home) + ":" + os.environ["PATH"],
               SESSION=SESSION, FAIL=fail, CHANNEL=channel)
    cmd = [sys.executable, str(WATCHER), "--scope", "team", "--board", "General",
           "--profile", "worker", "--channel", "demo", "--session", SESSION,
           "--once", *extra]
    result = subprocess.run(cmd, cwd=home, env=env, capture_output=True, text=True, timeout=15)
    assert result.returncode == (1 if fail else 0), result.stderr


def exercise(skip=False):
    with tempfile.TemporaryDirectory() as directory:
        home = Path(directory)
        for name, code in (("vercel", BOARD), ("codex", CODEX)):
            path = home / name
            path.write_text("#!/usr/bin/env python3\n" + code)
            path.chmod(0o700)
        if skip:
            run(home, "--after", "0", channel="other")
            assert not (home / "calls").exists()
            return
        run(home, "--after", "1", fail="yes")
        run(home)  # Retry the first event from the explicit initial checkpoint.
        run(home)  # At cursor 2 this should only time out.
        assert (home / "calls").read_text() == "wake wake "


if __name__ == "__main__":
    exercise()
    exercise(skip=True)
    print("Delivery and recovery passed")
