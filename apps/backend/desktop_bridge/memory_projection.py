"""Bounded public display projection of existing private memory read results."""

from __future__ import annotations

import json
import math
from dataclasses import dataclass
from typing import Any

from client_api.contracts.memory import (
    MEMORY_RESPONSE_MODELS,
    ClientMemoryItem,
)

_PRIVATE_KEYS = frozenset(
    {
        "embedding",
        "embedding_dim",
        "content_hash",
        "has_embedding",
        "password",
        "secret",
        "token",
        "access_token",
        "refresh_token",
        "api_key",
        "credentials",
        "credential",
        "authorization",
        "cookie",
        "cookies",
        "stack",
        "stack_trace",
        "traceback",
        "config",
    }
)
_CORE_KEYS = frozenset(ClientMemoryItem.model_fields) - {"metadata", "extra_json"}
_DOCUMENTS = frozenset(
    {"MEMORY.md", "SELF.md", "HISTORY.md", "PENDING.md", "RECENT_CONTEXT.md"}
)


def _private(key: str) -> bool:
    normalized = key.casefold().replace("-", "_")
    return normalized in _PRIVATE_KEYS or normalized.endswith(
        ("_password", "_secret", "_token", "_api_key", "_credentials")
    )


@dataclass
class _DisplayBudget:
    nodes: int = 4096
    bytes: int = 65_536

    def text(self, value: str) -> None:
        if len(value) > self.bytes:
            raise ValueError("记忆附加信息过大")
        self.bytes -= len(value.encode("utf-8")) + 2
        if self.bytes < 0:
            raise ValueError("记忆附加信息过大")


def _display(value: object, budget: _DisplayBudget, *, depth: int = 0) -> object:
    budget.nodes -= 1
    budget.bytes -= 2
    if budget.nodes < 0 or budget.bytes < 0:
        raise ValueError("记忆附加信息过大")
    if depth > 6:
        raise ValueError("记忆附加信息层级过深")
    if isinstance(value, str):
        budget.text(value)
        return value
    if value is None or isinstance(value, (bool, int)):
        return value
    if isinstance(value, float) and math.isfinite(value):
        return value
    if isinstance(value, dict):
        if len(value) > 256 or any(not isinstance(key, str) for key in value):
            raise ValueError("记忆附加信息格式无效")
        safe = {}
        for key, item in value.items():
            if _private(key):
                continue
            budget.text(key)
            safe[key] = _display(item, budget, depth=depth + 1)
        return safe
    if isinstance(value, list) and len(value) <= 256:
        return [_display(item, budget, depth=depth + 1) for item in value]
    raise ValueError("记忆附加信息必须是有限的 JSON 数据")


def _metadata(value: object, budget: _DisplayBudget) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise ValueError("记忆附加信息必须是对象")
    safe = _display(value, budget)
    assert isinstance(safe, dict)
    if len(json.dumps(safe, ensure_ascii=False).encode("utf-8")) > 65_536:
        raise ValueError("记忆附加信息过大")
    return safe


def _item(value: object, role_id: str) -> dict[str, Any]:
    if not isinstance(value, dict) or value.get("role_id", role_id) != role_id:
        raise ValueError("记忆条目不属于当前角色")
    # Nullable legacy optional columns are absent on the public wire. Only
    # happened_at has an explicitly nullable public display contract.
    core = {
        key: item
        for key, item in value.items()
        if key in _CORE_KEYS and (item is not None or key == "happened_at")
    }
    budget = _DisplayBudget()
    extras = _metadata(value.get("extra_json", {}), budget)
    metadata = _metadata(
        {
            key: item
            for key, item in value.items()
            if key not in _CORE_KEYS | {"extra_json"}
        },
        budget,
    )
    return ClientMemoryItem.model_validate(
        {**core, "extra_json": extras, "metadata": metadata}
    ).model_dump(exclude_unset=True)


def project_memory_read(
    method: str,
    result: dict[str, Any] | None,
    request: dict[str, Any],
    revision: str,
) -> dict[str, Any]:
    """Validate role/item ownership and expose only the fixed read's display data."""
    role_id = request["role_id"]
    if not isinstance(result, dict) or result.get("role_id") != role_id:
        raise ValueError("记忆结果不属于当前角色")
    projected: dict[str, Any] = {"role_id": role_id, "provider_revision": revision}
    if method == "roles.memory.documents":
        documents = result.get("documents")
        if not isinstance(documents, list) or len(documents) != 5:
            raise ValueError("记忆文档结果不完整")
        if (
            any(not isinstance(row, dict) for row in documents)
            or {row.get("name") for row in documents} != _DOCUMENTS
        ):
            raise ValueError("记忆文档名称无效")
        projected["documents"] = [
            {
                "name": row["name"],
                "status": row.get("status"),
                "content": row.get("content"),
                "error": "记忆文档读取失败" if row.get("status") == "error" else "",
            }
            for row in documents
        ]
    elif method == "roles.memory.semantic.list":
        rows = result.get("items")
        if not isinstance(rows, list) or len(rows) > request.get("page_size", 20):
            raise ValueError("记忆列表大小无效")
        filters = result.get("filters", {})
        if not isinstance(filters, dict):
            raise ValueError("记忆筛选项无效")
        declared = {
            key: value
            for key, value in filters.items()
            if key in {"memory_type", "memory_domain", "status"}
        }
        for key in ("memory_type", "memory_domain", "status"):
            if request.get(key) and key not in declared:
                raise ValueError("记忆服务未声明该筛选项")
        projected.update(
            status=result.get("status"),
            items=[_item(row, role_id) for row in rows],
            total=result.get("total"),
            page=result.get("page", request.get("page", 1)),
            page_size=result.get("page_size", request.get("page_size", 20)),
            filters=declared,
        )
    elif method == "roles.memory.semantic.detail":
        item = result.get("item")
        if item is not None and (
            not isinstance(item, dict) or item.get("id") != request["item_id"]
        ):
            raise ValueError("记忆条目与请求不匹配")
        projected.update(
            status=result.get("status"),
            item=_item(item, role_id) if item is not None else None,
        )
    else:
        raise ValueError("不支持的记忆读取方法")
    return (
        MEMORY_RESPONSE_MODELS[method]
        .model_validate(projected)
        .model_dump(exclude_unset=True)
    )
