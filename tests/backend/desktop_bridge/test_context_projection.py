"""Public context state cannot disclose private cache identity or ownership."""

import json
from dataclasses import asdict
from agent.looping.core.context_window import context_unavailable
from agent.prompting.input_budget import BudgetPolicy, build_input_budget
from agent.prompting.usage_anchor import InputEstimate
from core.compaction import CompactionResult
from core.compaction_feedback import compaction_feedback
from desktop_bridge.context_projection import public_context_state


def test_partial_memory_success_and_budget_survive_without_private_provider_fields():
    budget = asdict(
        build_input_budget(
            model_context_window=128000,
            output_tokens=8192,
            policy=BudgetPolicy(),
            estimate=InputEstimate(60000, "estimate"),
        )
    )
    result = CompactionResult(
        committed=False,
        memory_committed=True,
        phase="failed",
        failure_stage="window",
        ownership="private-binding-thread",
        error="private provider payload",
        before_tokens=60000,
        budget=budget,
        memory_version=4,
        window_version=2,
    )
    state = context_unavailable("role:mira", "")
    state.update(
        context_key="user",
        model="selected",
        model_identity="credential-derived-hash",
        model_selection={
            "registration_id": "registration",
            "model": "selected",
            "effort": "high",
            "role_id": "mira",
            "purpose": "chat",
        },
        budget=budget,
        result=compaction_feedback(result, RuntimeError("window changed")),
        last_request={**result.dump(), "request_usage": {"raw": "private usage"}},
    )
    projected = public_context_state(state)
    assert projected["result"]["memory_committed"] is True
    assert projected["result"]["committed"] is False
    assert projected["result"]["memory_version"] == 4
    assert projected["result"]["window_version"] == 2
    assert projected["budget"] == budget
    assert projected["tokens"] is None
    assert all(
        secret not in json.dumps(projected)
        for secret in (
            "credential-derived-hash",
            "private-binding-thread",
            "private provider payload",
            "private usage",
        )
    )
    state["model_identity"] = "another-credential-hash"
    assert public_context_state(state)["model_identity"] == projected["model_identity"]
    state["model_selection"]["effort"] = "low"
    assert public_context_state(state)["model_identity"] != projected["model_identity"]
