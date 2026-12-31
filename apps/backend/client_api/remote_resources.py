"""HTTP delivery of signed resources and ephemeral notification renditions."""

from __future__ import annotations

import asyncio
import io
import os
from collections.abc import Callable, Generator
from contextlib import contextmanager
from typing import BinaryIO
from urllib.parse import quote

from PIL import Image, ImageOps
from starlette.concurrency import run_in_threadpool
from starlette.responses import Response, StreamingResponse

from .file_policy import IMAGE_FORMATS, file_policy
from .resources import ClientResources


@contextmanager
def _open_resource(
    resources: ClientResources, ref: str, scope: str, *, version: str | None = None
) -> Generator[tuple[BinaryIO, Callable[[], None]], None, None]:
    """Pin the same owner, path and opened file for originals and derived pixels."""
    lease = resources.borrow(ref, scope)
    try:
        current = lease.resource
        if version is not None and version != current.version:
            raise FileNotFoundError("场景图已变化")
        with open(current.path, "rb") as stream:
            opened = os.fstat(stream.fileno())
            if (
                str(opened.st_dev),
                str(opened.st_ino),
                opened.st_size,
                f"{opened.st_mtime_ns}:{opened.st_size}",
            ) != (current.device, current.inode, current.size_bytes, current.version):
                raise FileNotFoundError("资源已变化")

            def validate() -> None:
                latest = lease.validate()
                now = os.fstat(stream.fileno())
                if (
                    latest != current
                    or now.st_size != opened.st_size
                    or now.st_mtime_ns != opened.st_mtime_ns
                    or os.path.realpath(current.path) != current.canonical_path
                ):
                    raise FileNotFoundError("资源已变化")

            yield stream, validate
    finally:
        lease.release()


def stream_resource(
    resources: ClientResources, ref: str, scope: str, authorize: Callable[[], None]
) -> StreamingResponse:
    """Stream the original with live grant and file checks on each chunk."""
    descriptor = resources.local(ref, scope)

    async def read_resource():
        authorize()
        with _open_resource(resources, ref, scope) as (stream, validate):
            while True:
                authorize()
                validate()
                chunk = await asyncio.to_thread(stream.read, 64 * 1024)
                if not chunk:
                    break
                authorize()
                yield chunk

    disposition = (
        "inline"
        if descriptor.mime_type.startswith(("image/", "audio/"))
        else "attachment"
    )
    return StreamingResponse(
        read_resource(),
        media_type=descriptor.mime_type,
        headers={
            "Content-Disposition": disposition
            + "; filename*=UTF-8''"
            + quote(descriptor.name)
        },
    )


def _encode_thumbnail(stream: BinaryIO) -> bytes:
    # Match the expanded Android slot. Re-encode just the first frame, without
    # the original metadata, and never persist a preview or return source bytes.
    try:
        with Image.open(stream, formats=list(IMAGE_FORMATS)) as source:
            if source.width * source.height > file_policy("chat").max_image_pixels:
                raise ValueError("图片像素过大")
            _ = source.draft("RGB", (600, 326))
            ImageOps.exif_transpose(source, in_place=True)
            with (
                ImageOps.fit(source, (600, 326)) as fitted,
                fitted.convert("RGB") as image,
            ):
                output = io.BytesIO()
                image.save(output, "JPEG", quality=80)
                data = output.getvalue()
    except (
        OSError,
        SyntaxError,
        ValueError,
        Image.DecompressionBombError,
        Image.DecompressionBombWarning,
    ) as exc:
        raise FileNotFoundError("无法生成通知缩略图") from exc
    if len(data) > 256 * 1024:
        raise FileNotFoundError("通知缩略图过大")
    return data


async def notification_thumbnail(
    resources: ClientResources,
    ref: str,
    scope: str,
    version: str,
    authorize: Callable[[], None],
) -> Response:
    """Only return a thumbnail of the exact scene CG the companion observed."""
    authorize()
    resources.require_scene_cg(ref)
    with _open_resource(resources, ref, scope, version=version) as (stream, validate):
        validate()
        data = await run_in_threadpool(_encode_thumbnail, stream)
        authorize()
        validate()
        resources.require_scene_cg(ref)
    return Response(data, media_type="image/jpeg")
