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

Pin each action to a reviewed full commit, for example `ruslanguns/ci-templates/candidate@<full-commit>`. Keep signing credentials, environment policies, release versions and publication decisions in the owning project. Restrict signing environments to main. Serialize releases. Recheck the budget before retrying and inspect existing drafts before dispatching again.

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

## Local commands

Use Node 22.20 or newer. Install the locked parser as shown above. From a trusted consumer checkout, run `node ../ci-templates/cli/ci.mjs init` once. The command creates a proposed `.ci/project.json` without executing project scripts or overwriting an existing file. Review every argument and path. The file is executable project policy. For example, a small Go service could use the following profile.

```json
{
  "schema": 1,
  "profiles": ["go"],
  "targets": {
    "service": {
      "paths": ["cmd/**", "internal/**", "go.*"],
      "tools": ["go"],
      "check": ["go", "test", "./..."],
      "build": ["go", "build", "-o", "dist/service", "./cmd/service"],
      "outputs": ["dist/service"]
    }
  },
  "ignore": ["docs/**"]
}
```

- `doctor` checks versions of declared host tools. `plan --base origin/main --json` selects changed targets including untracked files. By default compare against the last reachable version tag. Unknown paths or an absent default base select all. Use overlapping paths for shared dependencies, `exclude` to narrow individual targets and `host` for platform constraints such as `win32` or `darwin`.
- `check` runs each distinct selected check once. A top-level `check` can delegate selection to the project's existing test driver. With `checkBase: true` it receives the same comparison base used by the planner. Configure `checkAll` for a checkout without tags. Use `--dry-run` to inspect commands. A monorepo can keep its package manager, a website can use its existing build script and a Python target can use `["python","-B","-m","unittest","discover"]` for local checks. Configure native packaging, smoke tests and output locations explicitly.
- `build --target service --candidate` requires a clean commit. Declare ignored, reproducible output paths. Each glob must match one regular file. Only intact outputs with matching commit, host, tool versions and target settings are reused. Records live under Git metadata. Use `--force` when external inputs change. Without `--candidate`, dirty builds are allowed but never cached. Local records are for development only.
- An image target takes an `image` object with `dockerfile`, optional `context`, `source` (owner/repository) and `smoke` (an argument array). The smoke command receives the image ID and version even on reuse. Local builds do not log in or push.
- `release --dry-run` prints the full fixed workflow budget offline. Local change selection never removes required distribution jobs. Only `release --dispatch --version X.Y.Z --tested-sha SHA --manual-tests --covered` can request a release. It requires the clean tested commit on main, GitHub CLI access and the usage checks below. Keep release permissions out of development builds.

## Monthly policy

Set top-level `repository`, `workflow` and `limits` in the consumer profile. For example, `"limits": {"minutes":{"ubuntu":80,"windows":60},"liveMiB":64}`. Use `monthly: 'true'` on the plan action, grant the preparation job `actions: read` and `contents: read`, and pass a boolean dispatch input `recovery` defaulting to false. The action checks the repository again before native builds. Use a single serialized release group.

`usage` reads repository runs created this UTC month, including attempts, and currently unexpired artifacts through GitHub CLI. Each started job rounds up to whole minutes on its own OS. `guard` adds the full proposed timeouts and uncompressed transfer limits. Unknown runners, incomplete results, competing runs and histories over 250 runs, 500 jobs per run or 1,000 artifacts stop the release. The current run is reserved once. A successful release for the same commit this month blocks a duplicate. Inspect a failed attempt before using `--recovery`.

These estimates cannot enforce account-wide allowances. Other repositories, earlier runs crossing a month boundary, runner rates, storage over time and concurrent changes can affect charges. Confirm the account's spending block and remaining allowance separately. If uncertain, build locally.

## Signing and publication

Use `sign-native` only from a trusted checkout in a protected environment. Pass the relative `script` and supply `SIGN_FILE_BASE64` only to that step. The adapter receives `SIGN_FILE` for a Windows PFX or an optional macOS API key. The temporary file is removed on success and handled failures. Use ephemeral runners for abrupt termination. The consumer controls passwords, keychain cleanup, signing policy and application-specific tests. See [platform verification](verify-native/README.md) for MSI and pkg verification.

After the smoke test, [inventory](evidence/README.md) creates a CycloneDX file and unsigned inventory provenance. Include both in the [exact release manifest](release-manifest/README.md). [Image publication](publish-image/README.md) returns a registry digest for the tested platform. During an approved retry, set `reuse` on the image builder to pull an existing matching revision, then smoke-test it again. Keep registry authentication in the caller. Verify downloaded release bytes against the original manifest before making a draft public. Preserve a mismatched or incomplete draft for manual inspection.

## Compatibility

Pin all actions and the CLI to one reviewed commit. Upgrade them together in a consumer PR and run the local checks. Keep old input names and defaults within a major version. Breaking changes require a new major and migration instructions. Until a stable release is tagged, treat each revision as a separate review. To roll back, restore the previous pins and matching consumer policy together.
