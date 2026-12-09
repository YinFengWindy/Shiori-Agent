import type { ClientHost, ClientFileSelection } from "../platform/ClientHost";
import type { ClientRequest } from "../api/clientApi";
import type { createClientResources } from "../resources/clientResources";
import { decodePreparedAttachment } from "../resources/resourceDecoding";
import { publicJson } from "./connection";
import { cancelAndroidFileOperations, hasAndroidHost, saveAndroidFile, shareAndroidFile } from "../android/nativeBridge";

/** Browser files stay inside this device adapter until prepared or released. */
export function createWebFiles(request: ClientRequest, resources: ReturnType<typeof createClientResources>) {
  const selected = new Map<string, File>();
  const previews = new Set<string>(), downloads = new Set<string>();
  let fileLifetime = 0;
  async function readResource(reference: string) {
    const lifetime = resources.generation, selectedLifetime = fileLifetime;
    const isCurrent = () => lifetime === resources.generation && selectedLifetime === fileLifetime;
    const known = resources.get(reference);
    if (!known) throw new Error("资源不可用");
    const result = await request("resources.describe", { refs: [known.id] });
    if (!isCurrent()) throw new Error("资源授权已改变");
    result.resources.forEach(resources.register);
    const resource = resources.get(known.id);
    if (!resource?.url || resource.availability !== "available") throw new Error("资源不可用");
    // Finish the authorized fetch before the export owner may release its token.
    const response = await fetch(resource.url, { credentials: "same-origin", cache: "no-store" });
    if (!response.ok) throw new Error(`资源下载失败（${response.status}）`);
    const bytes = await response.blob();
    if (!isCurrent()) throw new Error("资源授权已改变");
    return { bytes, name: resource.name, isCurrent };
  }
  function remember(files: File[]): ClientFileSelection[] {
    return files.map(file => {
      const id = crypto.randomUUID(); selected.set(id, file);
      const previewUrl = file.type.startsWith("image/") ? URL.createObjectURL(file) : null;
      if (previewUrl) previews.add(previewUrl);
      return { id, name: file.name, size: file.size, mime_type: file.type, previewUrl };
    });
  }
  const adapter: Pick<ClientHost, "filePolicy" | "selectFiles" | "importFiles" | "prepareFile" | "releaseSelection" | "discardAttachments" | "describeAttachments" | "saveResource" | "openResource"> = {
    filePolicy: purpose => request("files.policy", { purpose }),
    async selectFiles(purpose) {
      const policy = await request("files.policy", { purpose });
      return new Promise(resolve => {
        const input = document.createElement("input"); input.type = "file";
        input.accept = policy.extensions.map(extension => `.${extension.replace(/^\./, "")}`).join(",");
        input.multiple = policy.max_count > 1;
        input.addEventListener("cancel", () => resolve([]), { once: true });
        input.addEventListener("change", () => resolve(remember(Array.from(input.files ?? []))), { once: true });
        input.click();
      });
    },
    importFiles: async files => remember(files),
    async prepareFile(selection, context, signal) {
      const file = selected.get(selection.id);
      if (!file) throw new Error("所选文件已失效，请重新选择");
      const query = new URLSearchParams({ purpose: context.purpose, name: file.name });
      if ("roleId" in context) query.set("role_id", context.roleId);
      if ("roleDraftId" in context) query.set("role_draft_id", context.roleDraftId);
      return decodePreparedAttachment(await publicJson(`/api/uploads?${query}`, {
        method: "POST", body: file, headers: { "Content-Type": file.type || "application/octet-stream" }, signal,
      }));
    },
    releaseSelection(selection) {
      selected.delete(selection.id);
      if (selection.previewUrl && previews.delete(selection.previewUrl)) URL.revokeObjectURL(selection.previewUrl);
    },
    async describeAttachments(attachment_ids) {
      const lifetime = resources.generation;
      const result = await request("files.describe", { attachment_ids });
      if (lifetime !== resources.generation) return;
      result.attachments.forEach(resources.registerAttachment);
    },
    async discardAttachments(attachment_ids) { await request("files.discard", { attachment_ids }); },
    async saveResource(reference) {
      const {bytes,name,isCurrent} = await readResource(reference);
      if (hasAndroidHost()) return saveAndroidFile(bytes, name, isCurrent);
      const url = URL.createObjectURL(bytes), link = document.createElement("a");
      downloads.add(url); link.href = url; link.download = name;
      try {
        document.body.append(link); link.click();
        return { status: "download-requested" };
      } finally {
        link.remove();
        // The click has been dispatched with complete local bytes. Page teardown
        // also releases any URL whose scheduled disposal has not run yet.
        setTimeout(() => { if (downloads.delete(url)) URL.revokeObjectURL(url); }, 0);
      }
    },
    async openResource(reference) {
      if (!hasAndroidHost()) { await adapter.saveResource(reference); return; }
      const {bytes,name,isCurrent} = await readResource(reference);
      await shareAndroidFile(bytes,name,isCurrent);
    },
  };
  return { ...adapter, dispose() {
    fileLifetime++;
    cancelAndroidFileOperations();
    selected.clear();
    for (const url of [...previews, ...downloads]) URL.revokeObjectURL(url);
    previews.clear(); downloads.clear();
  } };
}
