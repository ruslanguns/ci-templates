[← Workflows](../README.md#choose-a-workflow) / [Action reference](actions.md)

# Desktop releases

Build in the product workflow. Keep signing inside a protected environment. Replace the example owner and version in each snippet with a reviewed repository and full commit SHA.

```mermaid
flowchart TD
  A["Prepare version and notes"] --> B["Build Windows MSI"]
  A --> C["Build macOS PKG"]
  B --> D["Sign on Windows"]
  C --> E["Sign and notarize on macOS"]
  D --> F["Verify each on its native OS"]
  E --> F
  F --> G["Check files and SHA256SUMS"]
  G --> H["Approve distribution"]
```

## Native signing and verification

`sign-native` accepts a reviewed workspace-relative `.ps1` (Windows) or `.sh` (macOS) adapter. The action supplies a temporary decoded signing file (`SIGN_FILE`) when present, runs the adapter without a shell, and removes the temporary directory in all cases. Keep the certificate in a protected environment secret. The Windows adapter must read its path from `SIGN_FILE`.

```yaml
- uses: example/ci-templates/sign-native@v1.0.0
  env:
    SIGN_FILE_BASE64: ${{ secrets.WINDOWS_PFX_BASE64 }}
  with:
    script: scripts/sign.ps1

- uses: example/ci-templates/verify-native@v1.0.0
  with:
    path: dist/App_1.2.3_x64_en-US.msi
```

`verify-native` accepts a workspace-relative installer path, or a wildcard only in its final component. On Windows it requires `.msi` and runs `signtool.exe verify /pa /all /tw`; on macOS it requires `.pkg`, optionally checks the outer package signature, expands it, then runs `codesign --verify --deep --strict` and `spctl --assess`. A successful action prints, for example:

```text
Verified native installer: dist/App_1.2.3_x64_en-US.msi
```

Capture the action log, installer path, source revision, signing identity/receipt supplied by the platform and verifier result in release evidence. Verification on Linux is expected to fail because native verification requires Windows or macOS; do not treat a successful build as signature proof.

## Release manifest evidence

After verification, put only the intended flat release files and a GNU-compatible `SHA256SUMS` in a download directory. `release-manifest` performs an offline check: it requires the exact `expected-files` set, rejects missing/extra/nested/path-traversal/symlink entries and checksum mismatches, then hashes each file locally.

```yaml
- uses: example/ci-templates/release-manifest@v1.0.0
  with:
    directory: downloads
    expected-files: |
      App_1.2.3.pkg
      App_1.2.3_x64_en-US.msi
      App_1.2.3.sig
```

The manifest itself is not part of `expected-files`; every other directory entry must be listed. Keep the verifier output, `SHA256SUMS`, exact file list, installer signatures and tested source SHA together as the handoff receipt.

## Tauri manual and channel flows

Add `ci.json` beside `package.json`, configure `setup-js` with Bun, and use the pinned `TAURI_CI` directory from that action. The profile is either `manual` or `channels`; it can set `notes` to a bundled JSON file, `downloads: "available"` for optional installers, and `slug` to override the package name.

```json
{"schema":1,"tauri":{"version":"manual","notes":"bundled.json","downloads":"available","url":"https://downloads.example.invalid"}}
```

```mermaid
flowchart TD
  A["Manual version"] --> C["Validate commit and tag"]
  B["Plan alpha, beta or stable"] --> C
  C --> D["Prepare notes and metadata"]
  D --> E["Build signed updater files"]
  E --> F["Stage versioned downloads"]
  F --> G["Generate release links"]
  G --> H["After approval, upload files then latest.json"]
```

For a manual release, use a disposable clean checkout at the tip of `origin/main`. Replace the previous tag and next version. The preparation step edits project files.

```sh
export TAURI_CI="$PWD/../ci-templates/tauri"
bun "$TAURI_CI/validate.mjs" 1.2.3
bun "$TAURI_CI/notes.mjs" v1.0.0 HEAD > notes.md
bun "$TAURI_CI/prepare.mjs" 1.2.3 notes.md
# Build and sign the macOS and Windows artifacts in dist/ before continuing.
bun "$TAURI_CI/stage.mjs" 1.2.3 dist notes.md publication
bun "$TAURI_CI/body.mjs" 1.2.3 dist notes.md body.md
```

`prepare` synchronizes package, Cargo and Tauri versions and requires non-empty notes for a release. `stage` requires a fresh output directory and signed macOS arm64 and Windows x64 updater artifacts; it writes `<slug>/<channel>/<version>/` plus `<slug>/<channel>/latest.json`. `body` creates download links and rejects missing direct-distribution installers unless optional downloads are enabled. `publish.mjs` is the only upload step and should be invoked only by the consumer's reviewed release procedure.

To preview channel versions, set `tauri.version` to `channels` and use the same `TAURI_CI` directory.

```sh
bun "$TAURI_CI/version.mjs" plan
# alpha: ...
# beta: ...
# stable: ...
```

Automatic planning starts at `1.0.0`, maps `feat` to minor and `fix`/`perf`/`refactor`/`revert` to patch, and routes prereleases to alpha or beta. A plan with no releasable commits reports `no release`. it is not a release authorization. With a `workflow` path set in `ci.json`, the repository CLI can preview the wider workflow with `node ../ci-templates/cli/ci.mjs release --dry-run`.
