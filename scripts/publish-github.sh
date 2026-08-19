#!/usr/bin/env bash
set -euo pipefail

OWNER="${HOOP_GITHUB_OWNER:-taekchef}"
REPO="${HOOP_GITHUB_REPO:-Hoop}"
VISIBILITY="${HOOP_GITHUB_VISIBILITY:-public}"

if ! command -v gh >/dev/null 2>&1; then
  echo "GitHub CLI is required: https://cli.github.com/" >&2
  exit 1
fi

if ! gh auth status >/dev/null 2>&1; then
  echo "Authenticate first with: gh auth login" >&2
  exit 1
fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if ! git diff --quiet || ! git diff --cached --quiet; then
  echo "Refusing to publish with uncommitted changes. Commit or stash them first." >&2
  exit 1
fi

TARGET="$OWNER/$REPO"
if gh repo view "$TARGET" >/dev/null 2>&1; then
  if git remote get-url origin >/dev/null 2>&1; then
    git remote set-url origin "https://github.com/$TARGET.git"
  else
    git remote add origin "https://github.com/$TARGET.git"
  fi
  git push -u origin main
else
  gh repo create "$TARGET" "--$VISIBILITY" --source=. --remote=origin --push \
    --description "A lightweight direction layer for coding agents."
fi

echo "Published: https://github.com/$TARGET"
