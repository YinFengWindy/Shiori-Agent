import {createHash, createPrivateKey, createPublicKey, sign, verify, constants} from 'node:crypto';
import {readFile} from 'node:fs/promises';

export const LIMITS = Object.freeze({envelope: 64 * 1024, archive: 64 * 1024 * 1024});
const SHA = /^[a-f0-9]{64}$/;
const REVISION = /^[a-f0-9]{40}$/;
const KEY_ID = /^[A-Za-z0-9_-]{1,80}$/;
const PAYLOAD_KEYS = ['schema', 'appId', 'channel', 'runtime', 'clientApi', 'storageEpoch', 'minApkVersionCode', 'sequence', 'sourceRevision', 'issuedAt', 'archive'];

/** Reject missing and additional protocol fields instead of silently reinterpreting them. */
export function exactFields(value, keys, label) {
  if (!value || Array.isArray(value) || typeof value !== 'object' ||
      Object.keys(value).sort().join(',') !== [...keys].sort().join(',')) throw new Error(`Invalid ${label} fields`);
}
function positive(value) { return Number.isSafeInteger(value) && value > 0; }
/** Hash immutable bytes rather than a parsed or reserialized representation. */
export function sha256(bytes) { return createHash('sha256').update(bytes).digest('hex'); }
function base64url(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('Invalid unpadded base64url');
  const decoded = Buffer.from(value, 'base64url');
  if (decoded.toString('base64url') !== value) throw new Error('Noncanonical base64url');
  return decoded;
}
function publicKey(config) {
  const key = createPublicKey({key: Buffer.from(config.publicKey, 'base64'), format: 'der', type: 'spki'});
  if (key.asymmetricKeyType !== 'rsa' || key.asymmetricKeyDetails?.modulusLength !== 3072) throw new Error('OTA requires an RSA-3072 key');
  return key;
}
/** Read the APK's checked-in trust root; no production test-key fallback exists. */
export async function loadConfig(file) {
  const config = JSON.parse(await readFile(file, 'utf8'));
  exactFields(config, ['schema', 'baseUrl', 'runtime', 'clientApi', 'storageEpoch', 'minApkVersionCode', 'keyId', 'publicKey'], 'config');
  const url = new URL(config.baseUrl);
  if (config.schema !== 1 || url.protocol !== 'https:' || url.origin !== config.baseUrl || !KEY_ID.test(config.keyId) ||
      !['runtime', 'clientApi', 'storageEpoch', 'minApkVersionCode'].every(field => positive(config[field]))) throw new Error('Invalid OTA config');
  publicKey(config);
  return config;
}
/** Validate the exact native/API/storage lane before selecting any archive. */
export function validatePayload(value, config) {
  exactFields(value, PAYLOAD_KEYS, 'payload');
  exactFields(value.archive, ['sha256', 'bytes'], 'archive');
  if (value.schema !== 1 || value.appId !== 'online.windchant.shiori' || !['preview', 'stable'].includes(value.channel) ||
      !['runtime', 'clientApi', 'storageEpoch', 'minApkVersionCode'].every(field => value[field] === config[field]) ||
      !positive(value.sequence) || !REVISION.test(value.sourceRevision) ||
      typeof value.issuedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value.issuedAt) ||
      new Date(value.issuedAt).toISOString() !== value.issuedAt || !SHA.test(value.archive.sha256) ||
      !positive(value.archive.bytes) || value.archive.bytes > LIMITS.archive) throw new Error('Invalid OTA payload or compatibility lane');
  return value;
}
function signedBytes(keyId, payload) { return Buffer.concat([Buffer.from(`shiori.android.ota.v1\n${keyId}\n`, 'utf8'), payload]); }
/** Verify the original payload bytes before parsing their JSON. */
export function verifyEnvelope(bytes, config) {
  if (bytes.length > LIMITS.envelope) throw new Error('OTA envelope too large');
  const envelope = JSON.parse(Buffer.from(bytes).toString('utf8'));
  exactFields(envelope, ['schema', 'keyId', 'payload', 'signature'], 'envelope');
  if (envelope.schema !== 1 || envelope.keyId !== config.keyId) throw new Error('Unknown OTA signing identity');
  const payloadBytes = base64url(envelope.payload);
  const signature = base64url(envelope.signature);
  if (!verify('sha256', signedBytes(envelope.keyId, payloadBytes), {key: publicKey(config), padding: constants.RSA_PKCS1_PADDING}, signature)) throw new Error('Invalid OTA signature');
  return validatePayload(JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(payloadBytes)), config);
}
/** Seal verified archive metadata with the same signing identity compiled into the APK. */
export function sealEnvelope({config, archive, channel, sequence = Date.now(), issuedAt = new Date().toISOString(), privateKey}) {
  const key = createPrivateKey(privateKey);
  const derived = createPublicKey(key).export({format: 'der', type: 'spki'}).toString('base64');
  if (derived !== config.publicKey) throw new Error('Private signing key does not match APK trust root');
  const payload = validatePayload({schema: 1, appId: 'online.windchant.shiori', channel,
    runtime: config.runtime, clientApi: config.clientApi, storageEpoch: config.storageEpoch,
    minApkVersionCode: config.minApkVersionCode, sequence, sourceRevision: archive.bundleInfo.sourceRevision,
    issuedAt, archive: {sha256: archive.sha256, bytes: archive.bytes}}, config);
  const payloadBytes = Buffer.from(JSON.stringify(payload), 'utf8');
  const signature = sign('sha256', signedBytes(config.keyId, payloadBytes), {key, padding: constants.RSA_PKCS1_PADDING});
  const bytes = Buffer.from(JSON.stringify({schema: 1, keyId: config.keyId,
    payload: payloadBytes.toString('base64url'), signature: signature.toString('base64url')}) + '\n');
  verifyEnvelope(bytes, config);
  return bytes;
}
/** Keep release discovery isolated by channel and the exact compatibility lane. */
export function discoveryKey(config, channel) {
  if (!['preview', 'stable'].includes(channel)) throw new Error('Invalid OTA channel');
  return `android/${channel}/runtime-${config.runtime}/api-${config.clientApi}/storage-${config.storageEpoch}/latest.json`;
}
/** An archive's key never changes when its existing bytes are republished. */
export function archiveKey(payload) { return `android/bundles/${payload.archive.sha256}.zip`; }
/** Retain signed releases for audited rollback to an earlier verified artifact. */
export function releaseKey(payload) { return `android/releases/${payload.channel}/${payload.sequence}.json`; }
