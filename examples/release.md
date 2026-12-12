[← Workflows](../README.md#choose-a-workflow) / [Source](release.yml)

# Rehearse a release

One Linux job writes the tested commit to a text file and uploads it for one day. This exercise needs no signing key or registry. It never publishes a version.

```mermaid
flowchart TD
  A["Manual dispatch on main"] --> B{"First attempt, both confirmations and matching SHA?"}
  B -->|No| C["Skip before allocating a runner"]
  B -->|Yes| D["Check out the event commit"]
  D --> E{"Still the tip of main?"}
  E -->|No| F["Stop"]
  E -->|Yes| G["Check the workflow budget"]
  G --> H["Create sample.txt"]
  H --> I["Upload one file for one day"]
```

From your application after [setup](../README.md#quick-start), generate the pinned workflow and inspect its limits locally.

```sh
node ../ci-templates/cli/ci.mjs example release --write
node ../ci-templates/plan/plan.mjs .github/workflows/release.yml
```

Expected ceiling: **one Ubuntu job, five minutes, one file, 1 MiB**. A file count or size violation stops the upload. Check the remaining subscription balance separately.

1. Review and merge the workflow. Test the exact commit on `main`.
2. Check available minutes, storage and the spending block. In Actions, select **Manual release rehearsal → Run workflow** on `main`.
3. Paste the full tested SHA and confirm `manual_tests` and `covered`. Download `release-rehearsal` and check its contents against `git rev-parse HEAD`.

When adapting the example, keep the [candidate](../candidate/action.yml) and [plan](../plan/action.yml) steps before expensive jobs. Add a protected environment for real signing and publication. Recheck the release source immediately before writing to a registry.
