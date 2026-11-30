"""A second process cannot write the workspace until its owner has exited."""

import os
import subprocess
import sys
from pathlib import Path

from bootstrap.workspace_lock import WorkspaceRuntimeLock


def test_workspace_lock_excludes_a_second_process_and_releases_after_exit(tmp_path):
    code = (
        "from pathlib import Path\n"
        "from bootstrap.workspace_lock import WorkspaceRuntimeLock\n"
        "import sys\n"
        "with WorkspaceRuntimeLock(Path(sys.argv[1])):\n"
        "    print('acquired', flush=True)\n"
        "    sys.stdin.read()\n"
    )
    backend = Path(__file__).resolve().parents[3] / "apps" / "backend"
    env = {**os.environ, "PYTHONPATH": str(backend), "PYTHONIOENCODING": "utf-8"}
    owner = subprocess.Popen(
        [sys.executable, "-c", code, str(tmp_path)],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        env=env,
    )
    try:
        assert owner.stdout.readline().strip() == "acquired"
        competitor = subprocess.run(
            [sys.executable, "-c", code, str(tmp_path)],
            input="",
            capture_output=True,
            text=True,
            encoding="utf-8",
            env=env,
            timeout=10,
        )
        assert competitor.returncode != 0
        assert "RuntimeError" in competitor.stderr
    finally:
        owner.kill()
        owner.communicate(timeout=10)
    with WorkspaceRuntimeLock(tmp_path):
        assert (tmp_path / ".runtime.lock").exists()
