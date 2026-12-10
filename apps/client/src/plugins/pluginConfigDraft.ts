import type { ConfigProtectedChange, ConfigProtectedDecision, ConfigSet, ConfigUnset } from "../api/requests.generated";
import type { ClientAtomicConfigField, ClientPluginConfigSnapshot, ClientProtectedField } from "../api/responses.generated";
import { isRecord } from "../shared/isRecord";

type DisplayPath = ClientProtectedField["path"];
type ProtectedEdit = ConfigProtectedChange["edit"];
/** Original array revision and safe skeleton; a background read cannot silently rebase it. */
export type ConfigArrayBaseline = { field: ClientAtomicConfigField; value: unknown; protectedFields: ClientProtectedField[] };
/** Raw numeric/JSON text lives beside its parsed value in the root editor. */
export type ConfigOrdinaryDraft = { path: string[]; mode: "set" | "unset"; value: unknown;
  baseline: unknown; text: string | null; format: "number" | "json" | null; invalid: string; version: number; arrays: ConfigArrayBaseline[];
  submitted?: { operationId: string; value: unknown } };
/** Only explicit replacement input is retained; the saved protected value is never present. */
export type ConfigProtectedDraft = { path: DisplayPath; edit: ProtectedEdit; text: string;
  format: "text" | "json"; invalid: string; version: number; atomic: ConfigArrayBaseline | null };
export type PluginConfigDraft = { ordinary: Record<string, ConfigOrdinaryDraft>; protected: Record<string, ConfigProtectedDraft> };

/** Collision-free object/array path identity, including dots or brackets in real keys. */
export const configPathKey = (path: readonly (string | number)[]) => JSON.stringify(path);
/** True only for an exact subtree, never a textual prefix. */
export const configPathContains = (parent: readonly (string | number)[], child: readonly (string | number)[]) => parent.length <= child.length && parent.every((part, index) => part === child[index]);
const equal = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

/** Read safe projected JSON without interpreting an object key as an array index. */
export function configValueAt(value: unknown, path: readonly (string | number)[]): unknown {
  let current = value;
  for (const part of path) {
    if (typeof part === "number" && Array.isArray(current)) current = current[part];
    else if (typeof part === "string" && isRecord(current) && Object.hasOwn(current, part)) current = current[part];
    else return undefined;
  }
  return current;
}

/** Capture the actual atomic revision and protected positions when editing begins. */
export function configArrayBaseline(snapshot: ClientPluginConfigSnapshot, field: ClientAtomicConfigField): ConfigArrayBaseline {
  return { field, value: configValueAt(snapshot.values, field.path),
    protectedFields: snapshot.protected_fields.filter(item => configPathContains(field.path, item.path)) };
}

/** Continue editing an ordinary array after our own acknowledged write, preserving CAS for external or hidden changes. */
export function reconcileSavedArrays(input: ConfigOrdinaryDraft, snapshot: ClientPluginConfigSnapshot): ConfigOrdinaryDraft {
  const arrays = new Map(input.arrays.map(item => [configPathKey(item.field.path), item]));
  for (const field of snapshot.atomic_fields) {
    if (!configPathContains(input.path, field.path) || field.contains_protected) continue;
    const key = configPathKey(field.path);
    const submitted = configValueAt(input.baseline, field.path.slice(input.path.length));
    if (!arrays.get(key)?.field.contains_protected && equal(submitted, configValueAt(snapshot.values, field.path))) {
      arrays.set(key, configArrayBaseline(snapshot, field));
    }
  }
  return { ...input, arrays: [...arrays.values()] };
}

/** Interpret typed input with fixed errors; engine error text may contain secret input. */
export function parseConfigInput(text: string, format: "number" | "json") {
  if (format === "json") {
    try { const value: unknown = JSON.parse(text); return { value, invalid: "" }; }
    catch { return { value: undefined, invalid: "JSON 格式无效" }; }
  }
  if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text.trim()) || !Number.isFinite(Number(text))) return { value: undefined, invalid: "请输入完整的数字" };
  return { value: Number(text), invalid: "" };
}

/** Fresh field maps contain no replacement inputs or invented persisted values. */
export function emptyPluginConfigDraft(): PluginConfigDraft { return { ordinary: {}, protected: {} }; }

/** Build changed leaf paths, whole arrays and explicit protected decisions from one editor. */
export function pluginConfigChanges(snapshot: ClientPluginConfigSnapshot, draft: PluginConfigDraft): Array<ConfigSet | ConfigUnset | ConfigProtectedChange> {
  const changes = new Map<string, ConfigSet | ConfigUnset | ConfigProtectedChange>();
  const protectedDrafts = Object.values(draft.protected);
  for (const input of [...Object.values(draft.ordinary), ...protectedDrafts]) if (input.invalid) throw new Error(input.invalid);
  const protectedAt = (path: DisplayPath) => snapshot.protected_fields.find(item => configPathKey(item.path) === configPathKey(path));
  function decisions(path: string[], fields: ClientProtectedField[]): ConfigProtectedDecision[] {
    const paths = new Map(fields.filter(field => configPathContains(path, field.path)).map(field => [configPathKey(field.path), field.path]));
    for (const edit of protectedDrafts) if (configPathContains(path, edit.path)) paths.set(configPathKey(edit.path), edit.path);
    return [...paths.values()].map(fullPath => ({ relative_path: fullPath.slice(path.length),
      edit: draft.protected[configPathKey(fullPath)]?.edit ?? { action: "keep" } }));
  }
  function rejectInlineProtected(path: string[], value: unknown, fields: ClientProtectedField[]) {
    const paths = new Map([...fields.map(field => [configPathKey(field.path), field.path] as const),
      ...protectedDrafts.filter(input => configPathContains(path, input.path)).map(input => [configPathKey(input.path), input.path] as const)]);
    for (const fieldPath of paths.values()) {
      const offered = configValueAt(value, fieldPath.slice(path.length));
      if (offered !== undefined && offered !== null) throw new Error("受保护值请使用对应的替换控件输入");
    }
  }
  function putLeaf(path: string[], before: unknown, after: unknown, arrays: ConfigArrayBaseline[], unset = false) {
    if (!unset && equal(before, after)) return;
    if (protectedAt(path)) throw new Error("受保护字段请明确选择保留、替换或清空");
    const key = configPathKey(path), baseline = arrays.find(item => configPathKey(item.field.path) === key);
    const fields = baseline?.protectedFields ?? snapshot.protected_fields.filter(field => configPathContains(path, field.path));
    if (unset) {
      const required = decisions(path, fields);
      if (required.some(item => item.edit.action !== "clear")) throw new Error("移除父字段前，请明确清空其中的受保护字段");
      changes.set(key, { kind: "unset", path, ...(baseline ? { expected_field_revision: baseline.field.field_revision } : {}), protected_decisions: required });
      return;
    }
    if (isRecord(after) && (isRecord(before) || before === undefined)) {
      if (before === undefined && !Object.keys(after).length) {
        changes.set(key, { kind: "set", path, value: {}, protected_decisions: decisions(path, fields) });
        return;
      }
      const old = isRecord(before) ? before : {};
      for (const child of new Set([...Object.keys(old), ...Object.keys(after)])) {
        if (!Object.hasOwn(after, child)) putLeaf([...path, child], old[child], undefined, arrays, true);
        else putLeaf([...path, child], old[child], after[child], arrays);
      }
      return;
    }
    rejectInlineProtected(path, after, fields);
    changes.set(key, { kind: "set", path, value: after,
      ...(baseline ? { expected_field_revision: baseline.field.field_revision } : {}), protected_decisions: decisions(path, fields) });
  }
  for (const input of Object.values(draft.ordinary)) putLeaf(input.path, input.baseline, input.value, input.arrays, input.mode === "unset");
  for (const input of protectedDrafts) {
    if (input.edit.action === "keep") continue;
    const enclosing = [...changes.values()].find(change => change.kind !== "protected" && configPathContains(change.path, input.path));
    if (enclosing) continue;
    if (input.atomic && configPathKey(input.atomic.field.path) !== configPathKey(input.path)) {
      const baseline = input.atomic, key = configPathKey(baseline.field.path);
      const existing = changes.get(key);
      if (existing) continue;
      changes.set(key, { kind: "set", path: baseline.field.path, value: baseline.value,
        expected_field_revision: baseline.field.field_revision, protected_decisions: decisions(baseline.field.path, baseline.protectedFields) });
    } else {
      if (input.path.some(part => typeof part !== "string")) throw new Error("数组受保护字段缺少原始整体版本，请重新读取");
      const path = input.path.filter((part): part is string => typeof part === "string");
      changes.set(configPathKey(path), { kind: "protected", path, edit: input.edit,
        ...(input.atomic ? { expected_field_revision: input.atomic.field.field_revision } : {}) });
    }
  }
  const output = [...changes.values()];
  for (let index = 0; index < output.length; index++) {
    if (output.slice(0, index).some(change => configPathContains(change.path, output[index].path) || configPathContains(output[index].path, change.path))) throw new Error("父字段与子字段的修改重叠，请保留一种编辑方式");
  }
  return output;
}
