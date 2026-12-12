#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")" && pwd)
fake=$(mktemp -d)
trap 'rm -rf "$fake"' EXIT
export REFERENCE TESTED_ID REVISION GITHUB_OUTPUT LOG DIGEST
REFERENCE=example/app:v1 TESTED_ID="sha256:$(printf '%064d' 1)" REVISION="$(printf '%040d' 2)"
GITHUB_OUTPUT="$fake/out" LOG="$fake/log" DIGEST="sha256:$(printf '%064d' 3)"
docker() {
  : "${SCENARIO:?}"
  case "$1 $2" in
    'image inspect')
      if [[ $4 == '{{.Id}}' ]]; then
        if [[ $5 == *'@'* && $SCENARIO == conflict ]]; then echo wrong; else echo "$TESTED_ID"; fi
      else echo "$REVISION"; fi ;;
    'manifest inspect')
      case $SCENARIO in
        absent) echo 'manifest unknown' >&2; return 1 ;;
        denied) echo 'repository not found or denied' >&2; return 1 ;;
      esac ;;
    'push --quiet') echo push >> "$LOG" ;;
    'pull example/app:v1') echo "Digest: $DIGEST" ;;
    *) return 99 ;;
  esac
}
export -f docker
SCENARIO=absent bash "$root/publish.sh"
grep -Fxq "reference=example/app@$DIGEST" "$GITHUB_OUTPUT"
SCENARIO=existing bash "$root/publish.sh"
for scenario in conflict denied; do
  if SCENARIO="$scenario" bash "$root/publish.sh" 2>/dev/null; then exit 1; fi
done
[[ $(wc -l < "$LOG") -eq 1 ]]
