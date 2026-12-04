import { randomUUID } from "node:crypto";
import { copyFile, lstat, mkdir, open, realpath, rename, rm, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import type { SaveDialogOptions, SaveDialogReturnValue } from "electron";
import type { ClientLocalResource, ClientResourceSaveResult } from "../bridge/clientResources.generated.js";

/** Resolves the resource's current business owner before each native read. */
export type ResolveClientResource = (ref: string) => Promise<ClientLocalResource>;

/** A real backend copy lease; its resource remains owned until release completes. */
export type BorrowClientResource = (ref: string) => Promise<{ resource: ClientLocalResource; release(): Promise<void> }>;

function nativeDevice(device: string): string {
  // CPython exposes Windows' full 64-bit VolumeSerialNumber; libuv stat.dev
  // exposes its LowPart. POSIX device identities retain every bit.
  return process.platform === "win32" ? (BigInt(device) & 0xffffffffn).toString() : device;
}

/** Reads the opened ordinary file, checking both the owner and file identity around the read. */
export async function readClientResource(ref: string, resolve: ResolveClientResource) {
  const resource = await resolve(ref);
  if (!Number.isSafeInteger(resource.size_bytes) || resource.size_bytes < 0
    || !Number.isSafeInteger(resource.read_limit_bytes) || resource.read_limit_bytes <= 0
    || resource.size_bytes > resource.read_limit_bytes) throw new Error("资源超过大小限制");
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
      || !Number.isSafeInteger(current.read_limit_bytes) || current.read_limit_bytes < data.length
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
export async function saveClientResource(ref: string, resolve: ResolveClientResource, select: (options: SaveDialogOptions) => Promise<SaveDialogReturnValue>, borrow?: BorrowClientResource): Promise<ClientResourceSaveResult> {
  const description = await resolve(ref);
  const cleaned = Array.from(basename(description.name)).filter(character => character.charCodeAt(0) >= 32).join("").replace(/[<>:"/\\|?*]/g, "_").replace(/[. ]+$/, "") || "下载";
  const name = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(cleaned) ? `下载-${cleaned}` : cleaned;
  const extension = extname(name);
  const destination = await select({ defaultPath: name, ...(extension ? { filters: [{ name: extension.slice(1).toUpperCase(), extensions: [extension.slice(1)] }] } : {}) });
  if (destination.canceled || !destination.filePath) return { status: "cancelled" };
  const lease = await borrow?.(ref);
  try {
    // A borrowed immutable descriptor survives owner expiry while the actual
    // fd/path identity checks still guard replacement during the copy.
    const { data, resource } = await readClientResource(ref, lease ? async () => lease.resource : resolve);
    if (resource.version !== description.version) throw new Error("资源已改变，请重新选择保存");
    const path = extension && !destination.filePath.toLowerCase().endsWith(extension.toLowerCase()) ? destination.filePath + extension : destination.filePath;
    const temporary = join(dirname(path), `.${basename(path)}.${randomUUID()}.tmp`);
    try {
      await writeFile(temporary, data, { flag: "wx" });
      if (path === destination.filePath) await rename(temporary, path);
      // The picker did not confirm overwriting the extension-adjusted target.
      else await copyFile(temporary, path, constants.COPYFILE_EXCL);
    } finally { await rm(temporary, { force: true }); }
    return { status: "saved" };
  } finally { await lease?.release(); }
}

/** Copies into current-device ownership before handing a path to an external application. */
export async function copyClientResourceForOpen(ref: string, borrow: BorrowClientResource, directory: string): Promise<string> {
  const lease = await borrow(ref);
  try {
    const { resource, data } = await readClientResource(ref, async () => lease.resource);
    // Preserve only a short extension, never a remote filename or path.
    const candidateExtension = extname(resource.name);
    const extension = /^\.[a-z0-9]{1,12}$/i.test(candidateExtension) ? candidateExtension : "";
    await mkdir(directory, { recursive: true });
    const path = join(directory, `${randomUUID()}${extension}`);
    await writeFile(path, data, { flag: "wx" });
    return path;
  } finally { await lease.release(); }
}
