"""Persistent remote-device grants, separate from model and runtime settings."""

from __future__ import annotations

import ipaddress
import json
import os
import tempfile
import uuid
from datetime import datetime
from pathlib import Path
from urllib.parse import urlsplit


def public_origin(value: object) -> str:
    """Validate one explicit HTTPS authority, never a local origin or URL path."""
    if not isinstance(value, str) or value != value.strip():
        raise ValueError("请输入完整的 HTTPS 实例地址")
    parsed = urlsplit(value)
    host = parsed.hostname or ""
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        address = None
    if (
        parsed.scheme != "https"
        or not host
        or "." not in host
        or host.endswith((".localhost", ".local", ".internal", ".lan", ".home"))
        or address is not None
        or parsed.username is not None
        or parsed.password is not None
        or parsed.path not in {"", "/"}
        or parsed.query
        or parsed.fragment
        or "\\" in value
        or any(ord(character) <= 32 for character in value)
    ):
        raise ValueError("实例地址必须是公共域名的 HTTPS origin，不含路径或凭据")
    # Validate malformed ports before normalizing the authority.
    port = parsed.port
    ascii_host = host.encode("idna").decode("ascii").lower()
    if not all(
        part and all(c.isalnum() or c == "-" for c in part)
        for part in ascii_host.split(".")
    ):
        raise ValueError("实例地址域名无效")
    return f"https://{ascii_host}" + (f":{port}" if port not in {None, 443} else "")


def listen_port(value: object) -> int:
    """Accept an unprivileged, stable tunnel origin port."""
    if type(value) is not int or not 1024 <= value <= 65535:
        raise ValueError("端口必须在 1024 到 65535 之间")
    return value


def _validate_identifier(value: object) -> None:
    if not isinstance(value, str):
        raise ValueError("实例或设备标识必须为 UUID 字符串")
    uuid.UUID(value)


class RemoteAccessStore:
    """Write the whole small grant registry atomically before granting access."""

    def __init__(self, workspace: Path) -> None:
        self.path = workspace / "remote-access.json"

    def load(self) -> dict:
        """Read validated state; corrupt/unreadable state is never treated as enabled."""
        if not self.path.exists():
            return {
                "version": 1,
                "instance_id": str(uuid.uuid4()),
                "enabled": False,
                "public_origin": "",
                "port": 18765,
                "devices": [],
            }
        state = json.loads(self.path.read_text(encoding="utf-8"))
        if not isinstance(state, dict) or state.get("version") != 1:
            raise ValueError("手机接入配置版本无效")
        _validate_identifier(state["instance_id"])
        if type(state["enabled"]) is not bool:
            raise ValueError("手机接入开关无效")
        state["port"] = listen_port(state["port"])
        if state["public_origin"]:
            state["public_origin"] = public_origin(state["public_origin"])
        elif state["enabled"]:
            raise ValueError("已启用手机接入但缺少实例地址")
        if not isinstance(state["devices"], list) or len(state["devices"]) > 32:
            raise ValueError("设备登记无效")
        for device in state["devices"]:
            if not isinstance(device, dict) or device.get("platform") != "android":
                raise ValueError("设备登记无效")
            _validate_identifier(device["id"])
            if len(bytes.fromhex(device["token_hash"])) != 32:
                raise ValueError("设备凭据无效")
            if not isinstance(device["name"], str) or not isinstance(
                device["expires_at"], str
            ):
                raise ValueError("设备登记无效")
            for key in ("created_at", "expires_at", "last_seen_at", "revoked_at"):
                if device.get(key) is not None:
                    if datetime.fromisoformat(device[key]).tzinfo is None:
                        raise ValueError("设备日期缺少时区")
        return state

    def save(self, state: dict) -> None:
        """Replace a grant registry only after the complete new file is durable."""
        self.path.parent.mkdir(parents=True, exist_ok=True)
        descriptor, temporary = tempfile.mkstemp(
            prefix=".remote-access-", dir=self.path.parent
        )
        try:
            with os.fdopen(descriptor, "w", encoding="utf-8") as output:
                json.dump(state, output, ensure_ascii=False)
                output.flush()
                os.fsync(output.fileno())
            os.replace(temporary, self.path)
        finally:
            Path(temporary).unlink(missing_ok=True)
