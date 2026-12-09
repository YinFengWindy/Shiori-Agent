This public-key-only fixture was produced on 2026-12-09 by the actual Node publisher CLI:

```text
node scripts/android-ota/cli.mjs seal --config config.json --archive bundle.zip --channel preview --sequence 1796817600000 --private-key-file test-private.pem --out release.json
```

The RSA-3072 signing key was generated for this test only. No private key is committed. `OtaManifestTest` verifies the exact signed envelope with the pinned test public key, then validates and reads the actual ZIP. Production APK configuration never includes this identity.
