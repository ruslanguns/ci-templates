[← Workflows](../README.md#choose-a-workflow)

# Action reference

Each link opens the action's exact inputs, defaults and outputs. A workflow combines only the steps it needs. Keep signing identities, deployment credentials and platform policy in the consuming repository.

| Action | Contract |
| --- | --- |
| [setup-js](../setup-js/action.yml) | Node with optional pnpm, Bun, frozen install and Rust toolchain |
| [pr-check](../pr-check/action.yml) | Linux x64 source scan, optional workflow lint and affected group selection |
| [pr-tests](../pr-tests/action.yml) | Run selected commands against the same base |
| [nix-check](../nix-check/action.yml) | Checkout, install Nix and run a Just recipe |
| [candidate](../candidate/action.yml) | Require a first manual dispatch, confirmations and current tested main SHA |
| [plan](../plan/action.yml) | Validate runner timeouts and combined file limits before dependent jobs |
| [artifact](../artifact/action.yml) | Stage files within both limits and transfer them for one day |
| [sign-native](../sign-native/action.yml) | Run a trusted signing adapter on Windows or macOS |
| [verify-native](../verify-native/action.yml) | Verify a native MSI or PKG on its own OS |
| [release-manifest](../release-manifest/action.yml) | Compare exact filenames and SHA-256 checksums |
| [build-image](../build-image/action.yml) | Return a local Docker image ID and versioned tag |
| [evidence](../evidence/action.yml) | Write a CycloneDX inventory and unsigned provenance locally |
| [publish-image](../publish-image/action.yml) | Verify the tested image before and after the registry push |
| [multiarch-image](../multiarch-image/action.yml) | Publish an approved platform set using Buildx and explicit tag rules |
| [webextension](../webextension/action.yml) | Validate extension packages and return a checksum file |
| [release-extension](../release-extension/action.yml) | Sign and compare all files before releasing a draft |
| [publish-extension](../publish-extension/action.yml) | [Verify, submit or check a store](stores.md) |

## Reading a budget

Two parallel jobs with five-minute timeouts count as ten runner minutes. The planner sums the timeouts for each literal runner label. It accepts a static `matrix.include` with literal `os` and `target` values. Include both `max-mib` and `max-files` on every transfer. An artifact limit describes uncompressed input bytes.

For mixed manual workflows, `standalone-jobs` excludes independent, time-limited Linux commands with no transfers or dependents. Set `monthly-limits` on the planner for a repository-level capacity check. This needs `actions: read` and a JSON object such as:

```json
{"minutes":{"ubuntu":90,"windows":30,"macos":20},"liveMiB":128}
```

Use `monthly: 'true'` with a full consumer release policy when each commit may be distributed only once. Inspect any previous attempt before enabling recovery. The monthly calculation counts operational usage and does not determine your remaining account allowance.
