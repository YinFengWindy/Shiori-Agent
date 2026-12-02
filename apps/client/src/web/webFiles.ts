import type { ClientHost, ClientFileSelection } from "../platform/ClientHost";
import type { ClientRequest } from "../api/clientApi";
import type { createClientResources } from "../resources/clientResources";
import { decodePreparedAttachment } from "../resources/resourceDecoding";
import { publicJson } from "./connection";

/** Browser files stay inside this device adapter until prepared or released. */
export function createWebFiles(request: ClientRequest, resources: ReturnType<typeof createClientResources>) {
  const selected = new Map<string, File>();
  function remember(files: File[]): ClientFileSelection[] {
    return files.map(file => {
      const id = crypto.randomUUID(); selected.set(id, file);
      return { id, name: file.name, size: file.size, mime_type: file.type,
        previewUrl: file.type.startsWith("image/") ? URL.createObjectURL(file) : null };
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
      if (context.roleId) query.set("role_id", context.roleId);
      return decodePreparedAttachment(await publicJson(`/api/uploads?${query}`, {
        method: "POST", body: file, headers: { "Content-Type": file.type || "application/octet-stream" }, signal,
      }));
    },
    releaseSelection(selection) {
      selected.delete(selection.id);
      if (selection.previewUrl) URL.revokeObjectURL(selection.previewUrl);
    },
    async describeAttachments(attachment_ids) {
      const lifetime = resources.generation;
      const result = await request("files.describe", { attachment_ids });
      if (lifetime !== resources.generation) return;
      result.attachments.forEach(resources.registerAttachment);
    },
    async discardAttachments(attachment_ids) { await request("files.discard", { attachment_ids }); },
    async saveResource(reference) {
      const lifetime = resources.generation;
      const known = resources.get(reference);
      if (!known) throw new Error("资源不可用");
      const result = await request("resources.describe", { refs: [known.id] });
      if (lifetime !== resources.generation) throw new Error("资源授权已改变");
      result.resources.forEach(resources.register);
      const resource = resources.get(known.id);
      if (!resource?.url || resource.availability !== "available") throw new Error("资源不可用");
      const link = document.createElement("a"); link.href = resource.url; link.download = resource.name;
      // Browsers confirm only that a download was requested, not that a file reached disk.
      document.body.append(link); link.click(); link.remove(); return true;
    },
    async openResource(reference) { await adapter.saveResource(reference); },
  };
  return adapter;
}
