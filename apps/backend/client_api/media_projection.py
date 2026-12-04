"""Translate only named media positions in already typed business DTOs."""

from pydantic import BaseModel

from .contracts.models import (
    ClientMessage,
    ClientRole,
)
from .media import RemoteMedia
from .contracts.resources import ClientResource
from urllib.parse import quote


class RemoteMediaProjection:
    """No business field whitelist and no recursive grants from arbitrary JSON."""

    def __init__(self, media: RemoteMedia) -> None:
        self.media = media

    def project(self, value: BaseModel) -> BaseModel:
        """Preserve every typed field while authorizing explicit media slots only."""
        if isinstance(value, ClientResource):
            return value.model_copy(
                update={
                    "url": (
                        "/api/resources/" + quote(value.id, safe="")
                        if value.availability == "available"
                        else None
                    )
                }
            )
        if isinstance(value, ClientRole):
            return value.model_copy(
                update={
                    "avatar_abs": (
                        "/api/resources/" + quote(value.avatar_resource.id, safe="")
                        if value.avatar_resource
                        and value.avatar_resource.availability == "available"
                        else None
                    ),
                    "chat_background_abs": (
                        "/api/resources/"
                        + quote(value.chat_background_resource.id, safe="")
                        if value.chat_background_resource
                        and value.chat_background_resource.availability == "available"
                        else None
                    ),
                    "illustrations_abs": [
                        (
                            "/api/resources/" + quote(item.resource.id, safe="")
                            if item.resource.availability == "available"
                            else ""
                        )
                        for item in value.illustration_resources
                    ],
                    "avatar_resource": (
                        self.project(value.avatar_resource)
                        if value.avatar_resource
                        else None
                    ),
                    "chat_background_resource": (
                        self.project(value.chat_background_resource)
                        if value.chat_background_resource
                        else None
                    ),
                    "illustration_resources": [
                        self.project(item) for item in value.illustration_resources
                    ],
                }
            )
        from .contracts.phone import (
            ClientPhoneMessage,
            ClientPhoneQuote,
            ClientPhoneConversation,
        )
        from .contracts.domains import ClientIdentity

        if isinstance(value, (ClientPhoneMessage, ClientPhoneQuote)):
            items = [self.project(item) for item in value.media_items]
            updates = {
                "media_items": items,
                "media": [item.url or "" for item in items],
            }
            if isinstance(value, ClientPhoneMessage):
                avatar = (
                    self.project(value.sender_avatar_resource)
                    if value.sender_avatar_resource
                    else None
                )
                updates.update(
                    sender_avatar_resource=avatar,
                    sender_avatar_abs=avatar.url if avatar else None,
                    quote=self.project(value.quote) if value.quote else None,
                )
            return value.model_copy(update=updates)
        if isinstance(value, (ClientPhoneConversation, ClientIdentity)):
            avatar = (
                self.project(value.avatar_resource) if value.avatar_resource else None
            )
            return value.model_copy(
                update={
                    "avatar_resource": avatar,
                    "avatar_abs": avatar.url if avatar else None,
                }
            )
        if isinstance(value, ClientMessage):
            items = [self.project(item) for item in value.media_items]
            return value.model_copy(
                update={
                    "media_items": items,
                    "media": [item.url or "" for item in items],
                }
            )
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
