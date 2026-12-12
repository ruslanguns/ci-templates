# Shared release actions

Use local binaries and targeted checks while developing. Record manual results for the tested commit. Use one manual dispatch per meaningful batch. These composite actions run inside an existing job and start no workflows of their own.

- `candidate` requires a checkout, Bash, GitHub CLI and contents read access. Call it after checkout and again before publication. It checks the dispatch, both confirmations, the exact commit and the current main ref. It never queries billing. Confirm the account's blocking budget, included minutes and storage before dispatch.
- `setup-js` installs the requested Node series and optionally the consumer's pinned pnpm and Bun. Set `pnpm: 'true'` or `bun: file` to read project pins.
- `artifact` accepts `name` and `path`, fails on missing inputs and retains files for one day. Keep credentials and build caches out of transfers.

## Consumer contract

Use `workflow_dispatch` with a required string `tested_sha` and booleans `manual_tests` and `covered` defaulting to false. Check all three before allocating a runner.

```yaml
if: github.ref == 'refs/heads/main' && inputs.tested_sha == github.sha && inputs.manual_tests && inputs.covered && github.run_attempt == 1
```

Pin each action to a reviewed full commit, for example `ruslanguns/ci-templates/candidate@<full-commit>`. Keep signing credentials, environment policies, release versions and publication logic in the owning project. Restrict signing environments to main. Serialize releases. Recheck the budget before retrying and inspect existing drafts before dispatching again.

## Plan a release locally

The fixed-job profile reads the consumer's workflow directly. Install its one locked parser dependency in the shared checkout. The planner then works offline and needs no credentials.

```sh
npm ci --prefix plan --ignore-scripts --no-audit --no-fund
node plan/plan.mjs ../example-app/.github/workflows/release.yml
bash test.sh
```

Run the same planner immediately after the candidate check in the single Linux preparation job. All other jobs must depend on its success. Use a short timeout on that job and a literal timeout on every other job. The planner adds up all jobs per runner, including conditional jobs. It rejects matrices, nested workflows, unlisted runners, direct cache or artifact actions, and transfers above the declared total.

```yaml
- uses: example/shared/plan@<full-commit>
  with:
    runner-minutes: '{"ubuntu-24.04":20,"windows-2022":30}'
    artifact-mib: 32
```

The example permits up to 20 minutes across all Linux jobs and 30 on Windows. The planner itself uses the existing preparation runner. This checks declared job timeouts and uncompressed transfer sizes. It cannot measure billing, storage overhead, arbitrary shell uploads, implicit caches, or other runs against the account. Keep implicit caching off and confirm available capacity separately. Recheck the plan before changing limits.

## Bound each transfer

Use the same commit for the plan and all artifact actions. Supply both limits. Use a list of workspace-relative files, one per line, or a single wildcard in the last path component. The checked files are staged with flat names. Hidden, empty, missing, duplicate and symbolic-link inputs are rejected. Only the staged files are handed to the uploader. The one-day retention applies to temporary transfers. Release assets have a separate lifecycle.

```yaml
- uses: example/shared/artifact@<full-commit>
  with:
    name: installer
    path: dist/*.msi
    max-files: 1
    max-mib: 32
```

The legacy interface without limits remains available outside this profile.

## Build a local image

`build-image` calls Docker once on the current runner. Supply an untagged `image`, a `version` without the v prefix and optionally a `dockerfile` and `context`. It passes the VERSION build argument and adds OCI source, revision and version labels. Run the application smoke test by the returned `id`. Check the local `reference` still resolves to that ID before pushing it. Registry access and the decision to publish belong to the consumer. A local image ID and a registry manifest digest identify different objects.

Keep examples generic and never commit signing material or application configuration.
