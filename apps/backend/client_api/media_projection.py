"""Translate typed resource slots for the paired client, never arbitrary JSON."""

from urllib.parse import quote

from pydantic import BaseModel

from .contracts.domains import ClientIdentity
from .contracts.models import ClientMessage, ClientRole
from .contracts.phone import (
    ClientPhoneConversation,
    ClientPhoneMessage,
    ClientPhoneQuote,
)
from .contracts.resources import ClientResource


def _remote_resource(resource: ClientResource) -> ClientResource:
    url = (
        "/api/resources/" + quote(resource.id, safe="")
        if resource.availability == "available"
        else None
    )
    return resource.model_copy(update={"url": url})


def project_remote_media(value: BaseModel) -> BaseModel:
    """Use the same resource URL for each typed slot and its presentation fields."""
    if isinstance(value, ClientResource):
        return _remote_resource(value)
    if isinstance(value, (ClientRole, ClientPhoneConversation, ClientIdentity)):
        avatar = (
            _remote_resource(value.avatar_resource) if value.avatar_resource else None
        )
        updates = {
            "avatar_resource": avatar,
            "avatar_abs": avatar.url if avatar else None,
        }
        if isinstance(value, ClientRole):
            background = (
                _remote_resource(value.chat_background_resource)
                if value.chat_background_resource
                else None
            )
            illustrations = [
                item.model_copy(update={"resource": _remote_resource(item.resource)})
                for item in value.illustration_resources
            ]
            updates.update(
                chat_background_resource=background,
                chat_background_abs=background.url if background else None,
                illustration_resources=illustrations,
                illustrations_abs=[item.resource.url or "" for item in illustrations],
            )
        return value.model_copy(update=updates)
    if isinstance(value, (ClientMessage, ClientPhoneMessage, ClientPhoneQuote)):
        items = [_remote_resource(item) for item in value.media_items]
        updates = {"media_items": items, "media": [item.url or "" for item in items]}
        if isinstance(value, ClientPhoneMessage):
            avatar = (
                _remote_resource(value.sender_avatar_resource)
                if value.sender_avatar_resource
                else None
            )
            updates.update(
                sender_avatar_resource=avatar,
                sender_avatar_abs=avatar.url if avatar else None,
                quote=project_remote_media(value.quote) if value.quote else None,
            )
        return value.model_copy(update=updates)

    # Traverse typed envelopes only. Omitted fields must stay omitted on the wire.
    updates = {}
    for field in value.model_fields_set:
        nested = getattr(value, field)
        if isinstance(nested, BaseModel):
            updates[field] = project_remote_media(nested)
        elif isinstance(nested, list) and any(
            isinstance(item, BaseModel) for item in nested
        ):
            updates[field] = [
                project_remote_media(item) if isinstance(item, BaseModel) else item
                for item in nested
            ]
    return value.model_copy(update=updates)
