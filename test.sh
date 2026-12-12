#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
export GITHUB_EVENT_NAME=workflow_dispatch GITHUB_REF=refs/heads/main GITHUB_RUN_ATTEMPT=1
export MANUAL_TESTS=true COVERED=true GITHUB_REPOSITORY=example/app
GITHUB_SHA=$(git rev-parse HEAD)
export GITHUB_SHA TESTED_SHA="$GITHUB_SHA"
gh() { echo "${REMOTE:-$GITHUB_SHA}"; }
export -f gh
bash candidate/check.sh
for override in COVERED=false MANUAL_TESTS=false TESTED_SHA=invalid GITHUB_REF=refs/tags/main \
    GITHUB_EVENT_NAME=push GITHUB_RUN_ATTEMPT=2 REMOTE=moved; do
  if env "$override" bash candidate/check.sh >/dev/null 2>&1; then
    echo "Unexpected acceptance of $override" >&2
    exit 1
  fi
done
echo 'Candidate guard passed.'

node --test ./*/*.test.mjs
(cd tauri/fixture && unset UPDATER_BASE_URL && bun test ../*.test.js)
python -B webextension/test_verify.py
bash publish-image/test.sh
