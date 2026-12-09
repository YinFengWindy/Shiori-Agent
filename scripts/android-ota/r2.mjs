import {S3Client, GetObjectCommand, PutObjectCommand} from '@aws-sdk/client-s3';
import {readBounded} from './publisher.mjs';

function required(env, name) {
  const value = env[name];
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}
/** R2 object-scoped credentials use its S3 endpoint, with real conditional object writes. */
export function createR2Store(env = process.env) {
  const account = required(env, 'ANDROID_OTA_R2_ACCOUNT_ID');
  if (!/^[a-f0-9]{32}$/.test(account)) throw new Error('Invalid R2 account ID');
  const bucket = required(env, 'ANDROID_OTA_R2_BUCKET');
  const client = new S3Client({region: 'auto', endpoint: `https://${account}.r2.cloudflarestorage.com`,
    credentials: {accessKeyId: required(env, 'ANDROID_OTA_R2_ACCESS_KEY_ID'), secretAccessKey: required(env, 'ANDROID_OTA_R2_SECRET_ACCESS_KEY')},
    requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED', maxAttempts: 3});
  return {
    async get(key, limit) {
      try {
        const response = await client.send(new GetObjectCommand({Bucket: bucket, Key: key}), {abortSignal: AbortSignal.timeout(120000)});
        if (response.ContentLength > limit) { response.Body?.destroy?.(); throw new Error('R2 object exceeds download budget'); }
        return {bytes: await readBounded(response.Body, limit), etag: response.ETag};
      } catch (error) {
        if (error.name === 'NoSuchKey' || error.$metadata?.httpStatusCode === 404) return null;
        throw error;
      }
    },
    async put(key, bytes, {contentType, cacheControl, ifMatch, ifNoneMatch}) {
      try {
        await client.send(new PutObjectCommand({Bucket: bucket, Key: key, Body: bytes,
          ContentType: contentType, CacheControl: cacheControl, IfMatch: ifMatch, IfNoneMatch: ifNoneMatch}),
        {abortSignal: AbortSignal.timeout(120000)});
      } catch (error) {
        if (error.$metadata?.httpStatusCode === 412 || error.name === 'PreconditionFailed') error.preconditionFailed = true;
        throw error;
      }
    },
    close() { client.destroy(); },
  };
}
