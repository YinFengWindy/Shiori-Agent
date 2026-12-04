"""Consumed pairing must vanish even when binding persistence fails afterward."""

import pytest
from core.identity import UserIdentityStore, IdentityChat
from shiori_sdk.accounts.models import AccountRecord


def test_replacement_and_consumption_notify_without_broadcasting_code(
    tmp_path, monkeypatch
):
    store = UserIdentityStore(tmp_path)
    events = []
    store.add_pairing_listener(events.append)
    first, second = store.create_pairing_code(), store.create_pairing_code()
    assert first.pairing_id != second.pairing_id
    record = AccountRecord("channel:one", "channel", "channel", "one", "saved", "mira")
    kwargs = dict(
        record=record,
        user_id="user",
        scope="platform",
        chat=IdentityChat(record.id, "channel", "private"),
    )
    assert store.pair(first.code, **kwargs) is None

    def fail(_):
        raise OSError("disk unavailable")

    monkeypatch.setattr(store, "_write", fail)
    with pytest.raises(OSError):
        store.pair(second.code, **kwargs)
    assert (
        events[-1]["status"] == "consumed"
        and events[-1]["pairing_id"] == second.pairing_id
    )
    assert all("code" not in event for event in events)
    assert store.pair(second.code, **kwargs) is None
    assert store.list() == []
