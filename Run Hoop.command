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

can_build_native() {
  [ "$(uname -s)" = "Darwin" ] || return 1
  local macos_major
  macos_major="$(sw_vers -productVersion 2>/dev/null | cut -d. -f1)"
  [ -n "$macos_major" ] && [ "$macos_major" -ge 26 ] 2>/dev/null || return 1
  [ -x /usr/bin/xcrun ] || return 1
  /usr/bin/xcrun --sdk macosx --show-sdk-path >/dev/null 2>&1 || return 1
  /usr/bin/xcrun clang --version >/dev/null 2>&1 || return 1
}

if can_build_native; then
  exec ./script/build_and_run.sh
fi

echo "Native macOS 26 build prerequisites are unavailable; starting the Hoop web companion instead..."
exec node ./bin/hoop.mjs overlay "$@"
