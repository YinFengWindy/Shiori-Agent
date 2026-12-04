import type { ClientFilePolicy, ClientPreparedAttachment, ClientLocalResource, ClientFileContext, LocalFileImportRequest, FilePurpose } from "./clientResources.generated.js";
import { join } from "node:path";
import { unlink } from "node:fs/promises";
import { matchesClientSchema } from "./clientResources.generated.js";
import type { DesktopBridgeClient } from "./bridgeClient.js";
import type { DesktopIpcHost, RegisterDesktopIpcOptions } from "./ipcRegistrations.js";
import { ClientFileSelections } from "../assets/clientFileSelections.js";
import { saveClientResource, readClientResource, copyClientResourceForOpen } from "../assets/clientResourceIO.js";
import { DesktopClientResourceBorrows } from "./clientResourceBorrows.js";

function isPolicy(value: unknown): value is ClientFilePolicy { return matchesClientSchema("ClientFilePolicy", value); }
function isPrepared(value: unknown): value is ClientPreparedAttachment { return matchesClientSchema("ClientPreparedAttachment", value); }
function isResource(value: unknown): value is ClientLocalResource { return matchesClientSchema("ClientLocalResource", value); }
function isContext(value: unknown): value is ClientFileContext { return matchesClientSchema("ClientFileContext", value); }
function purpose(value: unknown): FilePurpose {
  if (value === "chat" || value === "role_asset" || value === "role_card" || value === "plugin_package") return value;
  throw new Error("文件用途无效");
}

/** Resolves only the backend's signed, currently owned native resource. */
export async function resolveDesktopClientResource(bridge: Pick<DesktopBridgeClient, "invoke">, ref: string) {
  const response = await bridge.invoke({ method: "resources.resolveLocal", payload: { ref } });
  if (response.error) throw new Error(response.error.message);
  if (!isResource(response.payload)) throw new Error("资源响应格式无效");
  return response.payload;
}

/** Installs native selections without giving renderer code an arbitrary path import API. */
export function registerClientFiles(host: DesktopIpcHost, options: Pick<RegisterDesktopIpcOptions, "bridge" | "localAssetImportsRoot" | "isSurfaceWindow" | "openLocalAttachment" | "localAssets">) {
  const { bridge, isSurfaceWindow, localAssetImportsRoot } = options;
  const selections = new ClientFileSelections(localAssetImportsRoot), watched = new Set<number>(), saving = new Set<number>();
  const resolve = (ref: string) => resolveDesktopClientResource(bridge, ref);
  const borrows = new DesktopClientResourceBorrows(bridge, () => {
    host.logDiagnostic({ scope: "main", event: "client-resource.cleanup.failed", payload: { code: "cleanup_pending" } });
  });
  const borrow = (ref: string) => borrows.borrow(ref);
  async function policy(kind: FilePurpose) {
    const response = await bridge.invoke({ method: "files.policy", payload: { purpose: kind } });
    if (response.error) throw new Error(response.error.message);
    if (!isPolicy(response.payload)) throw new Error("文件规则格式无效");
    return response.payload;
  }
  function owner(event: Parameters<Parameters<DesktopIpcHost["handle"]>[1]>[0]) {
    const window = host.windowFromWebContents(event.sender);
    if (!window || isSurfaceWindow(window)) throw new Error("请在主窗口选择文件");
    if (!watched.has(event.sender.id)) {
      watched.add(event.sender.id);
      event.sender.once("destroyed", () => { selections.releaseOwner(event.sender.id); watched.delete(event.sender.id); });
    }
    return { window, id: event.sender.id };
  }
  host.handle("desktop:client-files-select", async (event, value: unknown) => {
    const { id } = owner(event), kind = purpose(value), rules = await policy(kind);
    const picked = await host.showOpenDialog({ properties: rules.max_count > 1 ? ["openFile", "multiSelections"] : ["openFile"],
      filters: [{ name: "Files", extensions: rules.extensions }] });
    return picked.canceled ? [] : selections.select(id, picked.filePaths, rules);
  });
  host.handle("desktop:client-files-import", async (event, request: { purpose?: unknown; paths?: unknown }) => {
    const { id } = owner(event), kind = purpose(request?.purpose);
    if (!Array.isArray(request.paths) || !request.paths.every((path): path is string => typeof path === "string")) throw new Error("文件选择无效");
    return selections.select(id, request.paths, await policy(kind));
  });
  host.handle("desktop:client-files-release", (event, id: unknown) => {
    const source = owner(event);
    if (typeof id !== "string") throw new Error("文件选择无效");
    selections.release(source.id, id);
  });
  host.handle("desktop:client-files-prepare", async (event, request: { id?: unknown; context?: unknown }) => {
    const source = owner(event);
    if (typeof request?.id !== "string" || !isContext(request.context)) throw new Error("文件准备参数无效");
    const context = request.context;
    return selections.prepare(source.id, request.id, await policy(context.purpose), async (path, name) => {
      const payload: LocalFileImportRequest = { source: path, name, context };
      const result = await bridge.invoke({ method: "files.importLocal", payload });
      if (result.error) throw new Error(result.error.message);
      if (!isPrepared(result.payload)) throw new Error("文件准备响应格式无效");
      return result.payload;
    }, async (attachment) => {
      const discarded = await bridge.invoke({ method: "files.discard", payload: { attachment_ids: [attachment.attachment_id] } });
      if (discarded.error) throw new Error(discarded.error.message);
    });
  });
  host.handle("desktop:client-resource-save", async (event, ref: unknown) => {
    const { window, id } = owner(event);
    if (typeof ref !== "string" || !ref) throw new Error("资源引用无效");
    if (saving.has(id)) throw new Error("资源正在保存");
    saving.add(id);
    try { return await saveClientResource(ref, resolve, dialog => host.showSaveDialog(window, dialog), borrow); }
    finally { saving.delete(id); }
  });
  // The legacy image-action SDK receives a real path only at its native compatibility boundary.
  host.handle("desktop:client-plugin-image", async (event, ref: unknown) => {
    owner(event);
    if (typeof ref !== "string" || !ref) throw new Error("图片引用无效");
    const { resource } = await readClientResource(ref, resolve);
    if (!resource.mime_type.startsWith("image/")) throw new Error("只支持图片资源");
    return resource.path;
  });
  host.handle("desktop:client-resource-open", async (event, ref: unknown) => {
    owner(event);
    if (typeof ref !== "string" || !ref) throw new Error("资源引用无效");
    const path = await copyClientResourceForOpen(ref, borrow, join(localAssetImportsRoot, "opened-resources"));
    try {
      const granted = options.localAssets.grantPath(path);
      if (!granted) throw new Error("资源不可用");
      const opened = await options.openLocalAttachment(granted.url);
      if (!opened.ok) throw new Error(opened.error ?? "无法打开文件");
    } catch (error) { await unlink(path); throw error; }
  });
}
