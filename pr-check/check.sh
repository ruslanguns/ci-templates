#!/usr/bin/env bash
set -euo pipefail

[[ "$(uname -sm)" == "Linux x86_64" ]]
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

install_tool() {
  local repo=$1 file=$2 checksum=$3 binary=$4
  curl -fsSL --max-time 25 "https://github.com/$repo/$file" -o "$work/$binary.tar.gz"
  echo "$checksum  $work/$binary.tar.gz" | sha256sum --check --strict
  tar -xzf "$work/$binary.tar.gz" -C "$work" "$binary"
}

install_tool gitleaks/gitleaks/releases/download/v8.30.1 gitleaks_8.30.1_linux_x64.tar.gz \
  551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb gitleaks
mkdir "$work/tree"
git archive HEAD | tar -xf - -C "$work/tree"
(cd "$work/tree" && "$work/gitleaks" dir . --redact --no-banner --exit-code 1)

if [[ ${CHECK_WORKFLOWS:-false} == true ]]; then
  install_tool rhysd/actionlint/releases/download/v1.7.12 actionlint_1.7.12_linux_amd64.tar.gz \
    8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8 actionlint
  "$work/actionlint"
fi
