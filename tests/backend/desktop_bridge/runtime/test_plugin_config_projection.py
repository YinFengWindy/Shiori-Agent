"""Actual DTO projection guards secret disclosure and bounded editable reads."""

import json
from copy import deepcopy
from dataclasses import replace

from desktop_bridge.runtime.plugin_config_projection import project_plugin_config
from desktop_bridge.runtime.plugin_config_schema import (
    DEFAULT_LIMITS,
    analyze_plugin_schema,
)


def test_restore_metadata_uses_committed_public_keys_even_when_values_match_defaults():
    annotation = "x-shiori-overridden-fields"
    policy = analyze_plugin_schema(
        {
            "type": "object",
            annotation: ["inherited", "SYNTHETIC_PLUGIN_CLAIM"],
            "properties": {
                "retries": {"type": "integer"},
                "aliases": {"type": "array", "items": {"type": "string"}},
                "inherited": {"type": "string"},
                "mandatory": {"type": "string"},
            },
            "required": ["mandatory"],
            "additionalProperties": {"type": "string"},
        }
    )
    defaults = {"retries": 0, "inherited": "default"}

    def read(stored):
        return project_plugin_config(
            policy,
            stored,
            defaults,
            reference_available=lambda raw: True,
            revision_for=lambda path, raw: "opaque-revision",
        )

    stored = {"mandatory": "present", "extra": "public", "retries": 0, "aliases": []}
    snapshot = read(stored)
    assert snapshot.schema_data is not None
    assert snapshot.schema_data[annotation] == ["retries", "aliases"]
    assert "SYNTHETIC_PLUGIN_CLAIM" not in snapshot.model_dump_json()
    restored = read({"mandatory": "present"})
    assert restored.schema_data is not None and restored.schema_data[annotation] == []
    assert restored.values["retries"] == snapshot.values["retries"]
    assert annotation not in policy.schema


def test_projection_removes_inherited_defaults_references_and_unknown_blobs():
    schema = {
        "type": "object",
        "$defs": {
            "Credential": {
                "type": "object",
                "properties": {
                    "api_key": {
                        "type": "string",
                        "default": "SYNTHETIC_SCHEMA_DEFAULT",
                        "examples": ["SYNTHETIC_SCHEMA_EXAMPLE"],
                    },
                    "timeout": {"type": "integer"},
                },
            }
        },
        "properties": {
            "credential": {"$ref": "#/$defs/Credential"},
            "backup": {"$ref": "#/$defs/Credential"},
            "secrets": {"type": "object", "additionalProperties": {"type": "string"}},
            "authorization": {"type": "string", "format": "password"},
            "default_token": {"type": "string"},
            "missing_token": {"type": "string"},
            "port": {"type": "integer"},
            "labels": {"type": "object", "additionalProperties": {"type": "string"}},
        },
    }
    stored = {
        "credential": {"api_key": "SYNTHETIC_LITERAL", "timeout": 30},
        "backup": {"timeout": 10},
        "secrets": {"ordinary": "SYNTHETIC_INHERITED"},
        "authorization": "SYNTHETIC_PASSWORD",
        "port": "${A59_SYNTHETIC_PORT}",
        "labels": {"display": "Public", "api_key": "SYNTHETIC_DYNAMIC"},
        "unknown": {"nested": "${A59_SYNTHETIC_HIDDEN}"},
    }
    defaults = {"default_token": "SYNTHETIC_DEFAULT"}
    original = deepcopy(stored)
    references = []

    def available(raw):
        references.append(raw)
        return False

    projection = project_plugin_config(
        analyze_plugin_schema(schema),
        stored,
        defaults,
        reference_available=available,
        revision_for=lambda path, raw: "opaque-revision",
    )
    assert projection.status == "editable"
    assert projection.values == {
        "credential": {"timeout": 30},
        "backup": {"timeout": 10},
        "labels": {"display": "Public"},
    }
    fields = {tuple(field.path): field for field in projection.protected_fields}
    assert (
        fields[("port",)].kind == "reference" and fields[("port",)].available is False
    )
    assert fields[("unknown",)].opaque and fields[("unknown",)].available is None
    assert fields[("missing_token",)].kind == "empty"
    assert not fields[("missing_token",)].configured
    assert fields[("default_token",)].configured
    assert references == ["${A59_SYNTHETIC_PORT}"]
    assert stored == original
    assert projection.schema_data is not None
    assert projection.schema_data["x-shiori-overridden-fields"] == []
    public = projection.model_dump_json()
    assert "SYNTHETIC" not in public and "${" not in public
    assert '"schema":' in public and '"schema_data":' not in public


def test_atomic_array_skeleton_preserves_order_and_exact_outer_revision():
    schema = {
        "type": "object",
        "properties": {
            "connections": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "label": {"type": "string"},
                        "token": {"type": "string"},
                        "ports": {"type": "array", "items": {"type": "integer"}},
                    },
                },
            },
            "aliases": {"type": "array", "items": {"type": "string"}},
            "session_tokens": {"type": "array", "items": {"type": "string"}},
        },
    }
    stored = {
        "connections": [
            {"label": "first", "token": "SYNTHETIC_1", "ports": [1, 2]},
            {"label": "second", "token": "SYNTHETIC_2", "ports": []},
        ],
        "aliases": ["before", "${A59_SYNTHETIC_ALIAS}", "after"],
        "session_tokens": ["SYNTHETIC_SESSION"],
    }
    revisions = []

    def revision(path, raw):
        revisions.append((path, raw))
        return "opaque-" + path[0]

    projection = project_plugin_config(
        analyze_plugin_schema(schema),
        stored,
        {},
        reference_available=lambda raw: True,
        revision_for=revision,
    )
    assert projection.status == "editable"
    assert projection.values == {
        "connections": [
            {"label": "first", "ports": [1, 2]},
            {"label": "second", "ports": []},
        ],
        "aliases": ["before", None, "after"],
    }
    fields = {tuple(field.path): field for field in projection.protected_fields}
    assert fields[("connections", 0, "token")].configured
    assert fields[("connections", 1, "token")].configured
    assert fields[("aliases", 1)].available is True
    assert [field.path for field in projection.atomic_fields] == [
        ["connections"],
        ["aliases"],
        ["session_tokens"],
    ]
    assert all(field.contains_protected for field in projection.atomic_fields)
    assert projection.schema_data is not None
    assert projection.schema_data["x-shiori-overridden-fields"] == []
    assert [path for path, _ in revisions] == [
        ("connections",),
        ("aliases",),
        ("session_tokens",),
    ]
    assert all(raw is stored[path[0]] for path, raw in revisions)
    assert "SYNTHETIC" not in projection.model_dump_json()


def test_large_existing_fields_stay_hidden_without_blocking_small_field_projection():
    schema = {
        "type": "object",
        "properties": {
            "small": {"type": "integer"},
            "large": {"type": "string"},
            "history": {"type": "array", "items": {"type": "string"}},
            "nested": {
                "type": "object",
                "properties": {
                    "timeout": {"type": "integer"},
                    "old_blob": {"type": "string"},
                },
            },
        },
    }
    stored = {
        "small": 7,
        "large": "SYNTHETIC" * DEFAULT_LIMITS.value_bytes,
        "history": ["SYNTHETIC"] * (DEFAULT_LIMITS.array_items + 1),
        "nested": {"timeout": 30, "old_blob": "SYNTHETIC" * DEFAULT_LIMITS.value_bytes},
    }
    projection = project_plugin_config(
        analyze_plugin_schema(schema),
        stored,
        {},
        reference_available=lambda raw: (_ for _ in ()).throw(
            AssertionError("opaque value examined")
        ),
        revision_for=lambda path, raw: "opaque-history-revision",
    )
    assert projection.status == "editable" and projection.values == {
        "small": 7,
        "nested": {"timeout": 30},
    }
    assert all(
        field.opaque and field.available is None
        for field in projection.protected_fields
    )
    assert projection.schema_data is not None
    assert projection.schema_data["x-shiori-overridden-fields"] == ["small"]
    assert projection.atomic_fields[0].path == ["history"]
    assert projection.atomic_fields[0].contains_protected
    assert "SYNTHETIC" not in projection.model_dump_json()


def test_projection_limits_fail_explicitly_without_returning_partial_saveable_values():
    schema = {
        "type": "object",
        "properties": {
            "public": {"type": "string"},
            "secrets": {"type": "array", "items": {"type": "string"}},
        },
    }

    def project(limits, values):
        return project_plugin_config(
            analyze_plugin_schema(schema, limits=limits),
            values,
            {},
            reference_available=lambda raw: True,
            revision_for=lambda path, raw: "opaque-revision",
        )

    # The safe schema alone fits exactly. The new annotation must also fit.
    base_schema = analyze_plugin_schema(schema).schema
    schema_bytes = len(json.dumps(base_schema, separators=(",", ":")).encode())
    for limits in (
        replace(DEFAULT_LIMITS, schema_bytes=schema_bytes),
        replace(DEFAULT_LIMITS, envelope_bytes=200),
        replace(DEFAULT_LIMITS, metadata_bytes=40),
    ):
        result = project(limits, {"public": "visible", "secrets": ["SYNTHETIC"]})
        assert result.status == "unsupported"
        assert result.reason == "configuration_byte_limit"
        assert result.values == {} and result.schema_data is None
        assert result.protected_fields == [] and result.atomic_fields == []
    result = project(
        replace(DEFAULT_LIMITS, protected_fields=2),
        {
            "public": "visible",
            "first_unknown": "SYNTHETIC_1",
            "second_unknown": "SYNTHETIC_2",
            "third_unknown": "SYNTHETIC_3",
        },
    )
    assert (
        result.status == "unsupported" and result.reason == "protected_metadata_limit"
    )
    assert "SYNTHETIC" not in result.model_dump_json()
