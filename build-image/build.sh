#!/usr/bin/env bash
set -euo pipefail

[[ "$IMAGE" =~ ^[a-z0-9][a-z0-9._/-]*$ ]] || { echo 'Expected an untagged image repository' >&2; exit 1; }
[[ "$VERSION" =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,126}$ ]] || { echo 'Invalid version' >&2; exit 1; }
[[ "$GITHUB_SHA" =~ ^[a-f0-9]{40}$ && "$(git rev-parse HEAD)" == "$GITHUB_SHA" ]]
[[ -f "$DOCKERFILE" && -d "$CONTEXT" && "$CONTEXT" != -* ]]
reference="$IMAGE:v$VERSION"
reuse=false
if [[ ${REUSE:-false} == true ]]; then
  if error=$(docker manifest inspect "$reference" 2>&1 >/dev/null); then
    docker pull --quiet "$reference" >/dev/null
    reuse=true
  elif ! grep -Eqi 'manifest unknown|no such manifest' <<<"$error"; then
    echo 'Unable to confirm registry state' >&2
    exit 1
  fi
fi
if ! $reuse; then
  docker build --file "$DOCKERFILE" --build-arg "VERSION=$VERSION" \
    --label "org.opencontainers.image.source=$GITHUB_SERVER_URL/$GITHUB_REPOSITORY" \
    --label "org.opencontainers.image.revision=$GITHUB_SHA" \
    --label "org.opencontainers.image.version=$VERSION" --tag "$reference" "$CONTEXT"
fi

id=$(docker image inspect --format '{{.Id}}' "$reference")
[[ "$id" =~ ^sha256:[0-9a-f]{64}$ ]]
revision=$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$id")
[[ "$revision" == "$GITHUB_SHA" ]]
printf 'id=%s\nreference=%s\n' "$id" "$reference" >> "$GITHUB_OUTPUT"
