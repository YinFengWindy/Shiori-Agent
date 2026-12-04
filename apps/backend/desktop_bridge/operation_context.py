"""Server-derived request identity; no public request field grants a scope."""

from contextvars import ContextVar
from uuid import uuid4
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from client_api.files import ClientFiles
    from client_api.caller import ClientCaller

# Stable across runtime generations, different after a process restart.
PROCESS_EPOCH = uuid4().hex
caller_scope: ContextVar[str] = ContextVar("chat_caller_scope", default="local")
operation_fingerprint: ContextVar[str | None] = ContextVar(
    "chat_operation_fingerprint", default=None
)

# The process file owner is injected only while an admitted request executes.
prepared_files: ContextVar["ClientFiles | None"] = ContextVar(
    "prepared_files", default=None
)

# The same server-authenticated caller rechecks queued work at the actual owner
# lock; this is internal request context, never a plugin SDK capability.
request_caller: ContextVar["ClientCaller | None"] = ContextVar(
    "request_caller", default=None
)
