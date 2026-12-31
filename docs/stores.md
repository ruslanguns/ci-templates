[← Distribution](distribution.md) / [Actions](actions.md)

# From a signed release to a store

For an existing listing, publish once and submit the same version to each destination. Store reviews happen independently.

```mermaid
flowchart LR
  Z[Three verified ZIPs] --> G[Sign checksums]
  G --> D[Compare downloaded draft files]
  D -->|Explicit publication| R[GitHub release]
  R --> V[Verify signer, tag and ZIPs]
  V --> C[Chrome Web Store]
  V --> F[Firefox + source]
  V --> S[Mac app + App Store Connect]
```

[release-extension](../release-extension/action.yml) expects `bundle/checksums.txt` and three ZIPs named `PREFIX-vVERSION-BROWSER.zip` for chrome, firefox and safari. Run it in a protected job after the candidate and budget checks. Pass the primary signing fingerprint, release notes, private key and optional passphrase. It stops at a draft unless `publish` is true.

## Verify before submitting

Use [publish-extension](../publish-extension/action.yml) from a checkout with tags, Node 24, Python 3.10+, GPG and GitHub CLI. Pin the action to the reviewed commit. Provide the armored public key as `EXTENSION_PUBLIC_KEY` or import it locally. Keep the primary fingerprint pinned separately.

```yaml
- uses: example/ci-templates/publish-extension@REVIEWED_SHA
  with:
    store: firefox
    version: '1.2.3'
    prefix: sample
    fingerprint: 'REPLACE_WITH_PRIMARY_FINGERPRINT'
  env:
    EXTENSION_PUBLIC_KEY: ${{ secrets.EXTENSION_PUBLIC_KEY }}
```

- `verify` downloads and validates the GitHub release. No store credentials needed.
- `status` only reads the chosen store. Run on demand after review.
- `submit` requires `CONFIRM_VERSION` equal to the exact version. On Actions, use a first manual dispatch on main. The release target must match its tag's commit. Review any blocked or ambiguous response before retrying only that destination.

## Credentials and tools

Use separate protected environments. Never expose publishing credentials to pull requests.

| Store | Setup |
| --- | --- |
| [Chrome](https://developer.chrome.com/docs/webstore/api) | Set `CHROME_PUBLISHER_ID` and `CHROME_EXTENSION_ID`. Use `CHROME_SERVICE_ACCOUNT_JSON` for submission or status. For status alone, see below. |
| [Firefox](https://mozilla.github.io/addons-server/topics/api/addons.html) | Set `AMO_ISSUER`, `AMO_SECRET` and `FIREFOX_ADDON_ID`. The source ZIP comes from the release tag. Include reproducible build instructions and the lockfile in Git. |
| [Safari](https://docs.fastlane.tools/actions/deliver/) | On a trusted Mac use Xcode, the existing app and extension IDs, automatic signing, installer certificates and fastlane. Set `SAFARI_APP_NAME`, `SAFARI_BUNDLE_ID`, `APPLE_TEAM_ID` and `ASC_KEY_PATH` pointing to an absolute [fastlane API key JSON](https://docs.fastlane.tools/app-store-connect-api/). Existing App Store metadata must be ready for review. |

For Chrome `status`, pass a short-lived `CHROME_ACCESS_TOKEN` with the [chromewebstore.readonly scope](https://developer.chrome.com/docs/webstore/api/reference/rest/v2/publishers.items/fetchStatus) instead of JSON. The action checks the item ID with one request. Empty tokens, mixed credentials and failed lookups stop the job. Omit the token variable entirely for other modes or JSON authentication.

For Chrome `submit` on GitHub Actions, a protected job can supply a separate `CHROME_SUBMISSION_TOKEN` scoped to `https://www.googleapis.com/auth/chromewebstore`. Use a short lifetime and omit both other credentials. Only the first manual dispatch on main with the confirmed version is accepted. Signature and package checks still run before contacting the store.

If upload succeeded but review submission failed, check the exact draft in the Chrome dashboard first. The status API cannot verify draft contents. Only for that confirmed draft, set `CHROME_CONFIRMED_DRAFT` to its version with the temporary submission token. This skips upload and requests review. Leave it empty for a new upload.

For local use run `node ../ci-templates/publish-extension/run.mjs` from the app with `GITHUB_REPOSITORY=owner/repo`, `STORE`, `VERSION`, `PREFIX`, `FINGERPRINT` and `MODE`. Safari packages the validated extension, checks the signed installer and submits with automatic release after approval. The default `verify` checks the ZIP only. A successful submission is distinct from a live listing.

Before publication, run `bash publish-extension/safari.sh export "$PWD/app-safari.zip" 1.2.3 "$PWD/app.pkg"` on the configured Mac. Set the app name, bundle ID and team above. Override `SAFARI_EXTENSION_ID` if the extension suffix differs from `.Extension`. This checks both signed bundles and the installer without fastlane or an upload. Use a new output path.

Xcode uses its local account by default. On a trusted Mac, set `SAFARI_XCODE_AUTH=api` and `ASC_KEY_PATH` to an absolute fastlane distribution key JSON path for API provisioning. Xcode can update signing assets. It still needs signing identities or cloud signing permission. The temporary private key is removed after each invocation. Keep administrative keys out of this flow.

For local Safari `status`, set `ASC_PASS_PREFIX` instead of `ASC_KEY_PATH`. The process reads `issuer-id`, `distribution/key-id` and `distribution/private-key` under that password-store prefix in memory. An existing version such as `1.0` may return `draft`. A different open draft returns `blocked`. Resolve the listing before submitting. Pass access is disabled on Actions and for submissions.

## Localized listings

Run `store-listing` with `version` and `chrome: dist/chrome` after packaging. It checks every packaged locale, permission explanation, icon and 1280 × 800 PNG, then adds Chrome dashboard copy to the job summary. The default directory is `store`. Run the same check locally with `node ../ci-templates/publish-extension/listing.mjs store 1.2.3 dist/chrome`.

Set `STORE_LISTING_DIR=store` on delivery to opt in. Only `submit` writes metadata. Firefox syncs translations, notes and missing gallery entries. Existing images are identified by their translated captions. Review replacements manually. Safari uses localized fastlane files and leaves native screenshots untouched. Set `SAFARI_USE_EXTENSION_ICON=true` to populate all ten Mac icon slots from the largest packaged icon. Prefer a 1024 px source.

The directory contains `listing.json` with version, name, HTTPS homepage, support and privacy URLs, screen names and locales. Each locale supplies a folder, subtitle, summary, keywords, notes, paragraphs, captions and permission explanations. Paragraphs accept a string or `{"default":"…","safari":"…"}`. Place PNGs in `screenshots/<folder>/<screen>.png`.

On an existing Mac test runner, pass `version`, `safari: dist/safari` and `project` instead of `chrome` after generating the Xcode project. This exercises the same catalog step before the unsigned build.
