#!/bin/bash
set -e
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  osascript -e 'display alert "Hoop needs Node.js 20.3.0 or newer" message "Install Node.js 20.3.0 or newer, then open Run Hoop.command again." as critical' 2>/dev/null || true
  echo "Hoop needs Node.js 20.3.0 or newer: https://nodejs.org/"
  read -r -p "Press Return to close..." || true
  exit 1
fi

if ! node -e 'const [major, minor] = process.versions.node.split(".").map(Number); process.exit(major > 20 || (major === 20 && minor >= 3) ? 0 : 1)'; then
  osascript -e 'display alert "Hoop needs Node.js 20.3.0 or newer" message "Install Node.js 20.3.0 or newer, then open Run Hoop.command again." as critical' 2>/dev/null || true
  echo "Hoop needs Node.js 20.3.0 or newer. Current version: $(node --version)"
  read -r -p "Press Return to close..." || true
  exit 1
fi

exec ./script/build_and_run.sh
