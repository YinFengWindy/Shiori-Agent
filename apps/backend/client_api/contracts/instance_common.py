"""Bounded identities shared by instance management operations."""

from typing import Annotated
from pydantic import Field
from .base import ClientDTO

InstanceIdentity = Annotated[str, Field(min_length=1, max_length=256, pattern=r"\S")]


class InstanceOperationRequest(ClientDTO):
    """Original caller-scoped attempt; missing receipts never authorize replay."""

    operation_id: InstanceIdentity
    expected_epoch: InstanceIdentity


class InstanceApplied(ClientDTO):
    """A completed runtime application, independent of a later refresh."""

    operation_id: str
    epoch: str
    generation: int
    changed: bool


class InstanceOperationResult(ClientDTO):
    """A safe known result or explicit absence of knowledge."""

    found: bool
    operation_id: str
    epoch: str
    result: InstanceApplied | None = None
