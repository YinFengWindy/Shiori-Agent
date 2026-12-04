"""Shared request admission before business scheduling or side effects."""

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from shiori_sdk.bridge import BridgeError

from .caller import ClientCaller
from .contracts.requests import REQUEST_MODELS, validate_payload
from .contracts.resources import LocalFileImportRequest
from .contracts.roles import LocalRoleUpdateRequest
from .contracts.management import PRIVATE_INSTANCE_MODELS
from pydantic import ValidationError

PRIVATE_MODELS = {
    **PRIVATE_INSTANCE_MODELS,
    "files.importLocal": LocalFileImportRequest,
    "roles.updateLocal": LocalRoleUpdateRequest,
}


class AdmissionDenied(ValueError):
    """A protocol or authority rejection that has not executed business work."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.error = BridgeError(code, message, {"request_outcome": "rejected"})


@dataclass
class PreparedPayload:
    """Transport-owned temporary resources held through one admitted execution."""

    payload: dict[str, Any]
    accepted: Callable[[], None]
    release: Callable[[], None]


PreparePayload = Callable[[str, dict[str, Any]], PreparedPayload]


def admit_request(request: dict[str, Any], caller: ClientCaller) -> dict[str, Any]:
    """Admit known business methods; private legacy RPC remains local-only."""
    caller.recheck()
    method = request.get("method")
    if (
        isinstance(method, str)
        and (
            method.strip().startswith("native.")
            or method.strip().startswith("instance.host.register")
        )
        or str(request.get("type", "")).startswith("native.")
    ):
        raise AdmissionDenied("forbidden", "原生控制帧不能通过业务请求发送")
    # Private and legacy dispatch must use the exact spelling checked at admission.
    if not isinstance(method, str) or not method or method != method.strip():
        raise AdmissionDenied("invalid_request", "请求方法无效")
    if method not in REQUEST_MODELS:
        if caller.authority == "local_owner":
            if method in PRIVATE_MODELS:
                try:
                    payload = (
                        PRIVATE_MODELS[method]
                        .model_validate(request.get("payload", {}))
                        .model_dump(exclude_unset=True)
                    )
                except ValidationError:
                    raise AdmissionDenied("invalid_request", "请求参数无效") from None
                return {**request, "payload": payload}
            return request
        raise AdmissionDenied("forbidden", "此操作未向已配对客户端开放")
    request_id = request.get("id")
    if (
        set(request) - {"id", "method", "payload"}
        or not isinstance(request_id, str)
        or not request_id.strip()
        or len(request_id) > 128
    ):
        raise AdmissionDenied("invalid_request", "请求字段无效")
    try:
        payload = validate_payload(method, request.get("payload", {}))
    except ValueError as exc:
        raise AdmissionDenied("invalid_request", str(exc)) from None
    return {"id": request_id, "method": method, "payload": payload}
