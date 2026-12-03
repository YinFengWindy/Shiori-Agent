# Onboarding QA

Run from the repository root after `pnpm build`. Start the renderer separately:

```powershell
pnpm --filter shiori-desktop exec vite --config renderer/vite.config.ts --host 127.0.0.1 --port 5187 --strictPort
```

Then run the isolated Electron smoke:

```powershell
pnpm desktop:test:onboarding
```

`pnpm desktop:test:onboarding:electron` remains an alias for the same script;
there is no separate simulated bridge. Set `SHIORI_QA_URL` to another renderer
URL when needed.

The guide is 吟风's ADV: the script clicks through 「继续对话」 until each step's
card appears. It checks skip/reload, application relaunch, model registration
through the explicit credential control, avatar import, role creation,
workspace entry and completed restart.

The smoke uses the real preload, IPC, project `.venv` Python bridge, shared
settings transactions, role storage and local asset transport. Only the native
file dialog result is substituted. Home, user-data and workspace paths are
fixed beneath the run's `.test-tmp-root/onboarding-qa/electron-run-*` directory,
including when the parent environment defines a desktop workspace. The bootstrap
sets Electron's home before importing the application.

The test model uses a dummy key and a closed loopback port. The script does not
test a provider connection or send a chat request. Manual layout, phone behavior
and failure-recovery acceptance remain separate from this smoke.

Screenshots and isolated runtime data remain under `.test-tmp-root/onboarding-qa`
for inspection. The script closes the application processes it launches.
