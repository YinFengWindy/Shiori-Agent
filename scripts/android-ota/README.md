# Android web OTA publishing

The APK trust root and exact runtime/API/storage lane live in `apps/android/ota.json`.
The publisher packages the complete embedded-client tree, including licenses and
`bundle-info.json`. ZIP entries are verified without extracting them. Python is
the repository `.venv` interpreter; `SHIORI_OTA_PYTHON` can name another explicit
repository environment. ZIP output is deterministic for the same source bytes.

```powershell
node scripts/android-ota/cli.mjs build --out D:/DevTemp/android-ota
node scripts/android-ota/cli.mjs seal --archive D:/DevTemp/android-ota/bundle.zip --channel preview --out D:/DevTemp/android-ota/release.json
node scripts/android-ota/cli.mjs verify --archive D:/DevTemp/android-ota/bundle.zip --envelope D:/DevTemp/android-ota/release.json
node scripts/android-ota/cli.mjs publish --archive D:/DevTemp/android-ota/bundle.zip --envelope D:/DevTemp/android-ota/release.json
```

`seal` uses the PEM in `ANDROID_OTA_PRIVATE_KEY`, or an explicitly supplied
`--private-key-file`. It derives the public key and requires it to match the APK.
The build records the actual Git HEAD. Commit the reviewed source before a release
build so that this revision identifies the shipped source.

R2 uses a bucket-scoped **Object Read & Write** S3 API credential:

| Environment | Value |
| --- | --- |
| `ANDROID_OTA_R2_ACCOUNT_ID` | Cloudflare account ID |
| `ANDROID_OTA_R2_BUCKET` | Public OTA bucket name |
| `ANDROID_OTA_R2_ACCESS_KEY_ID` | R2 S3 access key ID |
| `ANDROID_OTA_R2_SECRET_ACCESS_KEY` | R2 S3 secret access key |
| `ANDROID_OTA_PRIVATE_KEY` | RSA-3072 PKCS#8 PEM; required for signing/rollback |

In GitHub, put account/bucket in repository variables and all three credentials in
repository secrets with these same names. No signing or R2 credentials are used by
the build/test job. The manual workflow permits stable only on `main`; preview
also permits an explicitly dispatched `codex/*` branch. A newly introduced workflow
must exist on the default branch before the normal manual-dispatch UI is available.
Before then, the reviewed CLI supports the same preview publication locally.

Configure the `updates.windchant.online` R2 custom domain. Discovery paths ending
in `latest.json` must bypass CDN cache; the objects also carry `Cache-Control:
no-store`. Hash-addressed ZIPs and archived signed envelopes are immutable and
receive a one-year immutable cache header. No app-instance cookies or credentials
are sent to this origin.

The publisher uploads and reads back the ZIP, then the archived signed release,
including public HTTPS reads. It writes discovery last with `If-Match` or
`If-None-Match: *`, then verifies stored and public discovery bytes. A failure after
the discovery write may mean the update is already live: inspect the public pointer
before retrying. It never tries to undo that write using an older signed sequence.

To roll back, choose an archived release sequence from the same channel/lane:

```powershell
node scripts/android-ota/cli.mjs rollback --channel preview --release-sequence 1796817600000
```

The tool verifies that old envelope and all archived ZIP bytes, signs a fresh
envelope with the current millisecond sequence, and publishes through the same
conditional flow. Explicit `--sequence` is available for controlled testing or a
clock correction; it must be a positive safe integer greater than remote latest.
Do not delete old objects while deployed clients can still reference them.

Focused verification:

```powershell
node --test scripts/android-ota/*.test.mjs
```

The tests sign actual bytes, corrupt ZIP data/CRC, reject unsafe paths and duplicate
entries, and exercise failed/racing publication while preserving the old pointer.
They do not substitute for an Android-device update/rollback check or live R2
configuration verification.
