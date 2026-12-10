from __future__ import annotations

import httpx
import pytest

import plugins.qqbot.backend.gateway as gateway_module
from shiori_sdk.testing.channel_context import fake_channel_context
from shiori_sdk.testing.storage import FakeKV
from plugins.qqbot.backend.account_channel import QQBotAccountsChannel
from plugins.qqbot.backend.accounts import QQBotAccountStore
from plugins.qqbot.backend.channel import QQBotChannel


def _manager(setup_context):
    store = QQBotAccountStore(FakeKV())
    context = setup_context()
    manager = QQBotAccountsChannel(context, store, ())
    return manager, store, context.fake_accounts


@pytest.mark.asyncio
async def test_application_target_directories_are_isolated(
    tmp_path, monkeypatch, setup_context
):
    manager, store, accounts = _manager(setup_context)

    async def preflight(app_id, secret):
        assert secret == f"secret-{app_id}"

    monkeypatch.setattr(manager, "_preflight", preflight)
    with pytest.raises(ValueError, match="所属角色"):
        await manager.save_and_connect({"app_id": "100", "client_secret": "s"})
    for app_id, role_id in (("100", "mira"), ("200", "other")):
        assert await manager.save_and_connect(
            {"role_id": role_id, "app_id": app_id, "client_secret": f"secret-{app_id}"}
        ) == {"account_id": app_id}
        store.observe(app_id, "same-openid")
    # Each application is registered for, and stored with, the role saving it.
    assert await manager.credential({"account_id": "100", "role_id": "mira"}) == {
        "client_secret": "secret-100"
    }
    for owner in ({}, {"role_id": "mira"}):
        with pytest.raises(ValueError):
            await manager.credential({"account_id": "200", **owner})
    with pytest.raises(ValueError, match="不能为空"):
        await manager.save_and_connect(
            {"role_id": "mira", "app_id": "100", "client_secret": ""}
        )
    assert accounts.roles == {"100": "mira", "200": "other"}
    assert [row["role_id"] for row in store.list()] == ["mira", "other"]
    with pytest.raises(ValueError, match="另一个角色"):
        await manager.save_and_connect(
            {"role_id": "mira", "app_id": "200", "client_secret": "secret-200"}
        )

    assert (await manager.targets({"account_id": "100"}))["targets"] == [
        {"chat_id": "c2c:100:same-openid", "user_openid": "same-openid"}
    ]
    assert (await manager.targets({"account_id": "200"}))["targets"] == [
        {"chat_id": "c2c:200:same-openid", "user_openid": "same-openid"}
    ]
    with pytest.raises(ValueError, match="私聊"):
        await manager.targets({"account_id": "100", "kind": "groups"})


@pytest.mark.asyncio
async def test_failed_credential_preflight_preserves_running_account(
    tmp_path, monkeypatch, setup_context
):
    manager, store, _ = _manager(setup_context)

    async def valid(app_id, secret):
        pass

    monkeypatch.setattr(manager, "_preflight", valid)
    await manager.save_and_connect(
        {"role_id": "mira", "app_id": "100", "client_secret": "working"}
    )
    active = manager._channels["100"]

    async def rejected(app_id, secret):
        raise ValueError("invalid secret")

    monkeypatch.setattr(manager, "_preflight", rejected)
    with pytest.raises(ValueError, match="invalid secret"):
        await manager.save_and_connect(
            {"role_id": "mira", "app_id": "100", "client_secret": "broken"}
        )
    assert store.get("100")["client_secret"] == "working"
    assert manager._channels["100"] is active


@pytest.mark.asyncio
async def test_gateway_handover_failure_restores_old_credentials(
    tmp_path, monkeypatch, setup_context
):
    manager, store, _ = _manager(setup_context)

    async def valid(app_id, secret):
        pass

    async def start(self, ctx, *, public_hooks=True):
        if self._client_secret == "broken":
            self._report_status("login_required", "gateway rejected")
        else:
            self._report_status("online")

    async def stop(self):
        pass

    monkeypatch.setattr(manager, "_preflight", valid)
    monkeypatch.setattr(QQBotChannel, "start", start)
    monkeypatch.setattr(QQBotChannel, "stop", stop)
    await manager.save_and_connect(
        {"role_id": "mira", "app_id": "100", "client_secret": "working"}
    )
    manager._runtime = fake_channel_context(tmp_path / "uploads")

    with pytest.raises(RuntimeError, match="gateway rejected"):
        await manager.save_and_connect(
            {"role_id": "mira", "app_id": "100", "client_secret": "broken"}
        )

    assert store.get("100")["client_secret"] == "working"
    assert manager._channels["100"]._client_secret == "working"


@pytest.mark.asyncio
async def test_failed_new_gateway_does_not_create_an_account(
    tmp_path, monkeypatch, setup_context
):
    manager, store, _ = _manager(setup_context)

    async def valid(app_id, secret):
        pass

    async def start(self, ctx, *, public_hooks=True):
        self._report_status("login_required", "gateway rejected")

    async def stop(self):
        pass

    monkeypatch.setattr(manager, "_preflight", valid)
    monkeypatch.setattr(QQBotChannel, "start", start)
    monkeypatch.setattr(QQBotChannel, "stop", stop)
    manager._runtime = fake_channel_context(tmp_path / "uploads")

    with pytest.raises(RuntimeError, match="gateway rejected"):
        await manager.save_and_connect(
            {"role_id": "mira", "app_id": "100", "client_secret": "broken"}
        )

    assert store.list() == []
    assert manager._identity.account_id("100") == ""
    assert manager._channels == {}


@pytest.mark.asyncio
async def test_credential_preflight_opens_and_closes_its_own_http_client(
    tmp_path, monkeypatch, setup_context
):
    manager, _, _ = _manager(setup_context)
    real_client = httpx.AsyncClient
    clients: list[httpx.AsyncClient] = []

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/app/getAppAccessToken":
            return httpx.Response(200, json={"access_token": "tok", "expires_in": 60})
        assert request.url.path == "/gateway"
        return httpx.Response(200, json={"url": "wss://gateway"})

    def client_factory(**kwargs) -> httpx.AsyncClient:
        client = real_client(transport=httpx.MockTransport(handler), **kwargs)
        clients.append(client)
        return client

    monkeypatch.setattr(gateway_module.httpx, "AsyncClient", client_factory)

    await manager._preflight("100", "secret")

    assert len(clients) == 1
    assert clients[0].is_closed


@pytest.mark.asyncio
async def test_deleted_application_closes_gateway_and_forgets_credentials(
    tmp_path,
    setup_context,
):
    manager, store, accounts = _manager(setup_context)
    for app_id in ("100", "200"):
        store.save(
            {
                "app_id": app_id,
                "client_secret": f"secret-{app_id}",
                "role_id": "mira",
                "targets": ["o"],
            }
        )
        manager._identity.register(store.get(app_id))
    stopped: list[str] = []

    class _Gateway:
        async def stop(self):
            stopped.append("100")
            # Shutdown may still report while the host record exists.
            manager._identity.report("100", "offline", "", "")

    manager._channels["100"] = _Gateway()

    await manager.disconnect_account("100")

    assert stopped == ["100"]
    assert "100" not in manager._channels
    assert [row["app_id"] for row in store.list()] == ["100", "200"]
    await manager.purge_account("100")
    assert [row["app_id"] for row in store.list()] == ["200"]
    assert "secret-100" not in repr(store._kv.get("application_accounts"))
    assert manager._identity.account_id("100") == ""
    with pytest.raises(KeyError, match="QQ 机器人账号不存在"):
        manager._identity.app_for_account({"account_id": "100"})
    await manager.disconnect_account("100")
    await manager.purge_account("100")
    assert [row["app_id"] for row in store.list()] == ["200"]
    manager._identity.report("100", "online", "", "late")
    assert [account_id for account_id, _ in accounts.reports] == ["100"]
