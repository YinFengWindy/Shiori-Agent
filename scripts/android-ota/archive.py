"""Build and fully read bounded, immutable OTA ZIPs using Python's ZIP implementation."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import zipfile

MAX_ARCHIVE = 64 * 1024 * 1024
MAX_EXPANDED = 128 * 1024 * 1024
MAX_ENTRY = 64 * 1024 * 1024
MAX_FILES = 512


def check_name(name: str) -> None:
    if not re.fullmatch(r"[A-Za-z0-9_./@()+,-]+", name) or any(
        segment in ("", ".", "..") for segment in name.split("/")
    ):
        raise ValueError(f"Unsafe ZIP entry: {name!r}")


def inspect_archive(archive: Path) -> dict:
    size = archive.stat().st_size
    if not 0 < size <= MAX_ARCHIVE:
        raise ValueError("Archive exceeds compressed budget")
    digest = hashlib.sha256()
    with archive.open("rb") as stream:
        for block in iter(lambda: stream.read(65536), b""):
            digest.update(block)
    total = 0
    metadata = None
    with zipfile.ZipFile(archive) as bundle:
        entries = bundle.infolist()
        if not 0 < len(entries) <= MAX_FILES:
            raise ValueError("Invalid ZIP entry count")
        names = set()
        for entry in entries:
            # ZipInfo normalizes NUL-bearing names; policy must inspect the original.
            check_name(entry.orig_filename)
            if entry.orig_filename != entry.filename:
                raise ValueError("Normalized ZIP entry name is not allowed")
            check_name(entry.filename)
            name = entry.filename.lower()
            if name in names:
                raise ValueError("Duplicate ZIP entry")
            names.add(name)
            mode = entry.external_attr >> 16
            if (
                entry.is_dir()
                or entry.flag_bits & 1
                or stat.S_IFMT(mode) not in (0, stat.S_IFREG)
                or entry.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)
                or not 0 <= entry.file_size <= MAX_ENTRY
            ):
                raise ValueError("Unsupported ZIP entry or size")
        for name in names:
            parts = name.split("/")
            if any("/".join(parts[:i]) in names for i in range(1, len(parts))):
                raise ValueError("ZIP file/directory conflict")
        if "index.html" not in [
            e.filename for e in entries
        ] or "bundle-info.json" not in [e.filename for e in entries]:
            raise ValueError("ZIP lacks index.html or bundle-info.json")
        for entry in entries:
            count = 0
            content = bytearray() if entry.filename == "bundle-info.json" else None
            with bundle.open(entry) as stream:
                for block in iter(lambda: stream.read(65536), b""):
                    count += len(block)
                    total += len(block)
                    if count > MAX_ENTRY or total > MAX_EXPANDED:
                        raise ValueError("ZIP exceeds expanded budget")
                    if content is not None:
                        if count > 4096:
                            raise ValueError("Bundle metadata too large")
                        content.extend(block)
            if count != entry.file_size:
                raise ValueError("ZIP entry size mismatch")
            if content is not None:
                metadata = json.loads(content.decode("utf-8"))
    return {"sha256": digest.hexdigest(), "bytes": size, "bundleInfo": metadata}


def pack(source: Path, output: Path) -> dict:
    source = source.resolve(strict=True)
    output = output.resolve()
    if source == output or source in output.parents:
        raise ValueError("Output must be outside source tree")
    paths = []
    for current, dirs, files in os.walk(source):
        for name in dirs + files:
            if (Path(current) / name).is_symlink():
                raise ValueError("Bundle source cannot contain symlinks")
        paths.extend(Path(current) / name for name in files)
    output.parent.mkdir(parents=True, exist_ok=True)
    temporary = output.with_suffix(output.suffix + ".partial")
    try:
        with zipfile.ZipFile(
            temporary, "w", compression=zipfile.ZIP_DEFLATED
        ) as bundle:
            for file in sorted(paths, key=lambda p: p.relative_to(source).as_posix()):
                name = file.relative_to(source).as_posix()
                check_name(name)
                if len(paths) > MAX_FILES or file.stat().st_size > MAX_ENTRY:
                    raise ValueError("Bundle source exceeds ZIP budgets")
                info = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
                info.create_system = 3
                info.external_attr = (stat.S_IFREG | 0o644) << 16
                info.compress_type = zipfile.ZIP_DEFLATED
                with file.open("rb") as source_stream, bundle.open(info, "w") as target:
                    for block in iter(lambda: source_stream.read(65536), b""):
                        target.write(block)
        result = inspect_archive(temporary)
        temporary.replace(output)
        return result
    finally:
        temporary.unlink(missing_ok=True)


def main() -> None:
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="command", required=True)
    build = sub.add_parser("pack")
    build.add_argument("--source", type=Path, required=True)
    build.add_argument("--output", type=Path, required=True)
    check = sub.add_parser("verify")
    check.add_argument("--archive", type=Path, required=True)
    args = parser.parse_args()
    result = (
        pack(args.source, args.output)
        if args.command == "pack"
        else inspect_archive(args.archive)
    )
    print(json.dumps(result, separators=(",", ":")))


if __name__ == "__main__":
    main()
