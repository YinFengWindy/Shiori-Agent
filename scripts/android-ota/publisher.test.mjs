import assert from 'node:assert/strict';
import {after, test} from 'node:test';
import {generateKeyPairSync} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {runArchiveTool, verifyArchive, ROOT} from './archive.mjs';
import {archiveKey, discoveryKey, loadConfig, releaseKey, sealEnvelope, verifyEnvelope, sha256} from './protocol.mjs';
import {publishRelease, republishRelease} from './publisher.mjs';

const {privateKey, publicKey} = generateKeyPairSync('rsa', {modulusLength: 3072});
const signingKey = privateKey.export({type: 'pkcs8', format: 'pem'});
const lane = await loadConfig(path.join(ROOT, 'apps/android/ota.json'));
const config = {...lane, baseUrl: 'https://updates.example.test', keyId: 'test-only',
  publicKey: publicKey.export({type: 'spki', format: 'der'}).toString('base64')};
const scratch = await mkdtemp(path.join(tmpdir(), 'shiori-ota-test-'));
after(() => rm(scratch, {recursive: true, force: true}));
const source = path.join(scratch, 'source');
await mkdir(source);
const bundleInfo = {schema: 1, runtime: lane.runtime, clientApi: lane.clientApi, storageEpoch: lane.storageEpoch, sourceRevision: 'a'.repeat(40)};
await writeFile(path.join(source, 'index.html'), '<!doctype html><title>Real archive</title>');
await writeFile(path.join(source, 'bundle-info.json'), JSON.stringify(bundleInfo));
const archivePath = path.join(scratch, 'bundle.zip');
runArchiveTool(['pack', '--source', source, '--output', archivePath]);
const archive = verifyArchive(archivePath, config);
const seal = (sequence, overrides = {}) => sealEnvelope({config, archive, channel: 'preview', sequence, privateKey: signingKey, ...overrides});
const pointer = discoveryKey(config, 'preview');

function memoryStore(initial) {
  const objects = new Map(initial ? [[pointer, Buffer.from(initial)]] : []);
  const writes = [];
  const store = {
    objects, writes,
    async get(key, limit) {
      const bytes = objects.get(key);
      if (!bytes) return null;
      if (bytes.length > limit) throw new Error('Read budget exceeded');
      return {bytes: Buffer.from(bytes), etag: sha256(bytes)};
    },
    async put(key, bytes, options) {
      const previous = objects.get(key);
      if ((options.ifNoneMatch === '*' && previous) || (options.ifMatch && (!previous || options.ifMatch !== sha256(previous)))) {
        throw Object.assign(new Error('Conditional write rejected'), {preconditionFailed: true});
      }
      writes.push(key);
      objects.set(key, Buffer.from(bytes));
    },
    async publicRead(key) {
      const bytes = objects.get(key);
      if (!bytes) throw new Error('Public object missing');
      return Buffer.from(bytes);
    },
  };
  return store;
}

test('actual RSA payload bytes bind archive contents and compatibility lane', async () => {
  const bytes = seal(100);
  const payload = verifyEnvelope(bytes, config);
  assert.deepEqual(verifyArchive(archivePath, config, payload), archive);
  const envelope = JSON.parse(bytes);
  const tampered = JSON.parse(Buffer.from(envelope.payload, 'base64url'));
  tampered.archive.sha256 = '0'.repeat(64);
  envelope.payload = Buffer.from(JSON.stringify(tampered)).toString('base64url');
  assert.throws(() => verifyEnvelope(Buffer.from(JSON.stringify(envelope)), config), /signature/);
  assert.throws(() => verifyEnvelope(bytes, {...config, clientApi: lane.clientApi - 1}), /lane/);
  assert.throws(() => verifyEnvelope(bytes, {...config, keyId: 'unknown'}), /identity/);
  const bad = path.join(scratch, 'broken.zip');
  const content = await readFile(archivePath);
  content[35] ^= 255;
  await writeFile(bad, content);
  assert.throws(() => verifyArchive(bad, config, payload));
});

test('ZIP validation rejects traversal, duplicates and CRC corruption before sealing', async () => {
  const python = process.env.SHIORI_OTA_PYTHON || path.join(ROOT, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  const badZip = path.join(scratch, 'unsafe.zip');
  for (const mode of ['traversal', 'duplicate', 'crc']) {
    execFileSync(python, ['-c', [
      'import json,sys,zipfile',
      'p,mode,metadata=sys.argv[1:]',
      'with zipfile.ZipFile(p,"w",compression=zipfile.ZIP_STORED) as z:',
      ' z.writestr("index.html",b"distinct-payload-for-crc")',
      ' z.writestr("bundle-info.json",metadata)',
      ' if mode=="traversal": z.writestr("../escape",b"bad")',
      ' if mode=="duplicate": z.writestr("index.html",b"bad")',
      'if mode=="crc":',
      ' data=open(p,"rb").read().replace(b"distinct-payload-for-crc",b"distinct-payload-for-CRC")',
      ' open(p,"wb").write(data)',
    ].join('\n'), badZip, mode, JSON.stringify(bundleInfo)], {stdio: ['ignore', 'pipe', 'pipe']});
    assert.throws(() => verifyArchive(badZip, config), /Unsafe ZIP|Duplicate ZIP|CRC/);
  }
});

test('immutable archive and signed release become public before the sole discovery write', async () => {
  const store = memoryStore();
  const bytes = seal(200);
  const payload = await publishRelease({config, archivePath, envelopeBytes: bytes, store, publicRead: store.publicRead});
  assert.deepEqual(store.writes, [archiveKey(payload), releaseKey(payload), pointer]);
  assert.deepEqual(verifyEnvelope(store.objects.get(pointer), config), payload);
});

test('failed public readback preserves the previous discovery bytes', async () => {
  const previous = seal(100);
  const store = memoryStore(previous);
  await assert.rejects(publishRelease({config, archivePath, envelopeBytes: seal(200), store,
    publicRead: async () => Buffer.from('corrupt public response')}), /Public archive/);
  assert.deepEqual(store.objects.get(pointer), previous);
  assert.equal(store.writes.includes(pointer), false);
});

test('a racing publisher cannot overwrite a newer pointer at the conditional write', async () => {
  const store = memoryStore(seal(100));
  const newer = seal(300);
  const put = store.put;
  store.put = async (key, bytes, options) => {
    if (key === pointer) store.objects.set(pointer, newer);
    return put(key, bytes, options);
  };
  await assert.rejects(publishRelease({config, archivePath, envelopeBytes: seal(200), store, publicRead: store.publicRead}), /Conditional/);
  assert.deepEqual(store.objects.get(pointer), newer);
});

test('a rollback may reuse verified old bytes only under a higher control sequence', async () => {
  const store = memoryStore();
  const first = seal(100);
  await publishRelease({config, archivePath, envelopeBytes: first, store, publicRead: store.publicRead});
  const newerSource = path.join(scratch, 'newer-source');
  await mkdir(newerSource);
  await writeFile(path.join(newerSource, 'index.html'), '<!doctype html><title>Newer client</title>');
  await writeFile(path.join(newerSource, 'bundle-info.json'), JSON.stringify({...bundleInfo, sourceRevision: 'b'.repeat(40)}));
  const newerPath = path.join(scratch, 'newer.zip');
  runArchiveTool(['pack', '--source', newerSource, '--output', newerPath]);
  const newer = seal(200, {archive: verifyArchive(newerPath, config)});
  await publishRelease({config, archivePath: newerPath, envelopeBytes: newer, store, publicRead: store.publicRead});
  await republishRelease({config, channel: 'preview', priorSequence: 100, sequence: 300,
    privateKey: signingKey, store, publicRead: store.publicRead});
  const rollback = store.objects.get(pointer);
  assert.equal(verifyEnvelope(rollback, config).archive.sha256, verifyEnvelope(first, config).archive.sha256);
  assert.notEqual(verifyEnvelope(rollback, config).archive.sha256, verifyEnvelope(newer, config).archive.sha256);
  assert.equal(verifyEnvelope(store.objects.get(pointer), config).sequence, 300);
  await assert.rejects(publishRelease({config, archivePath, envelopeBytes: first, store, publicRead: store.publicRead}), /sequence/);
});

test('an existing immutable key with different bytes stops publication', async () => {
  const store = memoryStore();
  const bytes = seal(200);
  store.objects.set(archiveKey(verifyEnvelope(bytes, config)), Buffer.from('wrong bytes'));
  await assert.rejects(publishRelease({config, archivePath, envelopeBytes: bytes, store, publicRead: store.publicRead}), /Immutable/);
  assert.equal(store.objects.has(pointer), false);
});
