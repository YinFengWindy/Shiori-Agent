"""Public memory projection preserves display metadata while excluding secrets."""

import pytest

from desktop_bridge.memory_projection import project_memory_read


def test_metadata_survives_without_nested_credentials_vectors_or_resource_grants():
    item = {
        "id": "item",
        "role_id": "role",
        "summary": "remembered",
        "memory_type": "fact",
        "source_ref": None,
        "reinforcement": 0.7,
        "scope_channel": "qq",
        "recall_count": 2,
        "embedding": [0.1],
        "api_key": "private",
        "extra_json": {
            "resource": "private/path",
            "visible": {"turn_seq": 3, "access_token": "secret", "embedding_dim": 512},
        },
    }
    result = project_memory_read(
        "roles.memory.semantic.detail",
        {
            "role_id": "role",
            "status": "ready",
            "item": item,
        },
        {"role_id": "role", "item_id": "item"},
        "revision",
    )
    assert result["provider_revision"] == "revision"
    assert result["item"]["metadata"] == {
        "role_id": "role",
        "reinforcement": 0.7,
        "scope_channel": "qq",
        "recall_count": 2,
    }
    assert result["item"]["extra_json"] == {
        "resource": "private/path",
        "visible": {"turn_seq": 3},
    }
    assert "memory_domain" not in result["item"]
    assert "source_ref" not in result["item"]


def test_rejects_cross_role_and_wrong_item_results():
    with pytest.raises(ValueError, match="当前角色"):
        project_memory_read(
            "roles.memory.semantic.detail",
            {
                "role_id": "other",
                "status": "ready",
                "item": None,
            },
            {"role_id": "role", "item_id": "item"},
            "revision",
        )
    with pytest.raises(ValueError, match="请求不匹配"):
        project_memory_read(
            "roles.memory.semantic.detail",
            {
                "role_id": "role",
                "status": "ready",
                "item": {"id": "other", "summary": "wrong"},
            },
            {"role_id": "role", "item_id": "item"},
            "revision",
        )


def test_documents_keep_all_five_states_but_not_private_filesystem_errors():
    names = ["SELF.md", "MEMORY.md", "HISTORY.md", "RECENT_CONTEXT.md", "PENDING.md"]
    result = project_memory_read(
        "roles.memory.documents",
        {
            "role_id": "role",
            "documents": [
                {
                    "name": name,
                    "status": "error",
                    "content": "",
                    "error": "C:/private/path: stack",
                }
                for name in names
            ],
        },
        {"role_id": "role"},
        "revision",
    )
    assert [row["name"] for row in result["documents"]] == names
    assert all(row["error"] == "记忆文档读取失败" for row in result["documents"])


def test_unsafe_or_unbounded_metadata_and_undeclared_filters_fail_explicitly():
    for metadata in (
        {"bad": float("nan")},
        {"big": "a" * 65_537},
        {"many": [[0] * 256 for _ in range(17)]},
    ):
        with pytest.raises(ValueError):
            project_memory_read(
                "roles.memory.semantic.detail",
                {
                    "role_id": "role",
                    "status": "ready",
                    "item": {"id": "item", "summary": "ok", **metadata},
                },
                {"role_id": "role", "item_id": "item"},
                "revision",
            )
    with pytest.raises(ValueError, match="未声明"):
        project_memory_read(
            "roles.memory.semantic.list",
            {
                "role_id": "role",
                "status": "ready",
                "items": [],
                "total": 0,
                "filters": {},
            },
            {"role_id": "role", "status": "active"},
            "revision",
        )
