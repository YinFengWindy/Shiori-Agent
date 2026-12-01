"""Runtime access to the same models that generate the host client contract."""

from typing import Any

from pydantic import BaseModel

from .events import EVENT_MODELS
from .responses import RESPONSE_MODELS, ClientSessionState


def response_model(
    method: str, payload: dict[str, Any], *, observed: bool = False
) -> BaseModel:
    """Validate a business result before or after connection observation is attached."""
    model = (
        ClientSessionState
        if method == "session.sync" and not observed
        else RESPONSE_MODELS[method]
    )
    return model.model_validate(payload)


def response_payload(method: str, payload: dict[str, Any]) -> dict[str, Any]:
    """Construct the owner's formal result; private RPC keeps its own contract."""
    if method not in RESPONSE_MODELS:
        return payload
    return response_model(method, payload).model_dump(exclude_unset=True)


def event_payload(method: str, payload: dict[str, Any]) -> dict[str, Any]:
    """Construct one registered business event without projecting plugin IPC."""
    model = EVENT_MODELS.get(method)
    if model is None:
        return payload
    return model.model_validate(payload).model_dump(exclude_unset=True)
