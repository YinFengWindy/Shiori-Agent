"""Exclusive process ownership of a writable workspace."""

from __future__ import annotations

import os
from pathlib import Path
from typing import BinaryIO


class WorkspaceRuntimeLock:
    """Keep two backend processes from concurrently owning the same workspace."""

    def __init__(self, workspace: Path) -> None:
        self.path = workspace.resolve() / ".runtime.lock"
        self._file: BinaryIO | None = None

    def __enter__(self) -> WorkspaceRuntimeLock:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        stream = self.path.open("a+b")
        if stream.seek(0, os.SEEK_END) == 0:
            _ = stream.write(b"\0")
            stream.flush()
        _ = stream.seek(0)
        try:
            if os.name == "nt":
                import msvcrt

                msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl

                fcntl.flock(stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as exc:
            stream.close()
            raise RuntimeError(
                f"工作区已由另一个 Shiori 后端使用：{self.path.parent}"
            ) from exc
        self._file = stream
        return self

    def __exit__(self, *_exc: object) -> None:
        if self._file is not None:
            # The OS releases the lock on close, including process termination.
            self._file.close()
            self._file = None
