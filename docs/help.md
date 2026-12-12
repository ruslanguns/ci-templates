[← Overview](../README.md) / [Workflow examples](../README.md#choose-a-workflow)

# Quick answers

<details>
<summary>I ran the example. Where is the workflow file?</summary>

The CLI prints a preview. From your app's root, run `node ../ci-templates/cli/ci.mjs example pr --write` to create `.github/workflows/pr.yml`. If the file exists, compare it with the [preview](../README.md#quick-start) and apply the changes you want.

</details>

<details>
<summary>The PR scan passed. Why didn't my tests run?</summary>

Check [`pr.targets`](../examples/ci.json) in your app's `ci.json`. Without test groups, the starter only scans and lints. Run `node ../ci-templates/cli/ci.mjs pr --base origin/main --dry-run` to [preview selected tests](../examples/pr.md). Local previews include untracked files.

</details>

<details>
<summary>Why was the release rehearsal skipped?</summary>

The [rehearsal](../examples/release.md) skips reruns. Start a fresh run on `main` only after testing its current commit and checking your allowance. Enter the full tested SHA and confirm both checks.

</details>

Still stuck? [Ask a question or report a bug](https://github.com/ruslanguns/ci-templates/issues/new?template=01-problem.yml) · [Suggest a feature](https://github.com/ruslanguns/ci-templates/issues/new?template=02-feature.yml)
