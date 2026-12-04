"""File purposes share one bounded content policy across native and HTTP input."""

from pathlib import Path
import mimetypes
import warnings
from PIL import Image, UnidentifiedImageError
from .contracts.resources import ClientFilePolicy, FilePurpose
from core.roles.card_import.safety import MAX_SOURCE_BYTES as MAX_CARD_BYTES

MAX_FILE_BYTES = 32 * 1024 * 1024
IMAGE_FORMATS = {
    "PNG": ".png",
    "JPEG": ".jpg",
    "WEBP": ".webp",
    "GIF": ".gif",
    "BMP": ".bmp",
}


def file_policy(purpose: FilePurpose) -> ClientFilePolicy:
    """Return the authoritative selection limits for a supported purpose."""
    images = ["png", "jpg", "jpeg", "webp", "gif", "bmp"]
    extensions = {
        "chat": [*images, "md", "txt"],
        "role_asset": images,
        "role_card": ["png", "apng", "json", "charx"],
        "plugin_package": ["zip"],
    }[purpose]
    return ClientFilePolicy(
        purpose=purpose,
        extensions=extensions,
        mime_types=sorted(
            {
                mimetypes.guess_type("file." + ext)[0] or "application/octet-stream"
                for ext in extensions
            }
        ),
        max_file_bytes=MAX_CARD_BYTES if purpose == "role_card" else MAX_FILE_BYTES,
        max_count=1 if purpose in {"role_card", "plugin_package"} else 8,
        max_image_pixels=40_000_000,
    )


def validate_file(
    path: Path, name: str, purpose: FilePurpose, content_type: str
) -> tuple[str, str]:
    """Validate actual image bytes; cards retain their existing parser's validation."""
    suffix = Path(name).suffix.lower()
    if suffix.removeprefix(".") not in file_policy(purpose).extensions:
        raise ValueError("文件类型不受支持")
    mime = mimetypes.guess_type(name)[0] or "application/octet-stream"
    if purpose != "role_card" and mime.startswith("image/"):
        try:
            with warnings.catch_warnings():
                warnings.simplefilter("error", Image.DecompressionBombWarning)
                with Image.open(path, formats=list(IMAGE_FORMATS)) as picture:
                    if picture.width * picture.height > 40_000_000:
                        raise ValueError("图片像素过大")
                    actual = Image.MIME.get(picture.format or "", "")
                    picture.verify()
                    if actual != mime or (
                        content_type
                        and content_type not in {actual, "application/octet-stream"}
                    ):
                        raise ValueError("图片格式与内容不符")
        except (
            OSError,
            UnidentifiedImageError,
            SyntaxError,
            Image.DecompressionBombError,
            Image.DecompressionBombWarning,
        ) as exc:
            raise ValueError("图片无法解码") from exc
    return suffix, mime
