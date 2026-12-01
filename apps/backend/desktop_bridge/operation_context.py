"""Server-derived request identity; no public request field grants a scope."""

from contextvars import ContextVar
from uuid import uuid4

# Stable across runtime generations, different after a process restart.
PROCESS_EPOCH = uuid4().hex
caller_scope: ContextVar[str] = ContextVar("chat_caller_scope", default="local")
operation_fingerprint: ContextVar[str | None] = ContextVar(
    "chat_operation_fingerprint", default=None
)
