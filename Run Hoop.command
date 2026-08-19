#!/bin/bash
set -e
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  osascript -e 'display alert "Hoop needs Node.js 20 or newer" message "Install Node.js, then open Run Hoop.command again." as critical' 2>/dev/null || true
  echo "Hoop needs Node.js 20 or newer: https://nodejs.org/"
  read -r -p "Press Return to close..."
  exit 1
fi

MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$MAJOR" -lt 20 ]; then
  echo "Hoop needs Node.js 20 or newer. Current version: $(node --version)"
  read -r -p "Press Return to close..."
  exit 1
fi

exec node ./bin/hoop.mjs overlay
