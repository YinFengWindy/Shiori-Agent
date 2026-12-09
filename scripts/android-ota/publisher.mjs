import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {verifyArchive} from './archive.mjs';
import {archiveKey, discoveryKey, releaseKey, sealEnvelope, verifyEnvelope, sha256, LIMITS} from './protocol.mjs';

/** Read bounded response bytes; a missing object is distinct from any transport failure. */
export async function readBounded(stream, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > limit) { stream.destroy?.(); throw new Error('Object exceeds download budget'); }
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}
/** Public readback uses only the pinned origin and never follows redirects or sends credentials. */
export function publicReader(baseUrl) {
  return async (key, limit) => {
    const url = new URL(`/${key}`, baseUrl);
    if (url.origin !== baseUrl) throw new Error('Unexpected update origin');
    const response = await fetch(url, {redirect: 'error', credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(60000)});
    if (!response.ok) throw new Error(`Public readback failed (${response.status}) for ${key}`);
    const advertised = response.headers.get('content-length');
    if (advertised !== null && Number(advertised) > limit) { await response.body.cancel(); throw new Error('Public object exceeds budget'); }
    return readBounded(response.body, limit);
  };
}
function assertSame(actual, expected, label) {
  if (!actual || !Buffer.from(actual).equals(expected)) throw new Error(`${label} bytes do not match`);
}
async function immutable(store, key, bytes, contentType) {
  const existing = await store.get(key, bytes.length);
  if (existing) assertSame(existing.bytes, bytes, `Immutable ${key}`);
  else {
    try { await store.put(key, bytes, {contentType, cacheControl: 'public, max-age=31536000, immutable', ifNoneMatch: '*'}); }
    catch (error) {
      if (!error.preconditionFailed) throw error;
      // A concurrent upload is acceptable only when it wrote these exact bytes.
      assertSame((await store.get(key, bytes.length))?.bytes, bytes, `Concurrent immutable ${key}`);
    }
  }
  assertSame((await store.get(key, bytes.length))?.bytes, bytes, `Stored ${key}`);
}
/** Publish all immutable dependencies before a compare-and-swap of the sole discovery pointer. */
export async function publishRelease({archivePath, envelopeBytes, config, store, publicRead = publicReader(config.baseUrl)}) {
  const payload = verifyEnvelope(envelopeBytes, config);
  verifyArchive(archivePath, config, payload);
  const pointer = discoveryKey(config, payload.channel);
  const previous = await store.get(pointer, LIMITS.envelope);
  if (previous) {
    const old = verifyEnvelope(previous.bytes, config);
    if (old.channel !== payload.channel || old.sequence >= payload.sequence) throw new Error('Publication sequence must exceed current remote sequence');
    if (!previous.etag) throw new Error('Remote discovery lacks an ETag; refusing unsafe publication');
  }
  const archiveBytes = await readFile(archivePath);
  if (archiveBytes.length !== payload.archive.bytes || sha256(archiveBytes) !== payload.archive.sha256) throw new Error('Archive changed after verification');
  const bundle = archiveKey(payload);
  const release = releaseKey(payload);
  await immutable(store, bundle, archiveBytes, 'application/zip');
  assertSame(await publicRead(bundle, payload.archive.bytes), archiveBytes, 'Public archive');
  await immutable(store, release, envelopeBytes, 'application/json');
  assertSame(await publicRead(release, LIMITS.envelope), envelopeBytes, 'Public signed release');

  // Check again after slow object uploads; the conditional write also closes the remaining race.
  const current = await store.get(pointer, LIMITS.envelope);
  if (current) {
    const latest = verifyEnvelope(current.bytes, config);
    if (latest.sequence >= payload.sequence) throw new Error('Newer release appeared during publication');
  }
  if (Boolean(current) !== Boolean(previous) || current?.etag !== previous?.etag ||
      (current && !current.bytes.equals(previous.bytes))) throw new Error('Discovery changed during publication');
  await store.put(pointer, envelopeBytes, {contentType: 'application/json', cacheControl: 'no-store',
    ...(previous ? {ifMatch: previous.etag} : {ifNoneMatch: '*'})});
  // Failure here means the write may already be live. Never try to undo it with an older sequence.
  assertSame((await store.get(pointer, LIMITS.envelope))?.bytes, envelopeBytes, 'Published discovery');
  const publicBytes = await publicRead(pointer, LIMITS.envelope);
  verifyEnvelope(publicBytes, config);
  assertSame(publicBytes, envelopeBytes, 'Public discovery (write may already be live; inspect before retrying)');
  return payload;
}

/** Republish an authenticated earlier artifact under a new sequence without rebuilding its bytes. */
export async function republishRelease({config, channel, priorSequence, sequence, privateKey, store, publicRead}) {
  if (!['preview', 'stable'].includes(channel) || !Number.isSafeInteger(priorSequence) || priorSequence <= 0) throw new Error('Invalid previous release selection');
  const previous = await store.get(`android/releases/${channel}/${priorSequence}.json`, LIMITS.envelope);
  if (!previous) throw new Error('Archived release does not exist');
  const payload = verifyEnvelope(previous.bytes, config);
  if (payload.channel !== channel || payload.sequence !== priorSequence) throw new Error('Archived release identity mismatch');
  const archive = await store.get(archiveKey(payload), payload.archive.bytes);
  if (!archive) throw new Error('Archived bundle does not exist');
  const temporary = await mkdtemp(path.join(tmpdir(), 'shiori-ota-rollback-'));
  try {
    const archivePath = path.join(temporary, 'bundle.zip');
    await writeFile(archivePath, archive.bytes);
    const info = verifyArchive(archivePath, config, payload);
    const envelopeBytes = sealEnvelope({config, archive: info, channel, sequence, privateKey});
    return await publishRelease({config, archivePath, envelopeBytes, store, publicRead});
  } finally { await rm(temporary, {recursive: true, force: true}); }
}
