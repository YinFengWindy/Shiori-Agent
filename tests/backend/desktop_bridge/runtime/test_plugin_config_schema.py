"""Privacy/resource regressions for the classifier shared with patch admission."""

import json
from dataclasses import replace

from desktop_bridge.runtime.plugin_config_schema import (
    DEFAULT_LIMITS,
    analyze_plugin_schema,
)


def test_nested_references_and_inherited_secrets_share_exact_write_boundaries():
    schema = {
        "type": "object",
        "$defs": {
            "Credential": {
                "type": "object",
                "properties": {
                    "api_key": {
                        "type": "string",
                        "writeOnly": True,
                        "default": "SYNTHETIC_DEFAULT",
                        "examples": ["SYNTHETIC_EXAMPLE"],
                    },
                    "timeout": {"type": "integer", "minimum": 1},
                },
            },
            "Hidden": {"type": "string", "writeOnly": True},
        },
        "properties": {
            "credential": {"$ref": "#/$defs/Credential"},
            "optional": {"anyOf": [{"$ref": "#/$defs/Credential"}, {"type": "null"}]},
            "secrets": {"type": "object", "additionalProperties": {"type": "string"}},
            "port": {"type": "integer"},
            "hidden": {"$ref": "#/$defs/Hidden", "writeOnly": False},
        },
    }
    values = {
        "credential": {"api_key": "SYNTHETIC_LITERAL", "timeout": 30},
        "optional": None,
        "secrets": {"ordinary_name": "SYNTHETIC_INHERITED"},
        "port": "prefix-${A59_SYNTHETIC_PORT}",
        "hidden": "SYNTHETIC_OVERRIDE_ATTEMPT",
    }
    policy = analyze_plugin_schema(schema)
    assert not policy.reason
    assert policy.field_at(("credential", "timeout"), values).protected is False
    secret = policy.field_at(("credential", "api_key"), values)
    assert secret.protected and not secret.opaque
    inherited = policy.field_at(("secrets", "ordinary_name"), values)
    assert inherited.protected and inherited.path == ("secrets",)
    assert policy.field_at(("port",), values).protected
    assert policy.field_at(("hidden",), values).protected
    assert policy.field_at(("optional",), values).kind == "null"
    public = json.dumps(policy.schema)
    assert "SYNTHETIC_" not in public
    assert "default" not in public and "examples" not in public


def test_discriminator_selection_does_not_turn_ambiguous_or_unknown_branches_public():
    def branch(tag, key):
        return {
            "type": "object",
            "required": ["kind"],
            "properties": {
                "kind": {"type": "string", "const": tag},
                key: {"type": "string"},
            },
        }

    schema = {
        "type": "object",
        "properties": {
            "auth": {"oneOf": [branch("api", "token"), branch("none", "description")]},
            "ambiguous": {
                "anyOf": [{"type": "string"}, {"type": "string", "writeOnly": True}]
            },
            "unknown": {
                "anyOf": [
                    {"type": "string"},
                    {"$ref": "https://unavailable.invalid/schema"},
                ]
            },
        },
    }
    values = {
        "auth": {"kind": "api", "token": "SYNTHETIC"},
        "ambiguous": "SYNTHETIC",
        "unknown": "SYNTHETIC",
    }
    policy = analyze_plugin_schema(schema)
    assert policy.field_at(("auth", "token"), values).protected
    assert not policy.field_at(("auth", "kind"), values).protected
    assert policy.field_at(("ambiguous",), values).opaque
    assert policy.field_at(("unknown",), values).opaque


def test_recursive_schema_and_shared_reference_expansion_stop_with_safe_policy():
    recursive = {
        "type": "object",
        "$defs": {
            "Node": {
                "type": "object",
                "properties": {
                    "name": {"type": "string"},
                    "next": {"$ref": "#/$defs/Node"},
                },
            }
        },
        "properties": {"node": {"$ref": "#/$defs/Node"}},
    }
    policy = analyze_plugin_schema(recursive)
    assert not policy.reason
    assert policy.field_at(
        ("node", "next", "name"), {"node": {"next": {"name": "SYNTHETIC"}}}
    ).opaque
    definitions = {"L0": {"type": "string"}}
    for level in range(1, 16):
        definitions[f"L{level}"] = {
            "type": "object",
            "properties": {
                name: {"$ref": f"#/$defs/L{level - 1}"} for name in ("left", "right")
            },
        }
    expanded = analyze_plugin_schema({"$defs": definitions, "$ref": "#/$defs/L15"})
    assert expanded.reason == "schema_expansion_limit"
    assert expanded.schema == {}
    assert expanded.field_at(("left",), {}).opaque


def test_target_classification_keeps_large_unchanged_siblings_and_honors_utf8_limits():
    policy = analyze_plugin_schema(
        {
            "type": "object",
            "properties": {
                "small": {"type": "integer"},
                "large": {"type": "string"},
            },
        }
    )
    values = {"small": 2, "large": "x" * (DEFAULT_LIMITS.value_bytes + 1)}
    assert not policy.field_at(("small",), values).protected
    assert policy.field_at(("large",), values).opaque
    assert policy.field_at(("small",), {"small": {"unrecognized": "SYNTHETIC"}}).opaque
    bounded = analyze_plugin_schema(
        {"type": "string", "description": "合成" * 30},
        limits=replace(DEFAULT_LIMITS, raw_bytes=100),
    )
    assert bounded.reason == "configuration_byte_limit"
