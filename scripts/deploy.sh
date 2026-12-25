#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ $(git branch --show-current) != master ]] || ! git diff --quiet HEAD --; then
  echo "Deploy from a clean master branch." >&2
  exit 1
fi

remote=${FIVEAPPS_REMOTE:-git@5apps.com:silverbucket_headless-mail.git}
site=$(mktemp -d)
trap 'rm -rf "$site"' EXIT

# Keep deployment history separate and publish only the two browser files.
git clone --no-checkout "$remote" "$site"
cp index.html app.js "$site/"
git -C "$site" add index.html app.js
if git -C "$site" diff --cached --quiet; then
  echo "Already deployed."
  exit 0
fi
git -C "$site" commit -m "Deploy headless-mail $(git rev-parse --short HEAD)"
git -C "$site" push origin HEAD:refs/heads/master
