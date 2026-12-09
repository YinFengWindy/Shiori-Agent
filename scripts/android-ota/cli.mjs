import {execFileSync} from 'node:child_process';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {ROOT, runArchiveTool, verifyArchive} from './archive.mjs';
import {loadConfig, sealEnvelope, verifyEnvelope} from './protocol.mjs';
import {publishRelease, republishRelease} from './publisher.mjs';

const {positionals, values} = parseArgs({allowPositionals: true, options: {
  config: {type: 'string', default: path.join(ROOT, 'apps/android/ota.json')},
  archive: {type: 'string'}, envelope: {type: 'string'}, out: {type: 'string'},
  channel: {type: 'string'}, sequence: {type: 'string'}, 'release-sequence': {type: 'string'},
  'private-key-file': {type: 'string'},
}});
function option(name) { if (!values[name]) throw new Error(`Required --${name}`); return values[name]; }
function sequence(name) {
  const raw = values[name];
  if (raw === undefined) return undefined;
  if (!/^[1-9][0-9]*$/.test(raw) || !Number.isSafeInteger(Number(raw))) throw new Error(`Invalid --${name}`);
  return Number(raw);
}
async function privateKey() {
  const key = values['private-key-file'] ? await readFile(values['private-key-file'], 'utf8') : process.env.ANDROID_OTA_PRIVATE_KEY;
  if (!key) throw new Error('Set ANDROID_OTA_PRIVATE_KEY or --private-key-file');
  return key;
}
async function main() {
  if (positionals.length !== 1) throw new Error('Usage: cli.mjs build|seal|verify|publish|rollback [options]');
  const config = await loadConfig(values.config);
  const command = positionals[0];
  if (command === 'build') {
    const output = path.resolve(option('out'));
    await mkdir(output, {recursive: true});
    execFileSync(process.execPath, [path.join(ROOT, 'scripts/build_android_client.mjs')], {cwd: ROOT, stdio: 'inherit'});
    const file = path.join(output, 'bundle.zip');
    runArchiveTool(['pack', '--source', path.join(ROOT, 'apps/android/app/src/main/assets/client'), '--output', file]);
    console.log(JSON.stringify(verifyArchive(file, config)));
    return;
  }
  if (command === 'seal') {
    const archive = verifyArchive(path.resolve(option('archive')), config);
    const bytes = sealEnvelope({config, archive, channel: option('channel'), sequence: sequence('sequence'), privateKey: await privateKey()});
    await writeFile(option('out'), bytes);
    console.log(JSON.stringify(verifyEnvelope(bytes, config)));
    return;
  }
  if (command === 'verify') {
    const payload = verifyEnvelope(await readFile(option('envelope')), config);
    verifyArchive(path.resolve(option('archive')), config, payload);
    console.log(JSON.stringify(payload));
    return;
  }
  if (!['publish', 'rollback'].includes(command)) throw new Error(`Unknown command: ${command}`);
  const {createR2Store} = await import('./r2.mjs');
  const store = createR2Store();
  try {
    let payload;
    if (command === 'publish') {
      payload = await publishRelease({config, archivePath: path.resolve(option('archive')),
        envelopeBytes: await readFile(option('envelope')), store});
    } else {
      const priorSequence = sequence('release-sequence');
      if (!priorSequence) throw new Error('Required --release-sequence');
      payload = await republishRelease({config, channel: option('channel'), priorSequence,
        sequence: sequence('sequence'), privateKey: await privateKey(), store});
    }
    console.log(JSON.stringify({published: true, ...payload}));
  } finally {
    store.close();
  }
}
main().catch(error => { console.error(`Android OTA: ${error.message}`); process.exitCode = 1; });
