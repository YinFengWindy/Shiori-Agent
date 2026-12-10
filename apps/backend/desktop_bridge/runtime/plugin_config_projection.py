"""Safe configuration reads, using the same field policy as patch admission."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from agent.config import has_config_reference
from client_api.contracts.plugin_config import (
    ClientAtomicConfigField,
    ClientPluginConfigProjection,
    ClientProtectedField,
)
from desktop_bridge.runtime.plugin_config_schema import (
    ConfigPath,
    FieldPolicy,
    SchemaBudgetError,
    SchemaPolicy,
    check_json_budget,
)

_ABSENT = object()
_OMITTED = object()


def project_plugin_config(
    policy: SchemaPolicy,
    stored_values: dict[str, Any],
    defaults: dict[str, Any],
    *,
    reference_available: Callable[[object], bool],
    revision_for: Callable[[tuple[str, ...], object], str],
) -> ClientPluginConfigProjection:
    """Project raw committed values without resolving or returning protected content.

    Defaults retain the existing top-level merge semantics. Injected callbacks belong
    to the actual configuration owner: this module neither reads the environment nor
    invents public field revisions.
    """
    limits = policy.limits
    protected: list[ClientProtectedField] = []
    atomic: list[ClientAtomicConfigField] = []
    visited = 0

    def unsupported(reason: str) -> ClientPluginConfigProjection:
        return ClientPluginConfigProjection(
            status="unsupported",
            reason=reason,
            schema=None,
            values={},
            protected_fields=[],
            atomic_fields=[],
        )

    if policy.reason:
        return unsupported(policy.reason)
    # Bound the root key set before copying or traversing any stored values. Each
    # selected subtree is bounded independently, so an old large sibling can stay.
    if len(stored_values) + len(defaults) > limits.value_nodes:
        return unsupported("configuration_structure_limit")
    effective = {**defaults, **stored_values}
    root = policy.field_at((), effective)
    if root.protected or root.kind != "object":
        return unsupported(root.reason or "unsupported_configuration_root")

    def protect(path: ConfigPath, value: Any, field: FieldPolicy) -> None:
        if len(protected) >= limits.protected_fields:
            raise SchemaBudgetError("protected_metadata_limit")
        configured = value is not _ABSENT and value is not None and value != ""
        if isinstance(value, (dict, list)) and not value:
            configured = False
        # A hidden opaque subtree is not recursively examined. Its boundary can
        # still be a known reference string; otherwise its availability is unknown.
        is_reference = (
            isinstance(value, str)
            and len(value) <= limits.value_bytes
            and has_config_reference(value)
        )
        if not field.opaque and configured:
            is_reference = has_config_reference(value)
        available = (
            reference_available(value)
            if is_reference
            else None if field.opaque and configured else configured
        )
        protected.append(
            ClientProtectedField(
                path=list(path),
                kind=(
                    "reference"
                    if is_reference
                    else "literal" if configured else "empty"
                ),
                configured=configured,
                available=available,
                opaque=field.opaque,
            )
        )

    def project(path: ConfigPath, value: Any, *, in_array: bool = False) -> object:
        nonlocal visited
        visited += 1
        if visited > limits.value_nodes or len(path) > limits.depth:
            raise SchemaBudgetError("configuration_structure_limit")
        if any(
            isinstance(key, str) and (not key or len(key.encode("utf-8")) > 128)
            for key in path
        ):
            raise SchemaBudgetError("configuration_path_limit")
        if sum(len(str(key).encode("utf-8")) + 1 for key in path) > 1024:
            raise SchemaBudgetError("configuration_path_limit")
        field = policy.field_at(path, effective)
        protected_before = len(protected)
        is_atomic = isinstance(value, list) and bool(path) and not in_array
        result: Any
        if field.protected:
            protect(path, value, field)
            result = _OMITTED
        elif value is _ABSENT:
            result = _OMITTED
        elif field.kind == "object" and isinstance(value, dict):
            result = project_object(path, value, in_array=in_array)
        elif field.kind == "array" and isinstance(value, list):
            result = []
            for index, item in enumerate(value):
                projected = project((*path, index), item, in_array=True)
                # This is a positional skeleton, never a replacement value. The
                # corresponding protected_fields entry requires an explicit edit.
                result.append(None if projected is _OMITTED else projected)
        else:
            result = value
        if is_atomic:
            # No indices occur above an outermost array. Nested arrays belong to
            # this one whole-value revision rather than independent index patches.
            keys = tuple(key for key in path if isinstance(key, str))
            atomic.append(
                ClientAtomicConfigField(
                    path=list(keys),
                    field_revision=revision_for(keys, value),
                    contains_protected=len(protected) != protected_before,
                )
            )
        return result

    def project_object(
        path: ConfigPath, value: dict[str, Any], *, in_array: bool
    ) -> dict[str, Any]:
        declared = policy.object_keys_at(path, effective)
        keys = dict.fromkeys((*declared, *value))
        if len(keys) > limits.value_nodes - visited:
            raise SchemaBudgetError("configuration_structure_limit")
        output: dict[str, Any] = {}
        for key in keys:
            if not isinstance(key, str):
                raise SchemaBudgetError("configuration_invalid_key")
            projected = project(
                (*path, key), value.get(key, _ABSENT), in_array=in_array
            )
            if projected is not _OMITTED:
                output[key] = projected
        return output

    try:
        values = project_object((), effective, in_array=False)
        check_json_budget(
            values,
            byte_limit=limits.value_bytes,
            node_limit=limits.value_nodes,
            depth_limit=limits.depth,
            array_limit=limits.array_items,
        )
        metadata = [item.model_dump() for item in protected]
        check_json_budget(
            metadata,
            byte_limit=limits.metadata_bytes,
            node_limit=limits.raw_nodes,
            depth_limit=limits.raw_depth,
        )
        # Unsetting a parent also removes its protected descendants. Even empty
        # protected positions require explicit decisions under patch admission.
        protected_roots = {item.path[0] for item in protected}
        required = set(policy.schema.get("required", ()))
        schema = {
            **policy.schema,
            "x-shiori-overridden-fields": [
                key
                for key in policy.schema.get("properties", {})
                if key in stored_values
                and key in values
                and key not in required
                and key not in protected_roots
            ],
        }
        check_json_budget(
            schema,
            byte_limit=limits.schema_bytes,
            node_limit=limits.raw_nodes,
            depth_limit=limits.raw_depth,
        )
        projection = ClientPluginConfigProjection(
            status="editable",
            reason="",
            schema=schema,
            values=values,
            protected_fields=protected,
            atomic_fields=atomic,
        )
        check_json_budget(
            projection.model_dump(),
            byte_limit=limits.envelope_bytes,
            node_limit=limits.raw_nodes * 3,
            depth_limit=limits.raw_depth,
        )
        return projection
    except SchemaBudgetError as error:
        return unsupported(str(error))
