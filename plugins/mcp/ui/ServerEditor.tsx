import { useId, useState, type FormEvent } from "react";
import { compactGhostButtonClass, CredentialInput, settingsInputClass, settingsGroupStackClass, SettingsGroup, SettingsField, Select } from "@yinfengwindy/shiori-sdk";
import { OAuthClientEditor } from "./OAuthClientEditor";
import type { McpEditorCredentials, McpServer, OAuthClient } from "./types";

const editOptions = [{ value: "keep", label: "保留" }, { value: "replace", label: "替换" }];

function parseMap(text: string): Record<string, string> {
  const value = JSON.parse(text.trim() || "{}");
  if (!value || Array.isArray(value) || typeof value !== "object" || !Object.values(value).every(item => typeof item === "string")) throw new Error("invalid map");
  return value;
}

function mapText(value?: Record<string, string>) {
  return value && Object.keys(value).length ? JSON.stringify(value) : "";
}

/** A revision-bound form: live status updates never overwrite the user's draft. */
export function ServerEditor({ server, credentials, busy, save, cancel }: {
  server: McpServer | null; credentials: McpEditorCredentials; busy: boolean;
  save: (payload: Record<string, unknown>) => Promise<boolean>; cancel: () => void;
}) {
  const prefix = useId();
  const [id, setId] = useState(server?.id ?? "");
  const [label, setLabel] = useState(server?.label ?? "");
  const [kind, setKind] = useState<"stdio" | "streamable_http">(server?.transport.kind ?? "stdio");
  const [cwd, setCwd] = useState(server?.transport.kind === "stdio" ? server.transport.cwd ?? "" : "");
  const [auth, setAuth] = useState<"none" | "bearer" | "headers" | "oauth">(server?.transport.kind === "streamable_http" ? server.transport.auth : "none");
  const [oauth, setOAuth] = useState<OAuthClient | null>(credentials.oauth ?? null);
  const [urlEdit, setUrlEdit] = useState<"keep" | "replace">(server?.url_configured ? "keep" : "replace");
  const [url, setUrl] = useState("");
  const [bearer, setBearer] = useState(credentials.bearer ?? "");
  const [headers, setHeaders] = useState(() => mapText(credentials.headers));
  const [enabled, setEnabled] = useState(server?.enabled ?? true);
  const [commandEdit, setCommandEdit] = useState<"keep" | "replace">(server?.command_configured ? "keep" : "replace");
  const [command, setCommand] = useState("");
  const [env, setEnv] = useState(() => mapText(credentials.env));
  const [mode, setMode] = useState<"all" | "selected">(server?.selection.mode ?? "all");
  const [names, setNames] = useState(server?.selection.names ?? []);
  const [error, setError] = useState<string | null>(null);
  const available = [...new Set([...(server?.tools.map((tool) => tool.name) ?? []), ...names])];
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setError(null);
    let commandValue: unknown;
    let envValue: unknown;
    let headersValue: unknown;
    try {
      if (kind === "stdio" && commandEdit === "replace") {
        commandValue = JSON.parse(command);
        if (!Array.isArray(commandValue) || commandValue.length === 0 || !commandValue.every((part) => typeof part === "string" && part.length > 0)) throw new Error();
      }
      if (kind === "stdio") envValue = parseMap(env);
      else headersValue = parseMap(headers);
    } catch {
      setError(kind === "stdio" ? "命令需为 JSON 字符串数组，环境变量需为 JSON 字符串对象" : "请求头需为 JSON 字符串对象");
      return;
    }
    const saved = await save({
      server_id: id, expected_revision: server?.revision,
      config: { label: label || id, enabled, transport: kind === "stdio" ? { kind, cwd: cwd || null } : { kind, auth }, tools: { mode, names } },
      credentials: kind === "stdio" ? {
        command: commandEdit === "replace" ? { op: "replace", value: commandValue } : { op: commandEdit },
        env: { op: "replace", value: envValue },
      } : {
        oauth: auth === "oauth" && oauth ? { op: "replace", value: oauth } : { op: "delete" },
        url: urlEdit === "replace" ? { op: "replace", value: url } : { op: urlEdit },
        bearer: auth === "bearer" && bearer ? { op: "replace", value: bearer } : { op: "delete" },
        headers: { op: "replace", value: headersValue },
      },
    });
    if (saved) cancel();
  };
  return <form className={settingsGroupStackClass} onSubmit={(event) => { void submit(event); }}>
    <SettingsGroup title={server ? "编辑服务器" : "添加服务器"}>
      <SettingsField label="服务器 ID"><input aria-label="服务器 ID" className={settingsInputClass} value={id} disabled={!!server} required pattern="[a-zA-Z0-9_-]{1,40}" onChange={(event) => setId(event.target.value)} /></SettingsField>
      <SettingsField label="显示名称"><input aria-label="显示名称" className={settingsInputClass} value={label} onChange={(event) => setLabel(event.target.value)} /></SettingsField>
      <SettingsField label="连接方式"><Select aria-label="连接方式" value={kind} options={[{ value: "stdio", label: "stdio" }, { value: "streamable_http", label: "Streamable HTTP" }]} onValueChange={(value) => setKind(value === "streamable_http" ? "streamable_http" : "stdio")} /></SettingsField>
      {kind === "stdio" ? <>
      <SettingsField label="工作目录"><input aria-label="工作目录" className={settingsInputClass} value={cwd} onChange={(event) => setCwd(event.target.value)} /></SettingsField>
      <SettingsField label="启动命令">
        <div className="grid gap-2">
          {server ? <Select aria-label="启动命令编辑方式" value={commandEdit} options={editOptions} onValueChange={(value) => setCommandEdit(value === "replace" ? "replace" : "keep")} /> : null}
          {commandEdit === "replace" ? <input type="password" autoComplete="new-password" aria-label="启动命令 JSON" aria-describedby={error ? `${prefix}-error` : undefined} aria-invalid={!!error} required className={settingsInputClass} value={command} placeholder='["npx", "-y", "server-package"]' onChange={(event) => setCommand(event.target.value)} /> : <span className="text-body-sm text-ink-muted">已保存</span>}
        </div>
      </SettingsField>
      </> : <>
        <SettingsField label="服务器地址"><div className="grid gap-2">
          {server?.url_configured ? <Select aria-label="服务器地址编辑方式" value={urlEdit} options={editOptions} onValueChange={(value) => setUrlEdit(value === "replace" ? "replace" : "keep")} /> : null}
          {urlEdit === "replace" ? <input type="password" autoComplete="new-password" aria-label="服务器地址" className={settingsInputClass} value={url} required placeholder="https://example.com/mcp" onChange={(event) => setUrl(event.target.value)} /> : <span className="text-body-sm text-ink-muted">已保存</span>}
        </div></SettingsField>
        <SettingsField label="认证方式"><Select aria-label="认证方式" value={auth} options={[{ value: "none", label: "无认证" }, { value: "bearer", label: "Bearer" }, { value: "headers", label: "自定义请求头" }, { value: "oauth", label: "OAuth" }]} onValueChange={(value) => setAuth(value === "bearer" || value === "headers" || value === "oauth" ? value : "none")} /></SettingsField>
        {auth === "oauth" ? <OAuthClientEditor value={oauth} onChange={setOAuth} /> : null}
        {auth === "bearer" ? <SettingsField label="Bearer token">
          <CredentialInput aria-label="Bearer token" value={bearer} required onChange={event => setBearer(event.target.value)} />
        </SettingsField> : null}
        <SettingsField label="请求头"><CredentialInput aria-label="请求头 JSON" value={headers} placeholder='{"X-API-Key":"…"}' onChange={event => setHeaders(event.target.value)} /></SettingsField>
      </>}
      {kind === "stdio" ? <SettingsField label="环境变量"><CredentialInput aria-label="环境变量 JSON" value={env} placeholder='{"API_KEY":"…"}' onChange={event => setEnv(event.target.value)} /></SettingsField> : null}
      <label className="flex min-h-10 items-center gap-2 py-4 text-body-sm"><input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />启用服务器</label>
    </SettingsGroup>
    <SettingsGroup title="工具">
      <div className="py-4"><Select aria-label="工具选择模式" value={mode} options={[{ value: "all", label: "全部工具" }, { value: "selected", label: "选择工具" }]} onValueChange={(value) => setMode(value === "selected" ? "selected" : "all")} /></div>
      {mode === "selected" ? <div className="grid gap-1">
        {available.map((name) => <label key={name} className="flex min-h-10 items-center gap-2 break-all text-body-sm"><input type="checkbox" checked={names.includes(name)} onChange={(event) => setNames(event.target.checked ? [...names, name] : names.filter((item) => item !== name))} />{name}</label>)}
        {available.length === 0 ? <span className="text-body-sm text-ink-muted">未发现工具</span> : null}
      </div> : null}
    </SettingsGroup>
    <div id={`${prefix}-error`} role="alert" className="text-body-sm text-danger">{error}</div>
    <div className="flex flex-wrap gap-2"><button type="submit" className={compactGhostButtonClass} disabled={busy}>{busy ? "保存中…" : "保存"}</button><button type="button" className={compactGhostButtonClass} onClick={cancel} disabled={busy}>取消</button></div>
  </form>;
}
