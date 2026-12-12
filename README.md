![ci-templates — Test what changed. Release what you tested.](docs/cover.svg)

<p align="center">
  <a href="#quick-start"><strong>Quick start</strong></a> ·
  <a href="#choose-a-workflow"><strong>Workflows</strong></a> ·
  <a href="docs/local.md"><strong>CLI</strong></a> ·
  <a href="#help-and-feedback"><strong>Help</strong></a> ·
  <a href="CHANGELOG.md"><strong>v1.0.0</strong></a> ·
  <a href="LICENSE"><strong>MIT</strong></a>
</p>

**ci-templates** is a local CLI and a set of small GitHub Actions for teams sharing a runner budget. Test a change on your machine, run the affected checks on a pull request, then approve a release against the exact commit you tested.

## Quick start

From your app's Git checkout, with Node.js 22.20+ and access to this repository, preview a pull request workflow.

```sh
git clone --depth 1 --branch v1.0.0 https://github.com/ruslanguns/ci-templates.git ../ci-templates
npm ci --prefix ../ci-templates/plan --ignore-scripts --no-audit --no-fund
node ../ci-templates/cli/ci.mjs example pr
```

The preview fills in the repository and pins each shared action to the full commit SHA. To save it as `.github/workflows/pr.yml`, add `--write`. Existing files are never overwritten.

```sh
node ../ci-templates/cli/ci.mjs example pr --write
```

Review the file before committing. The first run scans for secrets and lints workflows. Add [a small `ci.json` profile](examples/ci.json) to select tests by path.

## Choose a workflow

| Start here | What happens | Runner budget |
| --- | --- | --- |
| [Local development](docs/local.md) | Detect tools, preview changes, reuse verified outputs | Local only |
| [`example pr`](examples/pr.md) | Scan the tree and run affected checks on a ready PR | 3 min · Linux |
| [`example nix`](examples/nix.md) | Run a Just recipe inside the project's Nix shell | 5 min · Linux |
| [`example release`](examples/release.md) | Rehearse a manual release with one tiny file | 5 min · Linux · 1 MiB |
| [Desktop & Tauri](docs/desktop.md) | Plan versions, sign native installers and verify downloads | Set by the app |
| [Images & extensions](docs/distribution.md) | Check images, verify ZIPs and [deliver to stores](docs/stores.md) | Set by the app |

The three starter workflows have independent timeouts. Install only the ones you need. The release sample expires after one day. The rehearsal never publishes a package.

## Follow one change

```mermaid
flowchart LR
  A["Local checks"] --> C["Pull request"]
  C --> D{"Tested on main?"}
  D -->|No| A
  D -->|Manual dispatch| F{"SHA and limits OK?"}
  F -->|Yes| G["Verify files"]
  F -->|No| H["Stop"]
```

In the [example profile](examples/ci.json), editing `api/routes.js` runs API tests. Changing `shared/format.js` selects both groups. An unknown path also runs both. Documentation edits still get the security scan.

**Before a real release**, confirm the account allowance and spending block. The planner checks declared limits. Your application controls credentials, signing, publication and deployment.

[Upgrade or roll back](docs/versioning.md) · [Browse the actions](docs/actions.md)

## Help and feedback

[Quick answers](docs/help.md) · [Get help or report a bug](https://github.com/ruslanguns/ci-templates/issues/new?template=01-problem.yml) · [Suggest a feature](https://github.com/ruslanguns/ci-templates/issues/new?template=02-feature.yml)

For suspected vulnerabilities, [report privately](SECURITY.md).

---

Created by **[Ruslan Gonzalez](https://github.com/ruslanguns)** · [@ruslangonzalez on X](https://x.com/ruslangonzalez)
