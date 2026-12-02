import { randomUUID } from "node:crypto";
import { lstat, realpath, unlink } from "node:fs/promises";
import { basename } from "node:path";
import type { ClientFilePolicy } from "../bridge/clientResources.generated.js";
import { stagePickedFiles } from "./pickedFileStaging.js";

/** Native selection metadata; its source path never crosses into the renderer. */
export type ClientFileSelection = { id: string; name: string; size: number; mime_type: string; previewUrl: string | null };

/** Owns the actual native choices until preparation completes or their window releases them. */
export class ClientFileSelections {
  private readonly entries = new Map<string, { owner: number; source: string; dev: bigint; ino: bigint; size: bigint; mtimeNs: bigint; busy: boolean; released: boolean }>();
  constructor(private readonly importsRoot: string) {}

  async select(owner: number, sources: string[], policy: ClientFilePolicy): Promise<ClientFileSelection[]> {
    if (sources.length > policy.max_count) throw new Error("选择的文件数量超过限制");
    const selected: ClientFileSelection[] = [];
    try {
      for (const source of sources) {
        const info = await lstat(source, { bigint: true });
        if (!info.isFile() || info.size > BigInt(policy.max_file_bytes)) throw new Error("选择的文件无效或超过大小限制");
        const canonical = await realpath(source), id = randomUUID();
        this.entries.set(id, { owner, source: canonical, dev: info.dev, ino: info.ino, size: info.size, mtimeNs: info.mtimeNs, busy: false, released: false });
        selected.push({ id, name: basename(source), size: Number(info.size), mime_type: "", previewUrl: null });
      }
      return selected;
    } catch (error) {
      for (const selection of selected) this.release(owner, selection.id);
      throw error;
    }
  }

  release(owner: number, id: string) {
    const entry = this.entries.get(id);
    if (!entry || entry.owner !== owner) return;
    if (entry.busy) entry.released = true;
    else this.entries.delete(id);
  }

  releaseOwner(owner: number) {
    for (const [id, entry] of this.entries) if (entry.owner === owner) this.release(owner, id);
  }

  /** Stage under the backend's narrow import root, keeping cancellation separate from accepted attachments. */
  async prepare<T>(owner: number, id: string, policy: ClientFilePolicy, consume: (source: string, name: string) => Promise<T>, discard: (result: T) => Promise<void>): Promise<T> {
    const entry = this.entries.get(id);
    if (!entry || entry.owner !== owner || entry.busy || entry.released) throw new Error("文件选择已失效");
    entry.busy = true;
    let staged: string | undefined, stagedCanonical: string | undefined;
    try {
      const current = await lstat(entry.source, { bigint: true });
      if (!current.isFile() || current.dev !== entry.dev || current.ino !== entry.ino || current.size !== entry.size || current.mtimeNs !== entry.mtimeNs) throw new Error("选择的文件已改变");
      [staged] = await stagePickedFiles([entry.source], this.importsRoot, {
        namespace: "client-files", filters: [{ name: "Files", extensions: policy.extensions }], maxFileBytes: policy.max_file_bytes,
      });
      stagedCanonical = await realpath(staged!);
      if (entry.released) throw new Error("文件准备已取消");
      const result = await consume(staged!, basename(entry.source));
      if (entry.released) { await discard(result); throw new Error("文件准备已取消"); }
      return result;
    } finally {
      entry.busy = false;
      if (entry.released) this.entries.delete(id);
      if (staged) {
        if (await realpath(staged) === stagedCanonical) await unlink(staged);
      }
    }
  }
}
