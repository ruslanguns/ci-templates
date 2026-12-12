#!/usr/bin/env bash
set -euo pipefail
[[ "$SIGNER" == "$FINGERPRINT" ]]
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
gpg --batch --local-user "$SIGNER" --armor --detach-sign bundle/checksums.txt
gpg --verify bundle/checksums.txt.asc bundle/checksums.txt
printf '%s\n' "$NOTES" > "$work/notes.md"
[[ $(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/main" --jq .object.sha) == "$GITHUB_SHA" ]]
gh release create "$TAG" --draft --target "$GITHUB_SHA" --title "Release $TAG" --notes-file "$work/notes.md" bundle/*
gh release view "$TAG" --json isDraft,targetCommitish,assets > "$work/draft.json"
jq -e --arg sha "$GITHUB_SHA" '.isDraft and .targetCommitish == $sha and (.assets | length == 5)' "$work/draft.json"
for file in bundle/*; do
  url=$(jq -er --arg name "${file##*/}" '.assets[] | select(.name == $name) | .apiUrl' "$work/draft.json")
  gh api "$url" -H 'Accept: application/octet-stream' | cmp "$file" -
done
if [[ "$PUBLISH" == true ]]; then
  [[ $(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/main" --jq .object.sha) == "$GITHUB_SHA" ]]
  gh release edit "$TAG" --draft=false
  [[ $(gh api "repos/$GITHUB_REPOSITORY/git/ref/tags/$TAG" --jq .object.sha) == "$GITHUB_SHA" ]]
fi
