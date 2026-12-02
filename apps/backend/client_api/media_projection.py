"""Translate only named media positions in already typed business DTOs."""

from pathlib import Path

from pydantic import BaseModel

from .contracts.models import (
    ClientMediaItem,
    ClientMessage,
    ClientRole,
    ClientSessionMetadata,
)
from .media import RemoteMedia


class RemoteMediaProjection:
    """No business field whitelist and no recursive grants from arbitrary JSON."""

    def __init__(self, media: RemoteMedia) -> None:
        self.media = media

    def project(self, value: BaseModel) -> BaseModel:
        """Preserve every typed field while authorizing explicit media slots only."""
        if isinstance(value, ClientRole):
            return value.model_copy(
                update={
                    "avatar_abs": self.media.grant(value.avatar_abs),
                    "chat_background_abs": self.media.grant(value.chat_background_abs),
                    "illustrations_abs": [
                        # Relative asset IDs and locations are parallel arrays;
                        # a missing file must not shift another image's binding.
                        self.media.grant(path) or ""
                        for path in value.illustrations_abs
                    ],
                }
            )
        if isinstance(value, ClientMessage):
            items = [
                ClientMediaItem.model_validate({**ref, "index": index})
                for index, location in enumerate(value.media)
                if (ref := self.media.describe(location)) is not None
            ]
            return value.model_copy(
                update={"media": [item.url for item in items], "media_items": items}
            )
        if isinstance(value, ClientSessionMetadata):
            location = value.active_illustration
            if location and Path(location).is_absolute():
                return value.model_copy(
                    update={"active_illustration": self.media.grant(location)}
                )
            return value
        updates = {}
        for field in value.model_fields_set:
            nested = getattr(value, field)
            if isinstance(nested, BaseModel):
                updates[field] = self.project(nested)
            elif isinstance(nested, list) and any(
                isinstance(item, BaseModel) for item in nested
            ):
                updates[field] = [
                    self.project(item) if isinstance(item, BaseModel) else item
                    for item in nested
                ]
        return value.model_copy(update=updates)
