"""Attribution helpers for the process-owned connection to the real Windows parent."""

import asyncio
import hashlib
import hmac
import json
import secrets
from collections import OrderedDict
from importlib.metadata import PackageNotFoundError, version

from desktop_bridge.operation_context import PROCESS_EPOCH
from desktop_bridge.runtime.apply import RuntimeApplyError, RuntimeApplyRejected
from .contracts.requests import CLIENT_API_VERSION
from .contracts.instance import (
    ClientBackendBuild,
    ClientConnectionOwner,
    ClientHostConfirmation,
    ClientHostOutcome,
    ClientInstanceInfo,
)
from .contracts.native import NativeFailureReply
from .instance_activity import read_instance_activity
from .native_channel import NativeChannelBusy, NativeChannelUnavailable


def native_operation_fingerprint(
    caller_scope: str, action: str, original_payload: dict
) -> str:
    """Memo identity uses the admitted original request, never a newer activity snapshot.

    The actual main owner receives this digest over its authenticated private
    channel and compares it before mutable version/activity checks. Recovery
    queries use scope/operation identity without re-deriving this payload.
    """
    encoded = json.dumps(
        {
            "caller_scope": caller_scope,
            "action": action,
            "original_payload": original_payload,
        },
        sort_keys=True,
        ensure_ascii=False,
        separators=(",", ":"),
        allow_nan=False,
    ).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


class InstanceHostControl:
    """Compose current backend identity and the authenticated real Windows parent's owners."""

    def __init__(self, bridge) -> None:
        self.bridge = bridge
        self.channel = bridge.native_parent
        self._key = secrets.token_bytes(32)
        self._attempts: OrderedDict = OrderedDict()

    def revision(self, kind, value) -> str:
        encoded = json.dumps(
            [PROCESS_EPOCH, kind, value],
            ensure_ascii=False,
            sort_keys=True,
            separators=(",", ":"),
            allow_nan=False,
        ).encode()
        return hmac.new(self._key, encoded, hashlib.sha256).hexdigest()

    def activity(self):
        try:
            return read_instance_activity(self.bridge, self.revision)
        except Exception:
            raise RuntimeApplyRejected(
                "instance_activity_unavailable", "无法读取当前后台活动，请稍后重试"
            ) from None

    def info(self, caller) -> dict:
        try:
            backend_version = version("shiori-agent")
        except PackageNotFoundError:
            backend_version = None
        app = getattr(self.bridge.service, "app", None)
        remote = self.bridge.remote_access
        return ClientInstanceInfo(
            instance_id=remote.status()["instance_id"] if remote else "",
            epoch=PROCESS_EPOCH,
            generation=app.generation if app else 0,
            client_api_version=CLIENT_API_VERSION,
            backend=ClientBackendBuild(version=backend_version, build_id=None),
            connection=ClientConnectionOwner(
                authority=caller.authority, device_id=caller.device_id
            ),
            host=self.channel.summary(),
        ).model_dump()

    async def handle(self, method, payload, caller):
        """Only the formal instance methods are routed to this fixed native owner."""
        if method == "instance.info":
            return self.info(caller)
        if method == "instance.host.status":
            return await self.status(payload)
        if method == "instance.host.operation":
            return await self.operation(payload, caller)
        if method == "instance.host.prepare":
            self._epoch(payload)
            connection = self.channel.require_target(
                payload["host_ref"], payload["expected_host_epoch"]
            )
            self._capability(connection, payload["action"])
            status = await self.status(payload)
            if not status["available"]:
                raise RuntimeApplyRejected("host_unavailable", "Windows 应用当前不可用")
            if payload["action"] == "update.install":
                self._version(status["update"], payload["expected_version"])
            return self._confirmation(payload, caller, payload["action"]).model_dump()
        if method == "instance.host.update.check":
            return await self.check(payload, caller)
        action = {
            "instance.host.backend.restart": "backend.restart",
            "instance.host.application.relaunch": "application.relaunch",
            "instance.host.update.install": "update.install",
        }.get(method)
        if action is not None:
            return await self.execute(action, payload, caller)
        return None

    @staticmethod
    def _epoch(payload):
        if payload["expected_epoch"] != PROCESS_EPOCH:
            raise RuntimeApplyRejected(
                "instance_epoch_conflict", "后端已重新启动，请重新读取"
            )

    @staticmethod
    def _capability(connection, action):
        if action not in connection.authentication.descriptor.capabilities:
            raise RuntimeApplyRejected(
                "host_unavailable", "Windows 应用当前不支持此操作"
            )

    @staticmethod
    def _version(snapshot, expected):
        if snapshot is None or snapshot["latest_version"] != expected:
            raise RuntimeApplyRejected(
                "version_changed", "待安装版本已变化，请重新确认"
            )
        if snapshot["phase"] != "downloaded" and not (
            snapshot["phase"] == "error" and snapshot["error_phase"] == "installing"
        ):
            raise RuntimeApplyRejected("host_busy", "Windows 应用尚未准备好安装此版本")

    async def status(self, payload) -> dict:
        result = {
            "available": False,
            "host_ref": payload["host_ref"],
            "host_epoch": payload["expected_host_epoch"],
            "update": None,
        }
        try:
            connection = self.channel.require_target(
                payload["host_ref"], payload["expected_host_epoch"]
            )
            reply = await self.channel.request(connection, "host.status", {})
            if not isinstance(reply, NativeFailureReply):
                result.update(available=True, update=reply.result.model_dump())
        except (NativeChannelUnavailable, NativeChannelBusy):
            pass
        return result

    def _confirmation(self, payload, caller, action, activity=None):
        activity = activity if activity is not None else self.activity()
        return ClientHostConfirmation(
            confirmation_ref=self._confirmation_ref(
                payload, caller, action, activity.revision
            ),
            activity_revision=activity.revision,
            activity=activity,
        )

    def _confirmation_ref(self, payload, caller, action, activity_revision):
        return self.revision(
            "host_confirmation",
            {
                "scope": caller.receipt_scope,
                "operation_id": payload["operation_id"],
                "host_ref": payload["host_ref"],
                "host_epoch": payload["expected_host_epoch"],
                "action": action,
                "expected_version": payload.get("expected_version"),
                "activity_revision": activity_revision,
                "approval": "current_and_handoff",
            },
        )

    def _memo(self, action, payload, caller):
        fingerprint = native_operation_fingerprint(
            caller.receipt_scope, action, payload
        )
        key = (caller.receipt_scope, payload["operation_id"])
        previous = self._attempts.get(key)
        if previous is not None and previous["fingerprint"] != fingerprint:
            raise RuntimeApplyRejected(
                "operation_conflict", "此操作 ID 已用于其他 Windows 操作"
            )
        return key, fingerprint, previous

    def _remember_pending(self, key, fingerprint, operation_id):
        if len(self._attempts) >= 64:
            expired = next(
                (key for key, value in self._attempts.items() if not value["pending"]),
                None,
            )
            if expired is None:
                raise NativeChannelBusy()
            self._attempts.pop(expired)
        entry = {
            "fingerprint": fingerprint,
            "pending": True,
            "result": ClientHostOutcome(
                operation_id=operation_id, outcome="unknown"
            ).model_dump(),
        }
        self._attempts[key] = entry
        return entry

    async def execute(self, action, payload, caller):
        key, fingerprint, previous = self._memo(action, payload, caller)
        if previous is not None:
            return dict(previous["result"])
        self._epoch(payload)
        result = ClientHostOutcome(
            operation_id=payload["operation_id"], outcome="rejected"
        )
        try:
            connection = self.channel.require_target(
                payload["host_ref"], payload["expected_host_epoch"]
            )
            self._capability(connection, action)
            expected = self._confirmation_ref(
                payload, caller, action, payload["activity_revision"]
            )
            if payload.get(
                "approval"
            ) != "current_and_handoff" or not hmac.compare_digest(
                expected, payload["confirmation_ref"]
            ):
                result.error_code = "confirmation_required"
                result.refreshed_confirmation = self._confirmation(
                    payload, caller, action
                )
                return result.model_dump()
            if action == "update.install":
                status = await self.status(payload)
                self._version(status["update"], payload["expected_version"])
            entry = self._remember_pending(key, fingerprint, payload["operation_id"])

            def before_send():
                caller.recheck()
                # Explicit approval covers current and handoff-period work. This
                # observation is separate evidence, never a replacement fingerprint.
                entry["execution_activity_revision"] = self.activity().revision

            try:
                reply = await self.channel.request(
                    connection,
                    action,
                    (
                        {"expected_version": payload["expected_version"]}
                        if action == "update.install"
                        else {}
                    ),
                    caller_scope=caller.receipt_scope,
                    operation_id=payload["operation_id"],
                    fingerprint=fingerprint,
                    before_send=before_send,
                )
                if isinstance(reply, NativeFailureReply):
                    result.error_code = reply.error_code
                else:
                    result = reply.result
            except NativeChannelUnavailable as error:
                result.outcome = "unknown" if error.sent else "rejected"
                result.error_code = "host_unavailable"
            except NativeChannelBusy:
                result.error_code = "host_busy"
            except RuntimeApplyError:
                result.error_code = "host_action_failed"
            except asyncio.CancelledError:
                result.outcome = "unknown"
                raise
            finally:
                entry["pending"] = False
                entry["result"] = result.model_dump()
            return result.model_dump()
        except NativeChannelUnavailable:
            result.error_code = "host_unavailable"
        except NativeChannelBusy:
            result.error_code = "host_busy"
        except RuntimeApplyError as error:
            result.error_code = (
                error.code
                if error.code in {"version_changed", "host_busy", "host_unavailable"}
                else "host_action_failed"
            )
        return result.model_dump()

    async def operation(self, payload, caller):
        unknown = ClientHostOutcome(
            operation_id=payload["operation_id"], outcome="unknown"
        ).model_dump()
        try:
            connection = self.channel.require_target(
                payload["host_ref"], payload["expected_host_epoch"]
            )
            reply = await self.channel.request(
                connection,
                "operation.read",
                {
                    "caller_scope": caller.receipt_scope,
                    "operation_id": payload["operation_id"],
                },
                before_send=caller.recheck,
            )
            if isinstance(reply, NativeFailureReply):
                return unknown
            result = reply.result.model_dump()
            entry = self._attempts.get((caller.receipt_scope, payload["operation_id"]))
            if entry is not None:
                entry["result"] = result
            return result
        except (NativeChannelUnavailable, NativeChannelBusy):
            return unknown

    async def check(self, payload, caller):
        key, fingerprint, previous = self._memo("update.check", payload, caller)
        if previous is not None:
            # Recovery of a check uses operation.read; status itself is always an
            # actual read. Never issue a second check under an uncertain attempt.
            return await self.status(payload)
        self._epoch(payload)
        connection = self.channel.require_target(
            payload["host_ref"], payload["expected_host_epoch"]
        )
        self._capability(connection, "update.check")
        entry = self._remember_pending(key, fingerprint, payload["operation_id"])
        try:
            reply = await self.channel.request(
                connection,
                "update.check",
                {},
                caller_scope=caller.receipt_scope,
                operation_id=payload["operation_id"],
                fingerprint=fingerprint,
                before_send=caller.recheck,
            )
            if isinstance(reply, NativeFailureReply):
                raise RuntimeApplyError(reply.error_code, "Windows 更新检查未能完成")
            return {
                "available": True,
                "host_ref": payload["host_ref"],
                "host_epoch": payload["expected_host_epoch"],
                "update": reply.result.model_dump(),
            }
        except (NativeChannelUnavailable, NativeChannelBusy):
            raise RuntimeApplyError(
                "host_unavailable", "Windows 更新检查结果未知，请读取原操作状态"
            ) from None
        finally:
            entry["pending"] = False
