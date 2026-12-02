"""Strict base for generated host business data."""

from pydantic import BaseModel, ConfigDict


class ClientDTO(BaseModel):
    """Explicit wire fields; producers never forward arbitrary model attributes."""

    model_config = ConfigDict(strict=True, extra="forbid")
