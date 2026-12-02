import { randomUUID } from "node:crypto";
import { lstat, open, realpath, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { SaveDialogOptions, SaveDialogReturnValue } from "electron";
import type { ClientLocalResource } from "../bridge/clientResources.generated.js";
import { maxLocalAssetBytes } from "./localAssetContract.js";

/** Resolves the resource's current business owner before each native read. */
export type ResolveClientResource = (ref: string) => Promise<ClientLocalResource>;

function nativeDevice(device: string): string {
  // CPython exposes Windows' full 64-bit VolumeSerialNumber; libuv stat.dev
  // exposes its LowPart. POSIX device identities retain every bit.
  return process.platform === "win32" ? (BigInt(device) & 0xffffffffn).toString() : device;
}

/** Reads the opened ordinary file, checking both the owner and file identity around the read. */
export async function readClientResource(ref: string, resolve: ResolveClientResource) {
  const resource = await resolve(ref);
  if (!Number.isSafeInteger(resource.size_bytes) || resource.size_bytes < 0 || resource.size_bytes > maxLocalAssetBytes) throw new Error("资源超过大小限制");
  const canonical = await realpath(resource.path);
  const before = await lstat(canonical, { bigint: true });
  if (canonical !== resource.canonical_path || !before.isFile() || before.size !== BigInt(resource.size_bytes)
    || before.dev.toString() !== nativeDevice(resource.device) || before.ino.toString() !== resource.inode) throw new Error("资源已改变，请刷新后重试");
  const input = await open(canonical, "r");
  try {
    const opened = await input.stat({ bigint: true });
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino || opened.size !== before.size) throw new Error("资源已改变，请刷新后重试");
    const data = Buffer.alloc(Number(opened.size));
    let offset = 0;
    while (offset < data.length) {
      const { bytesRead } = await input.read(data, offset, Math.min(64 * 1024, data.length - offset), null);
      if (!bytesRead) throw new Error("资源读取不完整");
      offset += bytesRead;
    }
    const after = await input.stat({ bigint: true }), current = await resolve(ref);
    if (after.size !== opened.size || after.mtimeMs !== opened.mtimeMs || current.version !== resource.version
      || current.canonical_path !== canonical || nativeDevice(current.device) !== opened.dev.toString() || current.inode !== opened.ino.toString()
      || await realpath(resource.path) !== canonical) throw new Error("资源已改变，请刷新后重试");
    return { resource, data };
  } finally { await input.close(); }
}

/** Stable resource URLs are distinct from legacy plugin path grants. */
export async function loadClientResource(url: string, resolve: ResolveClientResource): Promise<Response> {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "shiori-asset:" || parsed.hostname !== "resource" || parsed.search || parsed.hash || parsed.username || parsed.password) throw new Error("资源地址无效");
    const ref = decodeURIComponent(parsed.pathname.slice(1));
    if (!ref || ref.length > 8192) throw new Error("资源引用无效");
    const { resource, data } = await readClientResource(ref, resolve);
    return new Response(data, { headers: {
      "Content-Type": resource.mime_type, "Content-Length": String(data.length),
      "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Access-Control-Allow-Origin": "*",
      ...(!/^(image|audio)\//.test(resource.mime_type) ? { "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(resource.name)}` } : {}),
    } });
  } catch {
    return new Response("资源不可用", { status: 403, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
  }
}

/** A destination chosen by the native dialog receives exactly the resource bytes. */
export async function saveClientResource(ref: string, resolve: ResolveClientResource, select: (options: SaveDialogOptions) => Promise<SaveDialogReturnValue>) {
  const description = await resolve(ref);
  const name = Array.from(basename(description.name)).filter(character => character.charCodeAt(0) >= 32).join("").replace(/[<>:"/\\|?*]/g, "_") || "下载";
  const destination = await select({ defaultPath: name });
  if (destination.canceled || !destination.filePath) return false;
  const { data, resource } = await readClientResource(ref, resolve);
  if (resource.version !== description.version) throw new Error("资源已改变，请重新选择保存");
  const temporary = join(dirname(destination.filePath), `.${basename(destination.filePath)}.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, data, { flag: "wx" });
    await rename(temporary, destination.filePath);
  } finally { await rm(temporary, { force: true }); }
  return true;
}
