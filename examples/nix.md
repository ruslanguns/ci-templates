[← Workflows](../README.md#choose-a-workflow) / [Source](nix.yml)

# Check a Nix development shell

Use this starter when contributors already run `just check` in a flake. It listens for changes to the flake, Justfile, Nix directory or this workflow on ready PRs to `main`.

```mermaid
flowchart LR
  A["Matching PR"] --> B["Checkout"]
  B --> C["Install Nix"]
  C --> D["Enter dev shell"]
  D --> E["Run Just recipe"]
```

First reproduce the check locally, then [generate](../README.md#quick-start) the workflow.

```sh
nix develop --command just check
node ../ci-templates/cli/ci.mjs example nix --write
```

The [action](../nix-check/action.yml) includes checkout. Set `recipe: ansible lint` for `just ansible lint`, and add the affected Ansible paths to the trigger. The input accepts recipe names and subcommands, with no shell expressions or flags. The example allows five minutes on Linux and uploads nothing.
