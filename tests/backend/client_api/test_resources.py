"""A message resource must not follow a link out of its managed root."""

import os
from contextlib import contextmanager
from pathlib import Path

import pytest

from tests.backend.client_api.test_gateway import create_role


@contextmanager
def _directory_link(link: Path, target: Path):
    if os.name == "nt":
        from _winapi import CreateJunction

        CreateJunction(str(target), str(link))
    else:
        link.symlink_to(target, target_is_directory=True)
    try:
        yield
    finally:
        if os.name == "nt":
            os.rmdir(link)
        else:
            link.unlink()


async def test_retargeted_link_revokes_existing_message_resource(
    local_bridge, tmp_path
):
    await create_role(local_bridge)
    service = local_bridge.service._current.service
    # An already session-owned file keeps its path instead of being copied on save.
    assets = service.workspace / "sessions" / "media"
    original = assets / "original"
    original.mkdir(parents=True)
    (original / "image.png").write_bytes(b"first")
    private = tmp_path / "outside"
    private.mkdir()
    (private / "image.png").write_bytes(b"private")
    link = assets / "link"
    resources = local_bridge.files.resources
    scope = "device:test-device"
    with _directory_link(link, original):
        session = service.session_manager.get_or_create("role:mira")
        session.add_message("user", "photo", media=[str(link / "image.png")])
        service.session_manager.save(session)
        page = service.session_presenter.serialize_page(session)
        ref = page["messages"][0]["media_items"][0]["id"]
        lease = resources.borrow(ref, scope)
    try:
        assert Path(lease.resource.canonical_path).read_bytes() == b"first"
        with _directory_link(link, private):
            with pytest.raises(FileNotFoundError):
                lease.validate()
            assert resources.describe(ref, scope).availability == "missing"
    finally:
        lease.release()
