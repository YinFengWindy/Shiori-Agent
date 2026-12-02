"""Normalize explicit host mood edits without discarding unillustrated moods."""

from typing import Any


def normalize_mood_patch(
    current: dict[str, Any],
    previous: dict[str, Any],
    patch: dict[str, Any] | None,
    removed_bindings: set[str],
) -> None:
    """Keep independent catalog entries; only changed bindings alter their entries."""
    patch = patch or {}
    if not removed_bindings and not {
        "mood_catalog",
        "default_mood",
        "mood_illustration_bindings",
    }.intersection(patch):
        return
    old_bindings = previous.get("mood_illustration_bindings") or {}
    bindings = current.get("mood_illustration_bindings") or {}
    explicit = "mood_catalog" in patch
    raw = patch["mood_catalog"] if explicit else previous.get("mood_catalog")
    if not isinstance(raw, list):
        raw = list(old_bindings) if isinstance(old_bindings, dict) else []
    catalog = list(
        dict.fromkeys(
            value.strip() for value in raw if isinstance(value, str) and value.strip()
        )
    )
    disappeared = set(old_bindings) - set(bindings)
    if not explicit:
        catalog = [mood for mood in catalog if mood not in disappeared]
    for mood in bindings:
        if mood not in old_bindings and mood not in catalog:
            catalog.append(mood)
    requested = str(current.get("default_mood") or "").strip()
    current["mood_catalog"] = catalog
    current["default_mood"] = (
        requested if requested in catalog else next(iter(catalog), "平静")
    )
