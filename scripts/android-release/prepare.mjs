import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import publishedApk from "../../apps/android/published-apk.json" with { type: "json" };

const stableTag = /^android-v((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))$/;
const digest = /^[a-f0-9]{64}$/;

function inspectApk(file, buildTools) {
  const signer = execFileSync("java", ["-jar", join(buildTools, "lib", "apksigner.jar"), "verify", "--print-certs", file], { encoding: "utf8" });
  const aapt = join(buildTools, process.platform === "win32" ? "aapt.exe" : "aapt");
  return { signer, badging: execFileSync(aapt, ["dump", "badging", file], { encoding: "utf8" }) };
}

/** Prepare a new release directory from the signed APK published for this exact tag. */
export async function prepareAndroidRelease({ tag, directory, buildTools, pin = publishedApk, fetchImpl = fetch, inspect = inspectApk }) {
  const match = stableTag.exec(tag);
  if (!match || match[1] !== pin.version) throw new Error(`Android tag ${tag} must match the published APK version ${pin.version}`);
  if (!Number.isSafeInteger(pin.versionCode) || pin.versionCode < 1 || !digest.test(pin.sha256) || !digest.test(pin.signerSha256)) {
    throw new Error("Invalid APK version code or SHA-256 pin");
  }
  const name = `Shiori-${pin.version}-release.apk`;
  const url = `https://updates.windchant.online/android/apk/${pin.version}/${name}`;
  const file = join(directory, name);
  // A fresh upload directory also prevents stale APKs from joining a new release.
  await mkdir(directory);
  try {
    const response = await fetchImpl(url, { redirect: "error", signal: AbortSignal.timeout(120_000) });
    if (response.status !== 200 || !response.body) throw new Error(`Download failed for ${url}: HTTP ${response.status}`);
    await pipeline(response.body, createWriteStream(file, { flags: "wx" }));
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(file)) hash.update(chunk);
    const actual = hash.digest("hex");
    if (actual !== pin.sha256) throw new Error(`APK SHA-256 mismatch: expected ${pin.sha256}, got ${actual}`);

    const { signer, badging } = inspect(file, buildTools);
    // Build Tools 36 prints "Signer #1". Version 37 labels the same APK's signer "V3.0 Signer:".
    const certificates = signer.split(/\r?\n/).filter(line => line.includes("certificate SHA-256 digest:"));
    const trusted = certificates.length === 1 && ["Signer #1", "V3.0 Signer:"].some(
      label => certificates[0] === `${label} certificate SHA-256 digest: ${pin.signerSha256}`,
    );
    if (!trusted) throw new Error("Unexpected Android signing certificate");
    const pkg = /^package: name='([^']+)' versionCode='([^']+)' versionName='([^']+)'/m.exec(badging);
    if (pkg?.[1] !== "online.windchant.shiori" || pkg[2] !== String(pin.versionCode) || pkg[3] !== pin.version || /^application-debuggable\s*$/m.test(badging)) {
      throw new Error("APK package, version or release build does not match the pin");
    }
    await writeFile(join(directory, "SHA256SUMS.txt"), `${actual}  ${name}\n`, "utf8");
    console.log(`Verified ${name}, versionCode ${pin.versionCode}, SHA-256 ${actual}`);
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [, , tag, directory, buildTools] = process.argv;
  if (!tag || !directory || !buildTools) throw new Error("Usage: prepare.mjs <android-tag> <new-output-directory> <SDK-build-tools-directory>");
  await prepareAndroidRelease({ tag, directory, buildTools });
}
