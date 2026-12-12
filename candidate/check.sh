#!/usr/bin/env bash
set -euo pipefail

fail() { echo "::error::$1" >&2; exit 1; }
[[ ${GITHUB_EVENT_NAME:-} == workflow_dispatch && ${GITHUB_REF:-} == refs/heads/main ]] ||
  fail 'Dispatch from the main branch.'
[[ ${GITHUB_RUN_ATTEMPT:-} == 1 ]] || fail 'Recheck the budget and submit a fresh dispatch.'
[[ ${MANUAL_TESTS:-} == true && ${COVERED:-} == true ]] ||
  fail 'Confirm manual acceptance and included capacity first.'
[[ ${TESTED_SHA:-} =~ ^[0-9a-f]{40}$ && $TESTED_SHA == "$GITHUB_SHA" ]] ||
  fail 'The tested SHA differs from the event.'
[[ $(git rev-parse HEAD) == "$TESTED_SHA" ]] || fail 'The checkout differs from the tested SHA.'
current=$(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/main" --jq .object.sha)
[[ $current == "$TESTED_SHA" ]] || fail 'Main has moved since testing.'
echo "Verified $GITHUB_REPOSITORY at $TESTED_SHA."
