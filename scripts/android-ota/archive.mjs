import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {exactFields} from './protocol.mjs';

export const ROOT = fileURLToPath(new URL('../..', import.meta.url));
/** Always use an explicit repository environment, never PATH's Python interpreter. */
export function runArchiveTool(args) {
  const python = process.env.SHIORI_OTA_PYTHON || path.join(ROOT, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  return JSON.parse(execFileSync(python, [fileURLToPath(new URL('./archive.py', import.meta.url)), ...args],
    {encoding: 'utf8', maxBuffer: 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe']}));
}
/** Embedded and downloaded bundles describe the same exact web/native contract. */
export function validateBundleInfo(info, config) {
  exactFields(info, ['schema', 'runtime', 'clientApi', 'storageEpoch', 'sourceRevision'], 'bundle metadata');
  if (info.schema !== 1 || !['runtime', 'clientApi', 'storageEpoch'].every(field => info[field] === config[field]) ||
      !/^[a-f0-9]{40}$/.test(info.sourceRevision)) throw new Error('Bundle metadata does not match APK lane');
}
/** Read every ZIP entry (including CRC) and compare the signed identity to actual bytes. */
export function verifyArchive(file, config, payload) {
  const result = runArchiveTool(['verify', '--archive', file]);
  validateBundleInfo(result.bundleInfo, config);
  if (payload && (payload.archive.sha256 !== result.sha256 || payload.archive.bytes !== result.bytes ||
      payload.sourceRevision !== result.bundleInfo.sourceRevision)) throw new Error('Archive does not match signed release');
  return result;
}
