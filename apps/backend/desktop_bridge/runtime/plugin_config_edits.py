"""Apply bounded public field intent using the same schema policy as safe reads."""

from copy import deepcopy
from typing import Any

from client_api.contracts.plugin_config import (
    ConfigClear,
    ConfigKeep,
    ConfigProtectedChange,
    ConfigReplace,
    ConfigSet,
    ConfigUnset,
)
from .apply import RuntimeApplyRejected
from .plugin_config_schema import SchemaPolicy

ABSENT = object()


def _reject(message: str) -> None:
    raise RuntimeApplyRejected("plugin_config_invalid", message)


def value_at(value: Any, path: tuple) -> Any:
    """Read a bounded path without resolving a stored reference."""
    for key in path:
        if isinstance(value, dict) and isinstance(key, str):
            value = value.get(key, ABSENT)
        elif isinstance(value, list) and type(key) is int and 0 <= key < len(value):
            value = value[key]
        else:
            return ABSENT
    return value


def _put(value: Any, path: tuple, replacement: Any) -> Any:
    if not path:
        return replacement
    key, *tail = path
    if isinstance(value, dict) and isinstance(key, str):
        copied = dict(value)
        changed = _put(value.get(key, {}), tuple(tail), replacement)
        if changed is ABSENT:
            copied.pop(key, None)
        else:
            copied[key] = changed
        return copied
    if isinstance(value, list) and type(key) is int and 0 <= key < len(value):
        copied = list(value)
        changed = _put(copied[key], tuple(tail), replacement)
        # Index deletion/reindexing is never implied by a protected decision.
        copied[key] = None if changed is ABSENT else changed
        return copied
    _reject("配置字段路径已变化，请重新读取")


def _clear(value: Any, kind: str) -> Any:
    if isinstance(value, str) or kind == "string":
        return ""
    if isinstance(value, list) or kind == "array":
        return []
    if isinstance(value, dict) or kind == "object":
        return {}
    # Actual model validation and the TOML round-trip decide representability.
    return None


def _protected_paths(policy: SchemaPolicy, root: Any, path: tuple) -> set[tuple]:
    found: set[tuple] = set()
    visited = 0

    def walk(current: tuple) -> None:
        nonlocal visited
        visited += 1
        if visited > policy.limits.value_nodes or len(current) > policy.limits.depth:
            _reject("配置字段超过处理限制")
        field = policy.field_at(current, root)
        if field.protected:
            found.add(field.path)
            return
        value = value_at(root, current)
        if isinstance(value, dict):
            keys = dict.fromkeys((*policy.object_keys_at(current, root), *value))
            for key in keys:
                walk((*current, key))
        elif isinstance(value, list):
            for index in range(len(value)):
                walk((*current, index))

    walk(path)
    return found


def _visible(policy: SchemaPolicy, root: Any, path: tuple) -> Any:
    field = policy.field_at(path, root)
    if field.protected:
        return None
    value = value_at(root, path)
    if isinstance(value, dict):
        keys = dict.fromkeys((*policy.object_keys_at(path, root), *value))
        return {key: _visible(policy, root, (*path, key)) for key in keys}
    if isinstance(value, list):
        return [_visible(policy, root, (*path, index)) for index in range(len(value))]
    return value


def apply_config_changes(
    policy: SchemaPolicy,
    stored: dict,
    defaults: dict,
    changes: list,
    *,
    revision_for,
) -> dict:
    """Merge changed object paths, retaining untouched raw siblings and references.

    Whole arrays require the original field revision. Retaining a protected old
    array position additionally requires its visible enclosing item to remain
    unchanged; ambiguous reorders must explicitly replace or clear that secret.
    """
    if policy.reason:
        _reject("插件配置结构暂不支持编辑")
    effective = {**defaults, **stored}
    result = dict(stored)
    paths = [tuple(change.path) for change in changes]
    for index, path in enumerate(paths):
        if path[0] == "enabled":
            _reject("插件启停请使用启停操作")
        if any(
            path[: len(other)] == other or other[: len(path)] == path
            for other in paths[:index]
        ):
            _reject("同一次保存不能重叠修改父子字段")
    for change, path in zip(changes, paths, strict=True):
        field = policy.field_at(path, effective)
        if field.path != path:
            _reject("请直接修改受保护的上级字段")
        if any(
            isinstance(value_at(effective, path[:depth]), list)
            for depth in range(1, len(path))
        ):
            _reject("数组必须作为完整字段修改")
        old = value_at(effective, path)
        is_array = isinstance(old, list) or field.kind == "array"
        if isinstance(change, ConfigProtectedChange):
            if not field.protected:
                _reject("普通配置字段不能使用受保护编辑")
            if isinstance(change.edit, ConfigKeep):
                continue
            if is_array:
                _check_revision(change, path, old, revision_for)
            replacement = (
                deepcopy(change.edit.value)
                if isinstance(change.edit, ConfigReplace)
                else _clear(old, field.kind)
            )
        else:
            if field.protected:
                _reject("受保护配置必须明确保留、替换或清空")
            if (
                isinstance(change, ConfigSet)
                and field.kind == "object"
                and not (old is ABSENT and change.value == {})
            ):
                _reject("对象配置请修改具体字段")
            if is_array:
                _check_revision(change, path, old, revision_for)
            elif change.expected_field_revision is not None:
                _reject("配置字段类型已变化，请重新读取")
            replacement = (
                deepcopy(change.value) if isinstance(change, ConfigSet) else ABSENT
            )
            old_protected = _protected_paths(policy, effective, path)
            proposed = _put(effective, path, replacement)
            new_protected = (
                _protected_paths(policy, proposed, path)
                if replacement is not ABSENT
                else set()
            )
            decisions = {}
            for decision in change.protected_decisions:
                relative = tuple(decision.relative_path)
                if (
                    any(type(key) is int and key < 0 for key in relative)
                    or relative in decisions
                ):
                    _reject("受保护字段决定无效或重复")
                decisions[relative] = decision.edit
            required = old_protected | new_protected
            if {(*path, *relative) for relative in decisions} != required:
                _reject("请逐一明确受保护字段的保留、替换或清空")
            for protected_path in required:
                relative = protected_path[len(path) :]
                edit = decisions[relative]
                previous = value_at(effective, protected_path)
                if isinstance(change, ConfigUnset):
                    if not isinstance(edit, ConfigClear):
                        _reject("移除受保护字段的上级对象需要明确清空")
                    continue
                offered = value_at(proposed, protected_path)
                if offered is not ABSENT and offered is not None:
                    _reject("受保护值必须通过明确的替换操作提交")
                if offered is ABSENT and protected_path not in new_protected:
                    if not isinstance(edit, ConfigClear):
                        _reject("已移除的受保护位置只能明确清空")
                    # The atomic replacement already removed this old position.
                    # Do not recreate it or address a now-out-of-range array index.
                    continue
                if isinstance(edit, ConfigKeep):
                    if protected_path not in old_protected:
                        _reject("新增受保护字段需要明确替换或清空")
                    for depth in range(len(path), len(protected_path)):
                        if type(protected_path[depth]) is int:
                            item_path = protected_path[: depth + 1]
                            if _visible(policy, effective, item_path) != _visible(
                                policy, proposed, item_path
                            ):
                                _reject("数组内容或顺序已变化，请替换或清空受保护值")
                    replacement = _put(replacement, relative, previous)
                elif isinstance(edit, ConfigReplace):
                    replacement = _put(replacement, relative, deepcopy(edit.value))
                else:
                    kind = policy.field_at(protected_path, effective).kind
                    replacement = _put(replacement, relative, _clear(previous, kind))
        # Fill only the addressed missing default ancestor, never copy or scan
        # unrelated large sibling values into a public request-validation path.
        root = {**defaults, **result}
        changed = _put(root, path, replacement)
        result[path[0]] = changed.get(path[0], ABSENT)
        if result[path[0]] is ABSENT:
            result.pop(path[0], None)
    return result


def _check_revision(change, path, old, revision_for) -> None:
    if change.expected_field_revision != revision_for(
        path, None if old is ABSENT else old
    ):
        raise RuntimeApplyRejected(
            "plugin_config_field_conflict", "数组内容已变化，请重新读取后修改"
        )


def assert_explicit_clears(normalized: dict, changes: list) -> None:
    """A model must not silently restore a secret default after an explicit clear."""
    for change in changes:
        paths = []
        if isinstance(change, ConfigProtectedChange) and isinstance(
            change.edit, ConfigClear
        ):
            paths.append(tuple(change.path))
        elif isinstance(change, (ConfigSet, ConfigUnset)):
            paths.extend(
                (*change.path, *item.relative_path)
                for item in change.protected_decisions
                if isinstance(item.edit, ConfigClear)
            )
        for path in paths:
            value = value_at(normalized, path)
            if value is not ABSENT and value not in (None, "", [], {}):
                _reject("该配置模型不能清空此字段")
