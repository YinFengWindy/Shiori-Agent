import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { prepareAndroidRelease } from "./prepare.mjs";

const bytes = Buffer.from([0x50, 0x4b, 0x00, 0xff]);
const pin = {
  version: "1.2.3", versionCode: 5, signerSha256: "e".repeat(64),
  sha256: createHash("sha256").update(bytes).digest("hex"),
};
const identity = {
  signer: `Signer #1 certificate SHA-256 digest: ${pin.signerSha256}\n`,
  badging: "package: name='online.windchant.shiori' versionCode='5' versionName='1.2.3'\n",
};

async function preparation(t) {
  const parent = await mkdtemp(join(tmpdir(), "shiori-android-release-"));
  t.after(() => rm(parent, { recursive: true, force: true }));
  return {
    tag: "android-v1.2.3", directory: join(parent, "release"), pin,
    fetchImpl: async (url, options) => {
      assert.equal(url, "https://updates.windchant.online/android/apk/1.2.3/Shiori-1.2.3-release.apk");
      assert.equal(options.redirect, "error");
      return new Response(bytes);
    },
    inspect: () => identity,
  };
}

test("publishes the exact versioned APK bytes and a matching checksum file", async (t) => {
  const options = await preparation(t);
  await prepareAndroidRelease(options);
  const name = "Shiori-1.2.3-release.apk";
  assert.deepEqual((await readdir(options.directory)).sort(), ["SHA256SUMS.txt", name]);
  assert.deepEqual(await readFile(join(options.directory, name)), bytes);
  assert.equal(await readFile(join(options.directory, "SHA256SUMS.txt"), "utf8"), `${pin.sha256}  ${name}\n`);
});

test("recognizes Build Tools 37's versioned signer report", async (t) => {
  const options = await preparation(t);
  await prepareAndroidRelease({ ...options, inspect: () => ({
    ...identity, signer: identity.signer.replace("Signer #1", "V3.0 Signer:"),
  }) });
  assert.deepEqual(await readFile(join(options.directory, "Shiori-1.2.3-release.apk")), bytes);
});

test("rejects desktop, prerelease and stale Android pins before downloading", async (t) => {
  const options = await preparation(t);
  for (const tag of ["v1.2.3", "android-v1.2.3-beta.1", "android-v1.2.4"]) {
    await assert.rejects(prepareAndroidRelease({ ...options, tag, fetchImpl: () => assert.fail() }), /must match/);
  }
});

for (const [reason, overrides, error] of [
  ["missing public object", { fetchImpl: async () => new Response(null, { status: 404 }) }, /HTTP 404/],
  ["replaced download", { fetchImpl: async () => new Response("changed") }, /SHA-256 mismatch/],
  ["invalid APK signature", { inspect: () => { throw new Error("apksigner verification failed"); } }, /verification failed/],
  ["different signer", { inspect: () => ({ ...identity, signer: identity.signer.replace(pin.signerSha256, "b".repeat(64)) }) }, /signing certificate/],
  ["another signer alongside the trusted signer", { inspect: () => ({ ...identity, signer: identity.signer + identity.signer.replace("#1", "#2") }) }, /signing certificate/],
  ["wrong embedded Android version", { inspect: () => ({ ...identity, badging: identity.badging.replace("1.2.3", "1.2.2") }) }, /package, version/],
  ["debuggable build", { inspect: () => ({ ...identity, badging: `${identity.badging}application-debuggable\n` }) }, /release build/],
]) {
  test(`leaves no assets for upload after ${reason}`, async (t) => {
    const options = await preparation(t);
    await assert.rejects(prepareAndroidRelease({ ...options, ...overrides }), error);
    await assert.rejects(readdir(options.directory), { code: "ENOENT" });
  });
}
