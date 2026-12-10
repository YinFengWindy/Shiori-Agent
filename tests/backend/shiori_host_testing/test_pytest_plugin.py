"""Fixtures registered by the host testing pytest plugin."""

from __future__ import annotations

from pathlib import Path

import httpx
import pytest

from core.roles.store import RoleStore
from desktop_bridge.runtime.service import ReloadableDesktopService
from shiori_host_testing.bridge import plugin_bridge_request


@pytest.mark.asyncio
async def test_plugin_account_report_and_bridge_listing_share_role_store(
    plugin_runtime, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
):
    package = tmp_path / "account_demo"
    (package / "backend").mkdir(parents=True)
    (package / "manifest.yaml").write_text(
        "api: 4\nsdk: '>=4.0.0 <4.3.0'\nid: account_demo\ninject: [accounts]\n",
        encoding="utf-8",
    )
    (package / "backend/plugin.py").write_text(
        "from shiori_sdk.core.services import ACCOUNTS\n"
        "async def setup(ctx):\n"
        "    accounts = ctx.require(ACCOUNTS)\n"
        "    account = accounts.register(platform='demo', "
        "platform_account_id='101', config_ref='private', role_id='owner', "
        "display_name='Old', avatar_url='data:image/png;base64,iVBORw0KGgo=')\n"
        "    account = accounts.register(platform='demo', "
        "platform_account_id='101', config_ref='private', role_id='owner', "
        "display_name='', avatar_url='')\n"
        "    accounts.report(account.record.id, connection='online', "
        "capabilities=frozenset({'contacts'}))\n",
        encoding="utf-8",
    )
    RoleStore(tmp_path).create_role(role_id="owner", name="Owner", system_prompt="o")
    monkeypatch.setattr(
        "shiori_host_testing.pytest_plugin.plugin_directory",
        lambda _plugin_id: package,
    )

    async with plugin_runtime(("account_demo",)) as (bridge, _config_path):
        assert isinstance(bridge, ReloadableDesktopService)
        core = bridge.app.core
        assert core is not None
        runtime_store = core.role_runtime_registry.repository.store
        assert bridge.roles is runtime_store

        listed = await plugin_bridge_request(
            bridge, "accounts.list", {"role_id": "owner"}
        )
        assert listed.error is None, listed.error
        assert len(listed.payload["accounts"]) == 1
        account = listed.payload["accounts"][0]
        assert account["runtime_active"] is True
        assert account["connection"] == "online"
        assert account["capabilities"] == ["contacts"]
        assert account["display_name"] == ""
        assert account["avatar_url"] == ""

        role_id = "owner"
        assert account["role_id"] == role_id
        assert runtime_store.accounts.get(account["id"]).record.role_id == role_id
        assert runtime_store.accounts.validate_access(
            runtime_store.accounts.authorize(account["id"], role_id)
        )


def test_session_fixture_shares_ssl_context_between_httpx_clients():
    first = httpx.AsyncClient(trust_env=False)
    second = httpx.AsyncClient(trust_env=False)
    first_transport = first._transport
    second_transport = second._transport
    assert isinstance(first_transport, httpx.AsyncHTTPTransport)
    assert isinstance(second_transport, httpx.AsyncHTTPTransport)
    assert first_transport._pool._ssl_context is second_transport._pool._ssl_context
