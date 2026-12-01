"""Media URLs grant exact referenced managed files, never a filesystem route."""

import os
import pytest

from client_api.media import RemoteMedia


def test_granted_media_can_be_read_but_paths_and_private_files_cannot(tmp_path):
    root = tmp_path / "workspace"
    image = root / "roles" / "assets" / "mira" / "avatar.png"
    image.parent.mkdir(parents=True)
    image.write_bytes(b"image")
    private = root / "private_runtime" / "secret.png"
    private.parent.mkdir()
    private.write_bytes(b"private")
    media = RemoteMedia(root)
    url = media.grant(str(image))
    assert url and str(root) not in url
    token = url.rsplit("/", 1)[1]
    assert media.resolve(token).read_bytes() == b"image"
    assert media.grant(str(private)) is None
    assert media.grant("\\\\server\\share\\image.png") is None
    with pytest.raises(FileNotFoundError):
        media.resolve(str(image))
    image.unlink()
    with pytest.raises(FileNotFoundError):
        media.resolve(token)


def test_retargeted_link_and_new_escape_cannot_use_existing_media_grant(tmp_path):
    root = tmp_path / "workspace"
    assets = root / "roles" / "assets"
    assets.mkdir(parents=True)
    original = assets / "original"
    original.mkdir()
    first = original / "image.png"
    first.write_bytes(b"first")
    outside_dir = tmp_path / "outside"
    outside_dir.mkdir()
    outside = outside_dir / "image.png"
    outside.write_bytes(b"private")
    link = assets / "link"

    def point_to(target):
        if os.name == "nt":
            from _winapi import CreateJunction

            CreateJunction(str(target), str(link))
        else:
            link.symlink_to(target, target_is_directory=True)

    def remove_link():
        if os.name == "nt":
            os.rmdir(link)
        else:
            link.unlink()

    point_to(original)
    media = RemoteMedia(root)
    url = media.grant(str(link / "image.png"))
    assert url
    remove_link()
    point_to(outside_dir)
    try:
        with pytest.raises(FileNotFoundError):
            media.resolve(url.rsplit("/", 1)[1])
        assert media.grant(str(link / "image.png")) is None
    finally:
        remove_link()


def test_grants_are_bounded_and_require_a_fresh_projection_after_eviction(tmp_path):
    root = tmp_path / "media"
    root.mkdir()
    media = RemoteMedia(tmp_path, max_grants=1)
    first, second = root / "one.png", root / "two.png"
    first.write_bytes(b"one")
    second.write_bytes(b"two")
    url = media.grant(str(first))
    assert url
    assert media.grant(str(second))
    with pytest.raises(FileNotFoundError):
        media.resolve(url.rsplit("/", 1)[1])
    renewed = media.grant(str(first))
    assert renewed and renewed != url
