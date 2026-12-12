# Tauri releases

Add `ci.json` beside `package.json`. Configure `setup-js` with Bun. It exposes `TAURI_CI` from the same pinned revision. For local checks point that variable at this directory and run from the app root.

```json
{"schema":1,"tauri":{"version":"channels","url":"https://downloads.example.invalid"}}
```

`channels` plans alpha, beta and stable from conventional commits starting at 1.0.0. `manual` requires a version above the current package, groups prereleases under beta and limits notes to product changes. Set `notes` to bundle the notes as JSON or `downloads` to `available` to allow missing optional installers. The Cargo package and URL slug default to the package name. Override with `slug`.

Use `bun "$TAURI_CI/version.mjs" plan` to preview automatic versions. Run `validate`, `notes` and `prepare` before packaging. `stage` requires a fresh output directory and signed macOS arm64 and Windows x64 artifacts. `body` adds download links. Only `publish` uploads files, using the supplied credentials and writing the channel manifest last.
