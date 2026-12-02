"""Image staging must not leak across devices or destroy accepted chat media."""

import io

import pytest
from PIL import Image

from client_api.uploads import RemoteUploads


def image_bytes():
    output = io.BytesIO()
    Image.new("RGB", (2, 2)).save(output, format="PNG")
    return output.getvalue()


async def chunks(data):
    yield data


async def test_owned_reference_survives_restart_and_cannot_delete_accepted_media(
    tmp_path,
):
    uploads = RemoteUploads(tmp_path)
    upload_id, path, name = await uploads.receive(
        chunks(image_bytes()),
        device_id="phone",
        role_id="mira",
        content_type="image/png",
        name="../../picture.png",
        authorize=lambda: None,
    )
    assert name == "picture.png"
    restarted = RemoteUploads(tmp_path)
    assert restarted.resolve(upload_id, device_id="phone", role_id="mira") == path
    with pytest.raises(ValueError):
        restarted.resolve(upload_id, device_id="other", role_id="mira")
    with pytest.raises(ValueError):
        restarted.resolve(upload_id, device_id="phone", role_id="other-role")
    restarted.pin(upload_id, device_id="phone", role_id="mira")
    with pytest.raises(ValueError):
        restarted.discard(upload_id, device_id="phone")
    restarted.retain(upload_id, device_id="phone", role_id="mira")
    restarted.release(upload_id)
    with pytest.raises(ValueError):
        restarted.discard(upload_id, device_id="phone")
    assert path.read_bytes() == image_bytes()


async def test_invalid_revoked_and_interrupted_uploads_leave_no_authorized_file(
    tmp_path,
):
    uploads = RemoteUploads(tmp_path)
    with pytest.raises(ValueError):
        await uploads.receive(
            chunks(b"not image"),
            device_id="phone",
            role_id="mira",
            content_type="image/png",
            name="image.png",
            authorize=lambda: None,
        )

    permitted = True

    def authorize():
        if not permitted:
            raise PermissionError("revoked")

    async def interrupted():
        nonlocal permitted
        yield image_bytes()[:12]
        permitted = False
        yield image_bytes()[12:]

    with pytest.raises(PermissionError):
        await uploads.receive(
            interrupted(),
            device_id="phone",
            role_id="mira",
            content_type="image/png",
            name="image.png",
            authorize=authorize,
        )
    assert list(uploads.files.iterdir()) == []
    assert list(uploads.records.iterdir()) == []
    assert not uploads._active


async def test_expired_owned_upload_cleanup_is_retryable_without_exposing_foreign_records(
    tmp_path,
):
    import json

    uploads = RemoteUploads(tmp_path)
    identifier, path, _ = await uploads.receive(
        chunks(image_bytes()),
        device_id="one",
        role_id="mira",
        content_type="image/png",
        name="image.png",
        authorize=lambda: None,
    )
    record_path = uploads._record_path(identifier)
    record = json.loads(record_path.read_text(encoding="utf-8"))
    record_path.write_text(json.dumps({**record, "created_at": 0}), encoding="utf-8")
    with pytest.raises(ValueError):
        uploads.discard(identifier, device_id="other")
    assert path.exists() and record_path.exists()
    with pytest.raises(ValueError):
        uploads.resolve(identifier, device_id="one", role_id="mira")
    uploads.discard(identifier, device_id="one")
    assert not path.exists() and not record_path.exists()
    uploads.discard(identifier, device_id="one")
    with pytest.raises(ValueError):
        uploads.discard("../not-an-upload", device_id="one")
