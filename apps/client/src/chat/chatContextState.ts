import { errorFeedback } from "@yinfengwindy/shiori-sdk/host-internal";

import type { ClientResponseMap } from "../api/responses.generated";

/** Formal public context contract; no private model/provider identity. */
export type ChatContextStatus = ClientResponseMap["chat.context.status"];
export type ContextCompactionResult = NonNullable<ChatContextStatus["result"]>;
export type ContextBudget = NonNullable<ChatContextStatus["budget"]>;

/** Display only server usage; unknown capacity or usage never becomes zero. */
export function contextUsageLabel(status: ChatContextStatus | null) {
  const tokens = status?.tokens;
  const capacity = status?.model_context_window;
  if (tokens == null || capacity == null || capacity <= 0 || !Number.isFinite(tokens) || !Number.isFinite(capacity)) {
    return { label: "上下文用量未知", ratio: null };
  }
  const ratio = tokens / capacity;
  const source = status?.source === "actual" ? "实际" : status?.source === "anchor_delta" ? "锚点估算" : "本地估算";
  return { label: `上下文 ${tokens.toLocaleString()} / ${capacity.toLocaleString()}，${Math.round(ratio * 100)}%（${source}）`, ratio };
}

/**
 * Apply a status read; a busy host reports no usage, so the ring keeps only the
 * last known usage numbers of the same session and takes everything else from the read.
 */
export function mergeContextStatus(previous: ChatContextStatus | null, next: ChatContextStatus) {
  if (!next.busy || next.tokens != null || previous?.tokens == null || previous.session_key !== next.session_key || previous.context_key !== next.context_key || previous.model_identity !== next.model_identity) return next;
  const { tokens, source, model_context_window, input_limit_tokens } = previous;
  return { ...next, tokens, source, model_context_window, input_limit_tokens };
}

/** Preserve the controller's distinction between memory and window commits. */
export function contextResultLabel(status: ChatContextStatus) {
  return contextResultFeedback(status).message;
}

/** Status reads describe observations, never receipts for a disconnected request. */
export function contextObservationLabel(status: ChatContextStatus): string {
  const activity = status.busy ? "当前上下文正在处理" : "当前上下文已空闲";
  const last = status.last_compaction;
  if (!last) return `本次压缩结果仍未确认；${activity}；暂无可关联的压缩记录`;
  const observed = last.committed ? "上下文已压缩"
    : last.memory_committed ? "记忆已整理、上下文压缩未完成"
      : last.phase === "failed" || last.failure_stage ? "压缩未完成" : "尚未提交压缩结果";
  return `本次压缩结果仍未确认；${activity}；最近观测到的压缩记录：${observed}（无法确认是否属于本次请求）`;
}

/** Use the existing feedback boundary for technical diagnostics and secret redaction. */
export function contextResultFeedback(status: ChatContextStatus) {
  const result = status.result;
  if (!result) return errorFeedback(status.reason, "当前无法压缩上下文");
  if (result.committed) {
    const reduction = result.reduction ? `；${result.reduction}` : "";
    return { message: `上下文已压缩：${result.before_tokens?.toLocaleString() ?? "未知"} → ${result.after_tokens?.toLocaleString() ?? "未知"} token（估算）${reduction}`, detail: "" };
  }
  const failure = errorFeedback({ message: result.error, details: { detail: result.detail } }, "压缩未完成，请稍后重试");
  return { ...failure, message: `${result.memory_committed ? "记忆已整理、压缩失败" : "压缩失败"}：${failure.message}` };
}
