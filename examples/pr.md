[← Workflows](../README.md#choose-a-workflow) / [Source](pr.yml) / [Example profile](ci.json)

# Check a pull request

A ready PR targeting `main` gets one read-only Linux job. A new revision cancels the previous check. Drafts and reruns skip the job. No build artifacts are uploaded.

```mermaid
flowchart TD
  A["Ready PR"] --> B["Scan committed files and lint workflows"]
  B --> C{"PR groups configured?"}
  C -->|No| D["Finish after the scan"]
  C -->|Yes| E{"Match changed paths"}
  E -->|Known| F["Run matching groups"]
  E -->|Unknown| G["Run every group"]
  E -->|All ignored| D
```

After [setup](../README.md#quick-start), generate a workflow. For path selection, copy the `pr` section from [ci.json](ci.json) into your root profile. Adjust the test paths to your project. The example uses Node's built-in test runner and needs no install.

```sh
node ../ci-templates/cli/ci.mjs example pr --write
node ../ci-templates/cli/ci.mjs pr --base origin/main --dry-run
```

For a single edit to `api/routes.js`, the preview is:

```json
{"api":["node","--test","api/routes.test.js"]}
```

Remove `--dry-run` to execute those commands. The local preview includes untracked files. GitHub compares its checkout with the PR base, so commit the new files before expecting the same result.

**Need dependencies?** Give [pr-check](../pr-check/action.yml) an `id` and use its JSON `groups` output to install only the tools each group needs before [pr-tests](../pr-tests/action.yml). For a JS monorepo, set `workspace` on a group to append package paths and transitive consumers to its test command. Use a runner that accepts path filters.

PR code controls these commands. Keep the token read-only and credentials out of the job. Require approval for external contributions.
