"""Process-owned single-owner pairing and remote listener controls."""

from __future__ import annotations

import asyncio
import base64
import copy
import contextlib
import hashlib
import io
import logging
import secrets
import uuid
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import httpx
import qrcode

from client_api.caller import device_scope
from client_api.access_store import RemoteAccessStore, listen_port, public_origin
from client_api.access_management import RemoteAccessManagement
from desktop_bridge.operation_context import PROCESS_EPOCH

logger = logging.getLogger(__name__)
COOKIE_NAME = "__Host-shiori-device"
COOKIE_MAX_AGE = 90 * 24 * 60 * 60
SOCKET_LEASE_SECONDS = 90


def _now() -> datetime:
    return datetime.now(UTC)


class AccessDenied(ValueError):
    """The current device grant cannot authorize this operation."""


class RemoteAccessController:
    """Own device authority independently of sockets and runtime generations."""

    def __init__(
        self, bridge, workspace: Path, *, gateway=None, emit_event=None
    ) -> None:
        self.bridge = bridge
        if gateway is None:
            from client_api.gateway import RemoteGateway

            gateway = RemoteGateway(bridge)
        self.gateway = gateway
        self.store = RemoteAccessStore(workspace)
        self._lock = asyncio.Lock()
        self._listener = None
        self._error: str | None = None
        self._storage_failed = False
        self._pairing: tuple[str, datetime] | None = None
        self._check: tuple[str, datetime] | None = None
        self._connections: dict[str, tuple[str, asyncio.Event]] = {}
        self._leases: dict[str, float] = {}
        self.management = RemoteAccessManagement(self, emit_event)
        self._listener_lock = asyncio.Lock()
        self._reconcile_task: asyncio.Task | None = None
        self._listener_starting = False
        self._closing = False
        self._pairing_id: str | None = None
        self._pairing_expiry: asyncio.TimerHandle | None = None
        self._scope_cleanup = None
        try:
            self._state = self.store.load()
        except (OSError, ValueError, KeyError, TypeError):
            logger.exception("remote access state could not be loaded")
            self._state = {
                "version": 1,
                "instance_id": "",
                "enabled": False,
                "public_origin": "",
                "port": 18765,
                "devices": [],
            }
            self._error = "手机接入配置读取失败，请检查工作区 remote-access.json"
            self._storage_failed = True

    async def start(self) -> None:
        """Start configured remote transport without disrupting local service on failure."""
        if self._state["enabled"] and not self._storage_failed:
            await self._start_listener()

    def bind_scope_cleanup(self, cleanup) -> None:
        """Register process-owned temporary resources alongside generation previews."""
        self._scope_cleanup = cleanup

    def _invalidate_scope(self, scope):
        self.bridge.service.invalidate_client_scope(scope)
        if self._scope_cleanup is not None:
            self._scope_cleanup(scope)

    async def _start_listener(self) -> None:
        from client_api.remote_server import RemoteServer

        listener = RemoteServer(self)
        try:
            await listener.start(self._state["port"])
        except Exception:
            with contextlib.suppress(Exception):
                await listener.aclose()
            self._error = "手机接入监听失败，请检查端口是否被占用"
            logger.exception("remote access listener could not start")
        else:
            self._listener = listener
            self._error = None

    async def aclose(self) -> None:
        """Withdraw transport authority and close remote sockets before runtime teardown."""
        self._closing = True
        self._clear_pairing("expired")
        self._check = None
        self._stop_connections()
        if self._reconcile_task is not None:
            await asyncio.shield(self._reconcile_task)
        await self._close_listener()
        await self.management.aclose()

    async def _close_listener(self) -> None:
        if self._listener is not None:
            listener, self._listener = self._listener, None
            await listener.aclose()

    @property
    def origin(self) -> str:
        return self._state["public_origin"]

    def status(self) -> dict[str, Any]:
        """Return management state without plaintext tokens or token hashes."""
        if self._listener is not None and not self._listener.running:
            self._error = "手机接入监听已停止，请重新开启"
        return {
            "instance_id": self._state["instance_id"],
            "enabled": self._state["enabled"],
            "public_origin": self.origin,
            "port": self._state["port"],
            "local_url": f"http://127.0.0.1:{self._state['port']}",
            "listener_state": (
                "error"
                if self._error
                else (
                    "starting"
                    if self._listener_starting
                    else "listening" if self._listener else "disabled"
                )
            ),
            "error": self._error,
            "devices": [
                self.device_view(device)
                for device in self._state["devices"]
                if self._device_current(device)
            ],
        }

    def device_view(self, device: dict) -> dict:
        """Return the device registration fields safe for its owner to inspect."""
        result = {
            key: device.get(key)
            for key in (
                "id",
                "name",
                "platform",
                "created_at",
                "last_seen_at",
                "expires_at",
            )
        }
        result["online"] = any(
            owner == device["id"]
            and not stopped.is_set()
            and self._leases.get(connection_id, 0) > time.monotonic()
            for connection_id, (owner, stopped) in self._connections.items()
        )
        return result

    @staticmethod
    def _device_current(device: dict) -> bool:
        return (
            not device.get("revoked_at")
            and datetime.fromisoformat(device["expires_at"]) > _now()
        )

    def require_enabled(self) -> None:
        """Recheck authority rather than trusting a socket's original handshake."""
        if (
            not self._state["enabled"]
            or self._storage_failed
            or self._listener is None
            or not self._listener.running
        ):
            raise AccessDenied("手机接入未开启")

    def authenticate(self, token: str | None) -> dict:
        """Derive identity exclusively from a live, persisted opaque device grant."""
        self.require_enabled()
        if not isinstance(token, str) or not 20 <= len(token) <= 128:
            raise AccessDenied("请在电脑端重新配对此设备")
        digest = hashlib.sha256(token.encode()).hexdigest()
        for device in self._state["devices"]:
            if secrets.compare_digest(device["token_hash"], digest):
                if not self._device_current(device):
                    self._invalidate_scope(device_scope(device["id"]))
                    break
                device["last_seen_at"] = _now().isoformat()
                return device
        raise AccessDenied("请在电脑端重新配对此设备")

    def attach(self, device_id: str) -> tuple[str, asyncio.Event]:
        """Track bounded remote connections so revocation can interrupt existing sockets."""
        if len(self._connections) >= 32:
            raise AccessDenied("手机连接过多，请稍后重试")
        connection_id = uuid.uuid4().hex
        stopped = asyncio.Event()
        self._connections[connection_id] = (device_id, stopped)
        self.touch(connection_id)
        return connection_id, stopped

    def touch(self, connection_id: str) -> None:
        """Refresh only this live socket's short lease after an authenticated frame."""
        if connection_id in self._connections:
            self._leases[connection_id] = time.monotonic() + SOCKET_LEASE_SECONDS

    def detach(self, connection_id: str) -> None:
        """Release one connection's lease without cancelling its accepted chat."""
        self._connections.pop(connection_id, None)
        self._leases.pop(connection_id, None)

    def _stop_connections(self, device_id: str | None = None) -> None:
        for owner, stopped in self._connections.values():
            if device_id is None or owner == device_id:
                stopped.set()

    def _save(self, state: dict) -> None:
        previous = {device["id"] for device in self._state["devices"]}
        try:
            self.store.save(state)
        except OSError as error:
            # A failed revocation must not leave the old grant usable in memory.
            self._storage_failed = True
            self._error = "手机接入配置保存失败，已停止外部授权"
            self._pairing = None
            self._stop_connections()
            for device_id in previous:
                try:
                    self._invalidate_scope(device_scope(device_id))
                except Exception as cleanup_error:
                    error.add_note(f"撤销预览清理失败: {cleanup_error}")
            raise
        self._state = state
        self.management.changed("devices")
        current = (
            {
                device["id"]
                for device in state["devices"]
                if self._device_current(device)
            }
            if state["enabled"]
            else set()
        )
        for device_id in previous - current:
            self._stop_connections(device_id)
            self._invalidate_scope(device_scope(device_id))

    async def handle(self, method: str, payload: dict) -> dict | None:
        """Serve only private, owner-authenticated control requests."""
        methods = {
            "remote.status": set(),
            "remote.configure": {"enabled", "public_origin", "port"},
            "remote.pairing.create": set(),
            "remote.devices.revoke": {"device_id"},
            "remote.check": set(),
        }
        if method not in methods:
            return None
        if set(payload) != methods[method]:
            raise ValueError("手机接入请求参数无效")
        if method == "remote.status":
            return self.status()
        if method == "remote.check":
            return await self.check_connection()
        async with self._lock:
            if self._storage_failed:
                raise ValueError(self._error)
            if method == "remote.configure":
                return await self._configure(payload)
            if method == "remote.pairing.create":
                return self.create_pairing()
            return self.revoke(payload["device_id"])

    async def _configure(self, payload: dict, *, deferred: bool = False) -> dict:
        enabled = payload["enabled"]
        if type(enabled) is not bool:
            raise ValueError("手机接入开关必须为布尔值")
        if not isinstance(payload["public_origin"], str):
            raise ValueError("实例地址必须为字符串")
        origin = (
            public_origin(payload["public_origin"]) if payload["public_origin"] else ""
        )
        if enabled and not origin:
            raise ValueError("请先配置 HTTPS 实例地址")
        port = listen_port(payload["port"])
        state = copy.deepcopy(self._state)
        if origin != state["public_origin"]:
            state["devices"] = []
        state.update(enabled=enabled, public_origin=origin, port=port)
        self._save(state)
        self._clear_pairing("expired")
        self._check = None
        self._stop_connections()
        self._error = None
        self._listener_starting = enabled
        self.management.changed("configuration")
        if deferred:
            # This task is process-owned, never the request whose socket the
            # listener's close must await. Authorization is already withdrawn.
            if self._reconcile_task is None or self._reconcile_task.done():
                self._reconcile_task = asyncio.create_task(self._reconcile_listener())
        else:
            await self._reconcile_listener()
        return self.status()

    async def _reconcile_listener(self) -> None:
        async with self._listener_lock:
            while True:
                revision = self.management.revision
                await self._close_listener()
                if (
                    not self._closing
                    and self._state["enabled"]
                    and not self._storage_failed
                ):
                    await self._start_listener()
                if revision == self.management.revision or self._closing:
                    break
            self._listener_starting = False
            self.management.emit(
                "remote.updated",
                {
                    "epoch": PROCESS_EPOCH,
                    "revision": self.management.revision,
                    "reason": "listener",
                },
            )

    def create_pairing(self) -> dict:
        """Create one short-lived ticket delivered only through the private connection."""
        self.require_enabled()
        self._clear_pairing("expired")
        ticket = secrets.token_urlsafe(32)
        expires = _now() + timedelta(minutes=5)
        self._pairing = (hashlib.sha256(ticket.encode()).hexdigest(), expires)
        self._pairing_id = uuid.uuid4().hex
        self._pairing_expiry = asyncio.get_running_loop().call_later(
            300, self._clear_pairing, "expired"
        )
        self.management.emit(
            "remote.pairing.updated",
            {
                "pairing_id": self._pairing_id,
                "status": "created",
                "expires_at": expires.isoformat(),
            },
        )
        url = f"{self.origin}/pair#{ticket}"
        image = qrcode.make(url)
        buffer = io.BytesIO()
        image.save(buffer)
        return {
            "pairing_id": self._pairing_id,
            "pairing_url": url,
            "qr_data_url": "data:image/png;base64,"
            + base64.b64encode(buffer.getvalue()).decode("ascii"),
            "expires_at": expires.isoformat(),
        }

    async def pair(self, ticket: object, name: object) -> tuple[dict, str]:
        """Consume a ticket once and persist a hashed credential before issuing the cookie."""
        async with self._lock:
            self.require_enabled()
            if not isinstance(ticket, str) or not 20 <= len(ticket) <= 128:
                raise AccessDenied("配对已过期，请在电脑端重新生成二维码")
            pending = self._pairing
            if (
                pending is None
                or pending[1] <= _now()
                or not secrets.compare_digest(
                    pending[0], hashlib.sha256(ticket.encode()).hexdigest()
                )
            ):
                raise AccessDenied("配对已过期，请在电脑端重新生成二维码")
            if (
                not isinstance(name, str)
                or not name.strip()
                or len(name) > 80
                or any(ord(c) < 32 for c in name)
            ):
                raise ValueError("设备名称应为 1 到 80 个字符")
            self._clear_pairing("consumed")
            state = copy.deepcopy(self._state)
            state["devices"] = [
                device for device in state["devices"] if self._device_current(device)
            ]
            if len(state["devices"]) >= 32:
                raise ValueError("已配对设备过多，请先撤销不再使用的设备")
            token = secrets.token_urlsafe(32)
            now = _now()
            device = {
                "id": str(uuid.uuid4()),
                "name": name.strip(),
                "platform": "android",
                "token_hash": hashlib.sha256(token.encode()).hexdigest(),
                "created_at": now.isoformat(),
                "last_seen_at": now.isoformat(),
                "expires_at": (now + timedelta(seconds=COOKIE_MAX_AGE)).isoformat(),
                "revoked_at": None,
            }
            state["devices"].append(device)
            self._save(state)
            return self.device_view(device), token

    def _clear_pairing(self, status: str) -> None:
        if self._pairing_expiry is not None:
            self._pairing_expiry.cancel()
            self._pairing_expiry = None
        if self._pairing is not None and self._pairing_id is not None:
            self.management.emit(
                "remote.pairing.updated",
                {
                    "pairing_id": self._pairing_id,
                    "status": status,
                    "expires_at": self._pairing[1].isoformat(),
                },
            )
        self._pairing = None
        self._pairing_id = None

    def revoke(self, device_id: object) -> dict:
        """Persist withdrawal before interrupting the device's live transports."""
        if not isinstance(device_id, str):
            raise ValueError("设备标识无效")
        state = copy.deepcopy(self._state)
        device = next(
            (item for item in state["devices"] if item["id"] == device_id), None
        )
        if device is None:
            raise ValueError("设备不存在")
        device["revoked_at"] = _now().isoformat()
        self._save(state)
        self._stop_connections(device_id)
        return self.status()

    def check_challenge(self, nonce: str) -> dict:
        """Answer only the short-lived probe minted by the owner's local control."""
        self.require_enabled()
        if (
            self._check is None
            or self._check[1] <= _now()
            or not secrets.compare_digest(self._check[0].encode(), nonce.encode())
        ):
            raise AccessDenied("连接检查已过期")
        return {
            "instance_id": self._state["instance_id"],
            "nonce": nonce,
            "protocol": 1,
        }

    async def check_connection(self) -> dict:
        """Probe the saved public origin and verify this exact running instance."""
        self.require_enabled()
        nonce = secrets.token_urlsafe(24)
        self._check = (nonce, _now() + timedelta(seconds=15))
        origin, instance = self.origin, self._state["instance_id"]
        ok = False
        try:
            async with httpx.AsyncClient(
                timeout=10, follow_redirects=False, trust_env=False
            ) as client:
                response = await client.get(f"{origin}/api/check/{nonce}")
            data = response.json() if response.status_code == 200 else None
            ok = (
                data == {"instance_id": instance, "nonce": nonce, "protocol": 1}
                and self.origin == origin
            )
        except (httpx.HTTPError, ValueError):
            pass
        finally:
            if self._check and self._check[0] == nonce:
                self._check = None
        return {
            "ok": ok,
            "message": (
                "公网入口已连接到当前实例"
                if ok
                else "无法通过公网入口连接当前实例，请检查隧道与域名配置"
            ),
            "checked_at": _now().isoformat(),
        }
