"""Fixed diagnostic facts only; arbitrary logs/errors never enter this projection."""

import json
import re
import sys
from importlib.metadata import PackageNotFoundError, version

from .contracts.diagnostics import DiagnosticRow
from .contracts.instance import UpdatePhase
from typing import get_args

REPORT_BYTES = 1024 * 1024
REPORT_ROWS = 512
HEADER_BYTES = 16 * 1024


def backend_rows(bridge) -> list[DiagnosticRow]:
    """Read exact owner counts/versions without inspecting user or plugin data."""
    app = getattr(bridge.service, "app", None)
    facts = [
        (
            "backend",
            "python_version",
            f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}",
        ),
        ("backend", "platform", sys.platform),
        ("runtime", "generation", app.generation if app else 0),
        (
            "runtime",
            "retained_generations",
            len(app.retained_generations) if app else 0,
        ),
        ("transport", "native_connected", bridge.native_parent.summary() is not None),
        ("transport", "accepted_requests", len(bridge._dispatcher.activity_snapshot())),
    ]
    try:
        build = version("shiori-agent")
    except PackageNotFoundError:
        build = None
    if build is None or re.fullmatch(r"[0-9A-Za-z.+_-]{1,128}", build):
        facts.append(("backend", "distribution_version", build))
    if app and app.core and app.core.plugin_manager:
        # No candidate paths, names, arbitrary diagnostics or private metadata.
        facts.append(
            ("plugins", "candidate_count", len(app.core.plugin_manager.discover()))
        )
        facts.append(
            ("plugins", "active_count", len(app.core.plugin_manager.active_plugin_ids))
        )
    return [
        DiagnosticRow.model_validate(
            {"component": component, "code": code, "value": value}
        )
        for component, code, value in facts
    ]


def safe_native_rows(rows: list[DiagnosticRow]) -> tuple[list[DiagnosticRow], bool]:
    """Even an authenticated native fragment must match the actual fixed collector schema."""
    admitted = []
    dropped = False
    enums = {
        ("host", "platform"): {"win32"},
        ("host", "architecture"): {"x64", "arm64", "ia32"},
        ("updater", "phase"): set(get_args(UpdatePhase)),
    }
    integers = {
        ("host", "uptime_seconds"),
        ("host", "heap_used_bytes"),
        ("updater", "revision"),
        ("updater", "progress"),
    }
    for row in rows:
        key = (row.component, row.code)
        valid = (
            isinstance(row.value, str) and row.value in enums[key]
            if key in enums
            else (
                type(row.value) is int
                and 0
                <= row.value
                <= (100 if key == ("updater", "progress") else 9007199254740991)
                if key in integers
                else (
                    type(row.value) is bool
                    if key == ("transport", "backend_running")
                    else False
                )
            )
        )
        if valid:
            admitted.append(row)
        else:
            dropped = True
    return admitted, dropped


def encode_report(
    header: dict, rows: list[DiagnosticRow], *, truncated: bool
) -> tuple[bytes, bool]:
    """Bound rows and the final envelope without a whole-log redaction fallback."""

    def encode(value):
        return json.dumps(
            value, ensure_ascii=False, separators=(",", ":"), allow_nan=False
        ).encode("utf-8")

    if len(encode(header)) > HEADER_BYTES:
        raise ValueError("诊断头部超过大小限制")
    selected = []
    size = len(encode({**header, "truncated": True, "rows": []}))
    for row in rows:
        raw = row.model_dump()
        length = len(encode(raw)) + 1
        if len(selected) >= REPORT_ROWS or size + length > REPORT_BYTES:
            truncated = True
            break
        selected.append(raw)
        size += length
    data = encode({**header, "truncated": truncated, "rows": selected})
    if len(data) > REPORT_BYTES:
        raise ValueError("诊断报告超过大小限制")
    return data, truncated
