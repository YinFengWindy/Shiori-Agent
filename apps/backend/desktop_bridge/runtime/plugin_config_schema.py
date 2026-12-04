"""Bounded schema classification shared by public projection and patch admission."""

from __future__ import annotations

import json
import math
from dataclasses import dataclass, field, replace
from typing import Any, Literal

from agent.config import has_config_reference

ConfigPath = tuple[str | int, ...]
FieldKind = Literal[
    "object",
    "array",
    "string",
    "integer",
    "number",
    "boolean",
    "null",
    "union",
    "opaque",
]
_MISSING = object()
_SECRET_HINTS = ("secret", "token", "password", "api_key", "apikey")


@dataclass(frozen=True)
class SchemaLimits:
    """Public analysis/projection limits, independent of private SDK configuration."""

    raw_bytes: int = 512 * 1024
    raw_nodes: int = 16384
    raw_depth: int = 64
    depth: int = 16
    ref_hops: int = 32
    occurrences: int = 8192
    value_nodes: int = 8192
    array_items: int = 4096
    value_bytes: int = 256 * 1024
    schema_bytes: int = 512 * 1024
    metadata_bytes: int = 128 * 1024
    protected_fields: int = 256
    envelope_bytes: int = 1024 * 1024


DEFAULT_LIMITS = SchemaLimits()


class SchemaBudgetError(ValueError):
    """Fixed safe reason; never includes a schema/value or a replacement secret."""


def check_json_budget(
    value: Any,
    *,
    byte_limit: int,
    node_limit: int,
    depth_limit: int,
    array_limit: int | None = None,
) -> None:
    """Bound traversal before serialization; reject non-JSON and cyclic input."""
    count = 0
    stack: list[tuple[Any, int, frozenset[int]]] = [(value, 0, frozenset())]
    while stack:
        item, depth, ancestors = stack.pop()
        count += 1
        if count > node_limit or depth > depth_limit:
            raise SchemaBudgetError("configuration_structure_limit")
        if isinstance(item, (dict, list)):
            if id(item) in ancestors:
                raise SchemaBudgetError("configuration_cycle")
            lineage = ancestors | {id(item)}
            if isinstance(item, dict):
                if len(item) > node_limit:
                    raise SchemaBudgetError("configuration_structure_limit")
                for key in item:
                    if not isinstance(key, str) or len(key) > byte_limit:
                        raise SchemaBudgetError("configuration_invalid_key")
                children = item.values()
            else:
                if len(item) > (array_limit if array_limit is not None else node_limit):
                    raise SchemaBudgetError("configuration_array_limit")
                children = item
            if count + len(stack) + len(children) > node_limit:
                raise SchemaBudgetError("configuration_structure_limit")
            stack.extend((child, depth + 1, lineage) for child in children)
        elif isinstance(item, str):
            if len(item) > byte_limit:
                raise SchemaBudgetError("configuration_byte_limit")
        elif isinstance(item, float):
            if not math.isfinite(item):
                raise SchemaBudgetError("configuration_non_json")
        elif item is not None and not isinstance(item, (bool, int)):
            raise SchemaBudgetError("configuration_non_json")
    size = 0
    try:
        for chunk in json.JSONEncoder(
            ensure_ascii=False, allow_nan=False, separators=(",", ":")
        ).iterencode(value):
            size += len(chunk.encode("utf-8"))
            if size > byte_limit:
                raise SchemaBudgetError("configuration_byte_limit")
    except (TypeError, ValueError, UnicodeError) as error:
        if isinstance(error, SchemaBudgetError):
            raise
        raise SchemaBudgetError("configuration_non_json") from None


@dataclass(frozen=True)
class FieldPolicy:
    """Classification at an exact boundary; a shorter path denotes a protected ancestor."""

    path: ConfigPath
    kind: FieldKind
    protected: bool
    opaque: bool
    reason: str = ""


@dataclass(frozen=True)
class _Node:
    kind: FieldKind
    protected: bool = False
    reason: str = ""
    schema: dict[str, Any] = field(default_factory=dict)
    properties: dict[str, _Node] = field(default_factory=dict)
    additional: _Node | None = None
    item: _Node | None = None
    branches: tuple[_Node, ...] = ()
    required: tuple[str, ...] = ()
    const: object = _MISSING
    enum: tuple[object, ...] | None = None


def _opaque(reason: str) -> _Node:
    return _Node("opaque", protected=True, reason=reason)


def _type_matches(node: _Node, value: Any) -> bool:
    if node.const is not _MISSING and (
        type(node.const) is not type(value) or node.const != value
    ):
        return False
    if node.enum is not None and not any(
        type(option) is type(value) and option == value for option in node.enum
    ):
        return False
    if node.kind == "object":
        return (
            isinstance(value, dict)
            and all(key in value for key in node.required)
            and all(
                key not in value
                or child.const is _MISSING
                or _type_matches(child, value[key])
                for key, child in node.properties.items()
            )
        )
    if node.kind == "array":
        return isinstance(value, list)
    if node.kind == "string":
        return isinstance(value, str)
    if node.kind == "integer":
        return isinstance(value, int) and not isinstance(value, bool)
    if node.kind == "number":
        return isinstance(value, (float, int)) and not isinstance(value, bool)
    if node.kind == "boolean":
        return isinstance(value, bool)
    if node.kind == "null":
        return value is None
    return False


def _resolve(node: _Node, value: Any) -> _Node:
    if node.kind != "union":
        return node
    candidates = [branch for branch in node.branches if _type_matches(branch, value)]
    if len(candidates) != 1:
        return _opaque("ambiguous_schema_union")
    chosen = candidates[0]
    return replace(chosen, protected=chosen.protected or node.protected)


def _shape_matches(node: _Node, value: Any) -> bool:
    if node.kind == "object":
        return isinstance(value, dict)
    return _type_matches(replace(node, const=_MISSING, enum=None), value)


@dataclass(frozen=True)
class SchemaPolicy:
    """One immutable schema analysis for both reads and writes; contains no config values."""

    _root: _Node
    limits: SchemaLimits
    schema: dict[str, Any]
    reason: str = ""

    def _locate(
        self, path: ConfigPath, effective_values: Any
    ) -> tuple[_Node, Any, ConfigPath]:
        node, value = self._root, effective_values
        traversed: ConfigPath = ()
        for segment in path:
            node = _resolve(node, value)
            if isinstance(value, str) and len(value) > self.limits.value_bytes:
                return _opaque("value_projection_limit"), value, traversed
            if (
                node.protected
                or node.kind == "opaque"
                or isinstance(value, str)
                and has_config_reference(value)
            ):
                return replace(node, protected=True), value, traversed
            if value is not _MISSING and not _shape_matches(node, value):
                return _opaque("configuration_shape_mismatch"), value, traversed
            if node.kind == "object" and isinstance(segment, str):
                node = (
                    node.properties.get(segment)
                    or node.additional
                    or _opaque("unknown_schema_field")
                )
                if any(hint in segment.lower() for hint in _SECRET_HINTS):
                    node = replace(node, protected=True)
                value = (
                    value.get(segment, _MISSING)
                    if isinstance(value, dict)
                    else _MISSING
                )
            elif (
                node.kind == "array"
                and isinstance(segment, int)
                and not isinstance(segment, bool)
                and segment >= 0
            ):
                node = node.item or _opaque("unknown_array_items")
                value = (
                    value[segment]
                    if isinstance(value, list) and segment < len(value)
                    else _MISSING
                )
            else:
                return _opaque("invalid_schema_path"), value, traversed
            traversed += (segment,)
        node = _resolve(node, value)
        return node, value, traversed

    def object_keys_at(
        self, path: ConfigPath, effective_values: object
    ) -> tuple[str, ...]:
        """Declared keys of the selected object branch, including unconfigured fields."""
        node, _, boundary = self._locate(path, effective_values)
        if boundary != path or node.protected or node.kind != "object":
            return ()
        return tuple(node.properties)

    def field_at(self, path: ConfigPath, effective_values: object) -> FieldPolicy:
        """Classify the addressed subtree without traversing unrelated stored siblings."""
        node, value, boundary = self._locate(path, effective_values)
        if node.kind == "opaque":
            return FieldPolicy(boundary, node.kind, True, True, node.reason)
        # Ordinary objects are containers, not atomic replacement values. Inspect
        # their children separately so an unchanged large nested sibling does not
        # hide or reject a small addressed field.
        if (
            value is not _MISSING
            and boundary
            and (node.kind != "object" or node.protected)
        ):
            try:
                check_json_budget(
                    value,
                    byte_limit=self.limits.value_bytes,
                    node_limit=self.limits.value_nodes,
                    depth_limit=self.limits.depth,
                    array_limit=self.limits.array_items,
                )
            except SchemaBudgetError:
                return FieldPolicy(
                    boundary, node.kind, True, True, "value_projection_limit"
                )
        protected = (
            node.protected or isinstance(value, str) and has_config_reference(value)
        )
        if value is not _MISSING and not protected and not _shape_matches(node, value):
            return FieldPolicy(
                boundary, node.kind, True, True, "configuration_shape_mismatch"
            )
        return FieldPolicy(boundary, node.kind, protected, False)


def _public_schema(node: _Node) -> dict[str, Any]:
    if node.kind == "opaque":
        return {"writeOnly": True}
    result = dict(node.schema)
    if node.protected:
        result.pop("title", None)
        result.pop("description", None)
        result.pop("enum", None)
        result.pop("const", None)
        result["writeOnly"] = True
        return result
    if node.kind == "object":
        result["properties"] = {
            key: _public_schema(child) for key, child in node.properties.items()
        }
        if node.required:
            result["required"] = list(node.required)
        result["additionalProperties"] = (
            _public_schema(node.additional) if node.additional else False
        )
    elif node.kind == "array":
        result["items"] = _public_schema(node.item or _opaque("unknown_array_items"))
    elif node.kind == "union":
        result["anyOf"] = [_public_schema(branch) for branch in node.branches]
    return result


def analyze_plugin_schema(
    schema: object, *, limits: SchemaLimits = DEFAULT_LIMITS
) -> SchemaPolicy:
    """Analyze bounded local references/unions; unsafe subtrees become opaque, never raw."""
    occurrences = 0

    def reference(pointer: str) -> object:
        if pointer == "#":
            return schema
        if not pointer.startswith("#/"):
            return None
        current: Any = schema
        for part in pointer[2:].split("/"):
            key = part.replace("~1", "/").replace("~0", "~")
            if not isinstance(current, dict) or key not in current:
                return None
            current = current[key]
        return current

    def compile_node(
        fragment: Any,
        *,
        name: str = "",
        inherited: bool = False,
        depth: int = 0,
        refs: tuple[str, ...] = (),
    ) -> _Node:
        nonlocal occurrences
        occurrences += 1
        if occurrences > limits.occurrences:
            raise SchemaBudgetError("schema_expansion_limit")
        if depth > limits.depth:
            return _opaque("schema_depth_limit")
        if not isinstance(fragment, dict):
            return _opaque("unsupported_schema")
        secret = (
            inherited
            or fragment.get("writeOnly") is True
            or fragment.get("format") == "password"
            or any(hint in name.lower() for hint in _SECRET_HINTS)
        )
        if "$ref" in fragment:
            pointer = fragment["$ref"]
            if (
                not isinstance(pointer, str)
                or pointer in refs
                or len(refs) >= limits.ref_hops
            ):
                return _opaque("schema_reference_cycle_or_limit")
            target = reference(pointer)
            if not isinstance(target, dict):
                return _opaque("unsupported_schema_reference")
            siblings = {key: value for key, value in fragment.items() if key != "$ref"}
            if any(
                key
                not in {
                    "$defs",
                    "definitions",
                    "$schema",
                    "$id",
                    "title",
                    "description",
                    "default",
                    "examples",
                    "writeOnly",
                    "format",
                }
                for key in siblings
            ):
                return _opaque("unsupported_reference_siblings")
            secret = (
                secret
                or target.get("writeOnly") is True
                or target.get("format") == "password"
            )
            return compile_node(
                {**target, **siblings},
                name=name,
                inherited=secret,
                depth=depth,
                refs=(*refs, pointer),
            )
        if any(
            key in fragment
            for key in (
                "allOf",
                "not",
                "if",
                "then",
                "else",
                "patternProperties",
                "unevaluatedProperties",
                "dependentSchemas",
                "prefixItems",
            )
        ):
            return _opaque("unsupported_schema_composition")
        safe: dict[str, Any] = {}
        for key in (
            "title",
            "description",
            "minimum",
            "maximum",
            "exclusiveMinimum",
            "exclusiveMaximum",
            "minLength",
            "maxLength",
            "minItems",
            "maxItems",
            "unit",
        ):
            value = fragment.get(key, _MISSING)
            if isinstance(value, (str, int, float)) and not isinstance(value, bool):
                if not isinstance(value, str) or not has_config_reference(value):
                    safe[key] = value
        if "anyOf" in fragment and "oneOf" in fragment:
            return _opaque("unsupported_schema_union")
        alternatives = fragment.get("anyOf", fragment.get("oneOf"))
        if alternatives is not None:
            if not isinstance(alternatives, list) or not alternatives:
                return _opaque("unsupported_schema_union")
            branches = tuple(
                compile_node(
                    branch, name=name, inherited=secret, depth=depth, refs=refs
                )
                for branch in alternatives
            )
            if any(branch.kind == "opaque" for branch in branches):
                return _opaque("unsupported_schema_union_branch")
            return _Node("union", secret, schema=safe, branches=branches)
        kind = fragment.get("type", "object" if "properties" in fragment else None)
        if isinstance(kind, list):
            branches = tuple(
                compile_node(
                    {**fragment, "type": item},
                    name=name,
                    inherited=secret,
                    depth=depth,
                    refs=refs,
                )
                for item in kind
            )
            if not branches or any(branch.kind == "opaque" for branch in branches):
                return _opaque("unsupported_schema_union_branch")
            return _Node("union", secret, schema=safe, branches=branches)
        if not isinstance(kind, str) or kind not in (
            "object",
            "array",
            "string",
            "integer",
            "number",
            "boolean",
            "null",
        ):
            return _opaque("unsupported_schema_type")
        safe["type"] = kind
        enumeration = fragment.get("enum")
        if enumeration is not None and (
            not isinstance(enumeration, list)
            or any(isinstance(value, (dict, list)) for value in enumeration)
        ):
            return _opaque("unsupported_schema_enum")
        constant = fragment.get("const", _MISSING)
        if isinstance(constant, (dict, list)):
            return _opaque("unsupported_schema_const")
        if not secret:
            if enumeration is not None:
                if any(
                    isinstance(value, str) and has_config_reference(value)
                    for value in enumeration
                ):
                    return _opaque("protected_schema_enum")
                safe["enum"] = enumeration
            if constant is not _MISSING:
                if isinstance(constant, str) and has_config_reference(constant):
                    return _opaque("protected_schema_const")
                safe["const"] = constant
        properties: dict[str, _Node] = {}
        additional = item = None
        required: tuple[str, ...] = ()
        if kind == "object":
            raw_properties = fragment.get("properties", {})
            raw_required = fragment.get("required", [])
            if (
                not isinstance(raw_properties, dict)
                or not isinstance(raw_required, list)
                or not all(isinstance(key, str) for key in raw_required)
            ):
                return _opaque("unsupported_object_schema")
            properties = {
                key: compile_node(
                    value, name=key, inherited=secret, depth=depth + 1, refs=refs
                )
                for key, value in raw_properties.items()
            }
            required = tuple(raw_required)
            extra = fragment.get("additionalProperties", True)
            additional = (
                None
                if extra is False
                else compile_node(extra, inherited=secret, depth=depth + 1, refs=refs)
            )
        elif kind == "array":
            item = compile_node(
                fragment.get("items"), inherited=secret, depth=depth + 1, refs=refs
            )
        return _Node(
            kind,
            secret,
            schema=safe,
            properties=properties,
            additional=additional,
            item=item,
            required=required,
            const=constant,
            enum=tuple(enumeration) if enumeration is not None else None,
        )

    try:
        check_json_budget(
            schema,
            byte_limit=limits.raw_bytes,
            node_limit=limits.raw_nodes,
            depth_limit=limits.raw_depth,
        )
        root = compile_node(schema)
        public = _public_schema(root)
        check_json_budget(
            public,
            byte_limit=limits.schema_bytes,
            node_limit=limits.raw_nodes,
            depth_limit=limits.raw_depth,
        )
        return SchemaPolicy(
            root, limits, public, root.reason if root.kind == "opaque" else ""
        )
    except SchemaBudgetError as error:
        return SchemaPolicy(_opaque(str(error)), limits, {}, str(error))
