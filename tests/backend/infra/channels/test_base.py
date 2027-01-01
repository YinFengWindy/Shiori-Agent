from pathlib import Path

import pytest

from infra.channels.base import AttachmentStore, SessionIdentityIndex
from session.manager import SessionManager


def test_attachment_store_writes_under_configured_root(tmp_path: Path):
    store = AttachmentStore(tmp_path / "uploads")

    path = store.write_bytes(b"hello", prefix="img_", suffix=".png")

    assert path.parent == tmp_path / "uploads"
    assert path.suffix == ".png"
    assert path.read_bytes() == b"hello"


def test_attachment_store_uses_default_workspace(tmp_path: Path, monkeypatch) -> None:
    workspace = tmp_path / ".shiori" / "workspace"
    monkeypatch.setattr(
        "infra.channels.base.resolve_default_workspace",
        lambda: workspace,
    )

    assert AttachmentStore().root == workspace / "uploads"


@pytest.mark.asyncio
async def test_session_identity_index_rebuilds_and_persists_metadata(tmp_path: Path):
    manager = SessionManager(tmp_path)
    existing = manager.get_or_create("telegram:123")
    existing.metadata["username"] = "alice"
    manager.save(existing)

    index = SessionIdentityIndex(
        manager,
        channel="telegram",
        metadata_key="username",
        normalizer=lambda value: value.lower(),
    )

    rebuilt = index.rebuild()
    assert rebuilt == {"alice": "123"}
    assert index.resolve("ALICE") == "123"

    await index.remember("Bob", "456")

    assert index.mapping["bob"] == "456"
    saved = manager.get_or_create("telegram:456")
    assert saved.metadata["username"] == "bob"


def test_attachment_store_create_path_raises_without_tmp_fallback(tmp_path: Path, monkeypatch) -> None:
    blocked_root = tmp_path / "blocked_as_file"
    blocked_root.write_text("not a dir", encoding="utf-8")
    store = AttachmentStore(blocked_root)

    with pytest.raises(OSError):
        store.create_path("img_", ".png")

    assert not (blocked_root.parent / ".write_test").exists()


def test_attachment_store_write_bytes_raises_without_tmp_fallback(tmp_path: Path, monkeypatch) -> None:
    uploads = tmp_path / "uploads"
    uploads.mkdir()
    existing = uploads / "existing.txt"
    existing.write_bytes(b"keep")

    store = AttachmentStore(uploads)
    orig_write_bytes = Path.write_bytes

    def fail_write(self: Path, data: bytes) -> int:
        if self.parent == uploads:
            raise PermissionError("read-only uploads dir")
        return orig_write_bytes(self, data)

    monkeypatch.setattr(Path, "write_bytes", fail_write)

    with pytest.raises(PermissionError):
        store.write_bytes(b"payload", prefix="doc_", suffix=".bin")

    assert existing.read_bytes() == b"keep"
    assert not (uploads / ".write_test").exists()


def test_attachment_store_generates_unique_filenames(tmp_path: Path) -> None:
    store = AttachmentStore(tmp_path / "uploads")
    p1 = store.create_path("img_", ".png")
    p2 = store.create_path("img_", ".png")
    assert p1.parent == tmp_path / "uploads"
    assert p2.parent == tmp_path / "uploads"
    assert p1 != p2
