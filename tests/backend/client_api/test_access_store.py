"""The Windows notification namespace must survive a restart even before pairing."""

from client_api.access_store import RemoteAccessStore


def test_fresh_disabled_registry_persists_the_instance_without_enabling_remote_access(
    tmp_path,
):
    first = RemoteAccessStore(tmp_path).load()
    second = RemoteAccessStore(tmp_path).load()
    assert first["instance_id"] == second["instance_id"]
    assert not second["enabled"] and not second["devices"]
