# Shared CI actions

Pin the CLI and actions to one reviewed commit. Keep credentials and deployment decisions in the consuming repository.

## Local checks

With Node 22.20 or newer, run `npm ci --prefix plan --ignore-scripts --no-audit --no-fund` here. From the consumer checkout run `node ../ci-templates/cli/ci.mjs` with a command below.

| Command | Purpose |
| --- | --- |
| `init` | Create a starter profile in `ci.json` for review |
| `doctor` / `plan` | Check tools and preview affected targets |
| `pr --base origin/main --dry-run` | Preview quick tests. Remove `--dry-run` to run them |
| `check` / `build --candidate` | Run local checks or reuse verified outputs on a clean commit |
| `timings --run ID` | Compare elapsed time, idle gaps and total runner seconds for one attempt |
| `usage` / `release --dry-run` | Compare repository usage with the full release plan |

From a clean template checkout, `node plan/sync.mjs ../app ../other` checks for legacy CI directories, unknown actions and stale pins. Add `--write` to update workflow pins to this commit. Review the diff before pushing.

## Pull requests

[pr-check](pr-check/action.yml) scans the committed tree and optionally lints workflows. Give it a base commit to select `pr.targets` by path. Use the resulting groups to prepare only the necessary tools, then run [pr-tests](pr-tests/action.yml) with the same base. A target with `workspace` includes dependent JS packages.

## Manual releases

1. Require `tested_sha`, `manual_tests` and `covered` before allocating a runner. Serialize releases and restrict signing to main.
2. Run [candidate](candidate/action.yml) and [plan](plan/action.yml) first. Confirm account coverage separately. Set both limits on every [artifact](artifact/action.yml).
3. [Prepare JavaScript and optional Rust tools](setup-js/action.yml), [build images](build-image/action.yml) and [sign installers](sign-native/action.yml) in the consumer's protected environment.
4. Verify [installers](verify-native/README.md), [inventory](evidence/README.md) and [files](release-manifest/README.md). [Publish the tested image](publish-image/README.md) by digest. Preserve incomplete drafts.

Run `bash test.sh` before upgrading. Roll back the pins and consumer policy together. Breaking changes require a new major version and migration instructions.

For native jobs, set `rust` and optional `targets` or `components` on `setup-js`. The planner counts each static `matrix.include` row with literal `os` and `target`. Declare separate Linux commands under `standalone-jobs` only when they have no transfers or dependents. For mixed workflows, `monthly-limits` checks repository minutes and live storage with `actions: read`. Keep duplicate-version checks in the product.

## Profiles

- [Tauri](tauri/README.md) reads `ci.json` and the existing app metadata. Set `install: 'true'` on `setup-js` for a frozen pnpm or Bun install.
- [Multi-platform images](multiarch-image/action.yml) take registry credentials, images and explicit tag rules. Use only after approval.
- [Nix checks](nix-check/action.yml) take a Just recipe and include checkout. No deployment credentials are needed.

## Browser extensions

Use [webextension](webextension/action.yml) on Linux before signing. With Python 3.10+ the same check runs locally.

```sh
python3 webextension/verify.py --version 1.2.3 --max-mib 8 \
  --packages '{"chrome":{"file":"chrome.zip"},"firefox":{"file":"firefox.zip","settings":"gecko"}}'
```

Sign the resulting SHA-256 list and keep the original packages. Native browser tests, store credentials and submission stay with the consumer.
