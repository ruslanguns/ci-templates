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

This private repository can be read by workflows in the owner's private repositories. Keep it free of application code and secrets. Run `bash test.sh` for the offline acceptance and rejection checks.
