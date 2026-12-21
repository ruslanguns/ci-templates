[← Workflows](../README.md#choose-a-workflow) / [Profile example](../examples/ci.json)

# From a diff to a local candidate

Run these commands from the consumer root after [setup](../README.md#quick-start).

```sh
tool=../ci-templates/cli/ci.mjs
node "$tool" init
node "$tool" doctor
node "$tool" plan --base origin/main
node "$tool" check --base origin/main --dry-run
```

`init` writes a starter `ci.json` only if no profile exists. Review the selected commands before removing `--dry-run`. JavaScript, Go and Cargo projects can supply targets automatically. A detected Dockerfile or Python project still needs its own commands.

```mermaid
flowchart TD
  A["Diff against base"] --> B{"Known paths?"}
  B -->|Yes| C["Select affected targets"]
  B -->|No| D["Select all targets"]
  C --> E{"Compatible host?"}
  D --> E
  E -->|No| F["List required host"]
  E -->|Yes| G{"Verified local output?"}
  G -->|Yes| H["Reuse candidate"]
  G -->|No| I["Build and hash outputs"]
```

## Name the output you want to reuse

For an app with a build script producing a single ignored file, put this target in `ci.json`. Commands are argument arrays. Paths are relative to the project root.

```json
{
  "schema": 1,
  "targets": {
    "web": {
      "paths": ["src/**", "package.json", "package-lock.json"],
      "tools": ["node", "npm"],
      "check": ["npm", "test"],
      "build": ["npm", "run", "build"],
      "outputs": ["dist/app.js"]
    }
  }
}
```

```sh
node "$tool" build --target web --dry-run
node "$tool" build --target web --candidate
```

A candidate requires a clean commit. Each output pattern must match one nonempty file. A later build can reuse a matching local record after checking the commit, tool versions, host, target configuration and output hashes. Use `--force` when external inputs change. Records stay under Git's local storage. Never treat a local record as proof of a production signature.

## Inspect capacity

| Command after `node "$tool"` | What it reads |
| --- | --- |
| `pr --base origin/main --dry-run` | Commands from `pr.targets`, including untracked paths |
| `plan --json` | Local targets and the optional manual workflow's declared limits |
| `release --dry-run` | Release preview only. Set `workflow` for the runner and artifact breakdown |
| `usage` | Repository jobs this UTC month and live artifacts via authenticated `gh` |
| `timings --run 123` | Elapsed time, idle gaps and summed runner seconds for one attempt |

For remote reads add `"repository": "example/app"` to your profile. For release planning add `"workflow": ".github/workflows/release.yml"`. Check the billing account separately. [Release rehearsal →](../examples/release.md)

## Private release runners

Use a literal selector such as `runs-on: [self-hosted, linux, x64, app-release]`.
Declare its combined timeout under `self-hosted/linux/x64/app-release` in
`runner-minutes`. Use linux, windows or macos with x64 or arm64 and a
hyphenated pool name. Preparation must run on Linux. Only use isolated
workers trusted with the job's environment. Labels route jobs and cannot
restrict which workflows can request a runner.

The monthly report counts private runtime separately in `privateMinutes`.
Hosted reservations exclude private time. Artifact bounds apply to both.
The guard reads at most 500 runs per month and rejects incomplete history.
