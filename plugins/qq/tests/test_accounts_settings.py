from __future__ import annotations

from shiori_sdk.testing.processes import FakeProcesses
from shiori_sdk.testing.http import FakeHttp
from shiori_sdk.testing.accounts import FakeAccounts

import asyncio
from unittest.mock import AsyncMock

import pytest

from plugins.qq.backend.accounts_runtime import QQAccountsRuntime
from plugins.qq.backend.accounts_store import QQAccountsStore, QQConnectionConfig


@pytest.mark.asyncio
async def test_temporary_login_uses_private_endpoint_without_persisting_an_account(
    monkeypatch, tmp_path
):
    monkeypatch.setattr(
        "plugins.qq.backend.accounts_settings.managed_available", lambda: True
    )
    store = QQAccountsStore(tmp_path)
    runtime = QQAccountsRuntime(
        store,
        FakeAccounts("qq", id_factory=lambda value: f"qq-{value}"),
        processes=FakeProcesses(),
        http=FakeHttp(),
    )
    start = AsyncMock()
    monkeypatch.setattr(runtime._managed, "start", start)

    ref = (await runtime.begin_login({"role_id": "mira"}))["ref"]
    assert isinstance(ref, str)
    temporary = runtime._configs[ref]
    assert temporary.ws_uri.startswith("ws://127.0.0.1:")
    assert temporary.ws_token
    assert temporary.auto_connect is False
    assert not store.path.exists()
    assert temporary.ws_token not in str(runtime.settings())
    start.assert_not_awaited()

    reopened = QQAccountsRuntime(
        store,
        FakeAccounts("qq", id_factory=lambda value: f"qq-{value}"),
        processes=FakeProcesses(),
        http=FakeHttp(),
    )
    await reopened.load()
    assert ref not in reopened._configs
    assert not reopened._managed._files.account_dir(ref).exists()
    await runtime.cancel_login(ref, "mira")
    assert ref not in runtime._configs
    assert not store.path.exists()


class _Socket:
    closed = False

    async def close(self) -> None:
        self.closed = True


@pytest.mark.asyncio
async def test_deleted_managed_account_disconnects_and_purges_only_its_data(tmp_path):
    store = QQAccountsStore(tmp_path)
    store.save(
        {
            ref: QQConnectionConfig(
                ref,
                "ws://127.0.0.1:3001",
                f"token-{ref}",
                expected_uin=uin,
                auto_connect=False,
                verified=True,
                role_id="mira",
            )
            for ref, uin in (("aa", "101"), ("bb", "202"))
        }
    )
    accounts = FakeAccounts("qq", id_factory=lambda value: f"qq-{value}")
    runtime = QQAccountsRuntime(
        store, accounts, processes=FakeProcesses(), http=FakeHttp()
    )
    socket = _Socket()
    runtime._sockets["aa"] = socket
    reconnect = asyncio.create_task(asyncio.sleep(3600))
    runtime._tasks["aa"] = reconnect
    files = runtime._managed._files
    for ref in ("aa", "bb"):
        login = files.account_dir(ref) / "profile/AppData/Roaming/Tencent/QQNT"
        login.mkdir(parents=True)
        (login / "session.db").write_text("login", encoding="utf-8")

    await runtime.disconnect_account("aa")
    assert socket.closed and reconnect.cancelled()
    assert "token-aa" in store.path.read_text(encoding="utf-8")
    assert (files.account_dir("aa") / "profile").is_dir()

    await runtime.purge_account("aa")
    assert not files.account_dir("aa").exists()
    assert (files.account_dir("bb") / "profile").is_dir()
    assert list(store.load()) == ["bb"]
    assert "token-aa" not in store.path.read_text(encoding="utf-8")
    assert store.load()["bb"].expected_uin == "202"
    assert accounts.reports == []


@pytest.mark.asyncio
async def test_listed_qq_account_stays_readable_while_purge_runs_and_after_failure(
    monkeypatch, tmp_path
):
    store = QQAccountsStore(tmp_path)
    store.save(
        {
            "aa": QQConnectionConfig(
                "aa",
                "ws://127.0.0.1:3001",
                "secret",
                expected_uin="101",
                role_id="mira",
                verified=True,
            )
        }
    )
    accounts = FakeAccounts("qq")
    runtime = QQAccountsRuntime(
        store, accounts, processes=FakeProcesses(), http=FakeHttp()
    )
    await runtime.load()
    account_id = next(iter(accounts.records))
    entered, release = asyncio.Event(), asyncio.Event()

    async def locked_profile(ref):
        entered.set()
        await release.wait()
        raise PermissionError("profile in use")

    await runtime.disconnect_account("aa")
    with monkeypatch.context() as patch:
        patch.setattr(runtime._managed, "delete", locked_profile)
        purge = asyncio.create_task(runtime.purge_account("aa"))
        try:
            await entered.wait()
            assert runtime.settings(account_id)["account"]["connection"] == "offline"
        finally:
            release.set()
            with pytest.raises(PermissionError, match="profile in use"):
                await purge

    assert runtime.settings(account_id)["account"]["ref"] == "aa"
    assert "aa" in store.load()
    assert not accounts.records[account_id].runtime_active
    with pytest.raises(ValueError, match="重试删除"):
        await runtime.start_login("aa", "mira")
    # A replacement plugin generation must keep the same account retryable.
    accounts = FakeAccounts("qq")
    runtime = QQAccountsRuntime(
        store, accounts, processes=FakeProcesses(), http=FakeHttp()
    )
    await runtime.load()
    assert runtime.settings(account_id)["account"]["connection"] == "offline"
    assert not accounts.records[account_id].runtime_active
    with pytest.raises(ValueError, match="重试删除"):
        await runtime.start_login("aa", "mira")
    await runtime.disconnect_account("aa")
    await runtime.purge_account("aa")
    assert not store.load()
    with pytest.raises(KeyError, match="QQ 账号不存在"):
        runtime.settings(account_id)
