"""Private SDK patches merge concurrent writes and replay their original result."""

import asyncio
from copy import deepcopy
import tomllib

from shiori_host_testing.bridge import plugin_bridge_request


async def test_sdk_concurrent_patches_merge_and_original_full_memo_survives_schema_removal(
    plugin_runtime, tmp_path, monkeypatch
):
    package = tmp_path / "configuration_probe"
    (package / "backend").mkdir(parents=True)
    (package / "manifest.yaml").write_text(
        "api: 4\nsdk: '>=4.2.0 <4.3.0'\nid: configuration_probe\n"
        "inject: [config]\nconfig_model: Config\n",
        encoding="utf-8",
    )
    (package / "backend/plugin.py").write_text(
        "from pydantic import BaseModel\n"
        "class Config(BaseModel):\n    label: str = 'initial'\n    count: int = 0\n"
        "async def setup(ctx): pass\n",
        encoding="utf-8",
    )
    monkeypatch.setattr(
        "shiori_host_testing.pytest_plugin.plugin_directory", lambda _: package
    )
    async with plugin_runtime(("configuration_probe",)) as (bridge, path):

        def table():
            return tomllib.loads(path.read_text(encoding="utf-8"))["plugins"][
                "configuration_probe"
            ]

        first_payload = {
            "plugin_id": "configuration_probe",
            "patch": {"label": "first"},
            "operation_id": "sdk-first",
        }
        first, second = await asyncio.gather(
            plugin_bridge_request(bridge, "plugin.config.patchLocal", first_payload),
            plugin_bridge_request(
                bridge,
                "plugin.config.patchLocal",
                {
                    "plugin_id": "configuration_probe",
                    "patch": {"count": 2},
                    "operation_id": "sdk-second",
                },
            ),
        )
        assert first.error is second.error is None
        assert table()["label"] == "first" and table()["count"] == 2
        original = deepcopy(first.payload)
        later = await plugin_bridge_request(
            bridge,
            "plugin.config.patchLocal",
            {
                "plugin_id": "configuration_probe",
                "patch": {"label": "later"},
                "operation_id": "sdk-later",
            },
        )
        assert later.error is None
        bridge.app.core.plugin_manager.config_schemas.unregister("configuration_probe")
        recovered = await plugin_bridge_request(
            bridge, "plugin.config.patchLocal", first_payload
        )
        assert recovered.error is None and recovered.payload == original
        assert table()["label"] == "later"
