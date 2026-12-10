"""Bounded identities shared by instance management operations."""

from typing import Annotated
from pydantic import Field
from .base import ClientDTO

InstanceIdentity = Annotated[str, Field(min_length=1, max_length=256, pattern=r"\S")]


class InstanceOperationRequest(ClientDTO):
    """Original caller-scoped attempt; missing receipts never authorize replay."""

    operation_id: InstanceIdentity
    expected_epoch: InstanceIdentity
