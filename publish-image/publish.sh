#!/usr/bin/env bash
set -euo pipefail

reference=${REFERENCE:?reference is required}
tested_id=${TESTED_ID:?id is required}
revision=${REVISION:?revision is required}
fail() { echo "publish-image: $*" >&2; exit 1; }

[[ "$reference" =~ ^[a-z0-9][a-z0-9._/-]*:[A-Za-z0-9][A-Za-z0-9._-]{0,127}$ ]] || fail 'Expected an explicit repository:tag'
[[ "$tested_id" =~ ^sha256:[0-9a-f]{64}$ && "$revision" =~ ^[0-9a-f]{40}$ ]] || fail 'Expected a full image ID and Git revision'

verify() {
  local id source
  id=$(docker image inspect --format '{{.Id}}' "$1")
  source=$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$1")
  [[ "$id" == "$tested_id" && "$source" == "$revision" ]] || fail "Image mismatch for $1. Inspect and smoke-test the exact image before retrying."
}

verify "$reference"
if ! error=$(docker manifest inspect "$reference" 2>&1 >/dev/null); then
  grep -Eqi 'manifest unknown|no such manifest' <<<"$error" || fail 'Cannot establish tag absence'
  docker push --quiet "$reference" >/dev/null
fi

# Resolve the remote tag once, then inspect exactly that digest. The first
# entry in RepoDigests may refer to another registry or a different tag.
result=$(docker pull "$reference")
digest=$(awk '$1 == "Digest:" { print $2 }' <<<"$result")
[[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]] || fail 'Missing registry digest'
pinned="${reference%:*}@$digest"
verify "$pinned"
if [[ -n ${GITHUB_OUTPUT:-} ]]; then
  printf 'digest=%s\nreference=%s\n' "$digest" "$pinned" >> "$GITHUB_OUTPUT"
fi
echo "Verified $pinned"
