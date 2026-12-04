"""Public targets preserve exact conflicting records without exporting private grants."""

import json
from agent.plugin_host.manifest import PluginManifest
from agent.plugin_host.record import PluginRecord
from desktop_bridge.runtime.plugin_catalog import PluginCatalog


def test_private_and_public_targets_share_exact_records_without_path_or_grant_leak(
    tmp_path,
):
    owner = PluginCatalog()
    records = [
        PluginRecord(
            name=name,
            plugin_dir=tmp_path / name,
            entry_file=tmp_path / name / "plugin.py",
            import_path=name,
            manifest=PluginManifest(id="duplicate", sdk=">=4.1.0 <4.2.0"),
            source="workspace",
            fingerprint=name * 32,
        )
        for name in ("first", "second")
    ]
    rows = [
        {
            "candidate_id": record.candidate_id,
            "id": "duplicate",
            "name": record.name,
            "source": "workspace",
            "category": "feature",
            "state": "CONFLICT",
            "enabled": False,
            "frontend": {"grant": "private-grant"},
            "supports_hot_unload": True,
            "trust_pending_restart": True,
            "pending_renderer_kinds": ["ui"],
            "account_errors": [{"error": "private-account-error"}],
            "diagnostic": {
                "code": "renderer_ui_failed",
                "reason": "private-renderer-error",
            },
        }
        for record in records
    ]
    rows.append(
        {
            **rows[0],
            "candidate_id": str(tmp_path / "pending"),
            "id": "pending",
            "pending_operation": "install",
            "pending_version": "1.0",
        }
    )
    private = owner.add_private_refs(rows, records)
    public = owner.project(private, records, 1)
    first, second, pending = public["plugins"]
    assert first["candidate_ref"] != second["candidate_ref"]
    assert first["candidate_ref"] == private[0]["candidate_ref"]
    assert first["trust_ref"] == private[0]["trust_ref"]
    assert owner.resolve(second["candidate_ref"], records) is records[1]
    assert pending["candidate_ref"] is None and not pending["can_trust"]
    assert not first["can_uninstall"] and not second["can_update"]
    assert str(tmp_path) not in json.dumps(
        public
    ) and "private-grant" not in json.dumps(public)
    assert private[0]["frontend"]["grant"] == "private-grant"
    assert first["supports_hot_unload"] and first["trust_pending_restart"]
    assert first["activation_pending"] and first["renderer_failed"]
    assert first["account_error_count"] == 1
    assert "private-account-error" not in json.dumps(public)
    assert "private-renderer-error" not in json.dumps(public)
