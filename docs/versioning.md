[← Overview](../README.md) / [Changes](../CHANGELOG.md)

# Versioning and upgrades

A release tag identifies a reviewed snapshot. The workflow generator resolves the local checkout to a full commit SHA. Review the tag and its commit before installing. Keep actions and CLI on that revision. Run `node cli/ci.mjs --version` to identify the installed release.

| Change | Version |
| --- | --- |
| Compatible fix, documentation or tighter validation of invalid inputs | Patch |
| New action, optional input or command | Minor |
| Incompatible input, output, CLI, runtime requirement or profile change | Major, with migration instructions |

The v1 contract covers action inputs and outputs, CLI commands and schema 1 profiles. Internal scripts and log wording can change. Existing `.ci/project.json` profiles still load. To migrate, move the file to `ci.json`, update path filters and remove the old copy. The loader rejects ambiguous profiles.

## Who writes the changelog?

Maintainers write this library's [changelog](../CHANGELOG.md) by hand. Add user-facing changes under `Unreleased` and give that section a version at release time.

Tauri apps can automate this during release preparation. [notes.mjs](../tauri/notes.mjs) drafts notes from Git history and [prepare.mjs](../tauri/prepare.mjs) inserts the supplied notes into the app's changelog unless you pass `--version-only`.

## Upgrade a group of consumers

From a clean checkout of the chosen release, install the locked planner dependency and preview changes.

```sh
npm ci --prefix plan --ignore-scripts --no-audit --no-fund
node plan/sync.mjs ../app ../service
node plan/sync.mjs --write ../app ../service
```

The first command after installation exits with code 1 if pins differ. The second updates matching references without committing them. The tool stops on legacy CI directories, unknown shared actions, floating references or a different template owner. Each consumer needs literal `uses` entries. Review any independent CLI loaders too.

1. Inspect the diff and run local checks on a representative app.
2. Run `node plan/plan.mjs ../app/.github/workflows/release.yml` for a planned manual release.
3. Merge validated changes in a batch. For rollback, revert the consumer's pin and policy changes together. Never move an existing release tag.

## Test this library

Use Git, Bash, Node 22.20+, npm, Python 3.10+ and Bun. After installing the planner dependency run `bash test.sh`. The suite uses temporary files, simulated service replies and local checks. Signing and publication require separate platform validation.
