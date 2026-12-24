#!/usr/bin/env bash
set -euo pipefail

MODE="${1:-run}"
APP_NAME="HoopCompanion"
BUNDLE_ID="com.taekchef.HoopCompanion"
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIST_DIR="$ROOT_DIR/dist"
APP_BUNDLE="$DIST_DIR/Hoop.app"
APP_CONTENTS="$APP_BUNDLE/Contents"
APP_MACOS="$APP_CONTENTS/MacOS"
APP_BINARY="$APP_MACOS/$APP_NAME"
MACOS_MIN_VERSION="${HOOP_MACOS_MIN_VERSION:-13.0}"
SIGN_IDENTITY="${HOOP_SIGN_IDENTITY:--}"
if ! command -v node >/dev/null 2>&1; then
  echo "Hoop 需要 Node.js 20.3.0 或更新版本。" >&2
  exit 1
fi
NODE_VERSION="$(node -p 'process.versions.node')"
if ! node -e 'const [major, minor] = process.versions.node.split(".").map(Number); process.exit(major > 20 || (major === 20 && minor >= 3) ? 0 : 1)'; then
  echo "Hoop 需要 Node.js 20.3.0 或更新版本（当前版本：v$NODE_VERSION）。" >&2
  exit 1
fi
NODE_PATH="$(node -p 'require("fs").realpathSync(process.execPath)')"
VERSION="$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1])).version' "$ROOT_DIR/package.json")"
ARCH="$(node -p 'process.arch')"
if [[ "$MODE" == "--release" && ( "$SIGN_IDENTITY" == "-" || -z "${HOOP_NOTARY_PROFILE:-}" ) ]]; then
  echo "正式分发需要 HOOP_SIGN_IDENTITY 开发者证书与 HOOP_NOTARY_PROFILE 公证凭据。" >&2
  exit 1
fi

cd "$ROOT_DIR"
BUILD_DIR="$ROOT_DIR/.build/native"
BUILD_BINARY="$BUILD_DIR/$APP_NAME"
mkdir -p "$BUILD_DIR"
/usr/bin/xcrun clang -fobjc-arc -fmodules -mmacosx-version-min="$MACOS_MIN_VERSION" \
  -fmodules-cache-path="$BUILD_DIR/module-cache" \
  -isysroot "$(/usr/bin/xcrun --sdk macosx --show-sdk-path)" \
  -framework AppKit -framework WebKit \
  "$ROOT_DIR/macos/HoopCompanion.m" -o "$BUILD_BINARY"

rm -rf "$APP_BUNDLE"
mkdir -p "$APP_MACOS"
cp "$BUILD_BINARY" "$APP_BINARY"
cp "$ROOT_DIR/macos/Info.plist" "$APP_CONTENTS/Info.plist"
mkdir -p "$APP_CONTENTS/Resources/hoop"
cp -R "$ROOT_DIR/bin" "$ROOT_DIR/src" "$ROOT_DIR/public" "$APP_CONTENTS/Resources/hoop/"
cp "$ROOT_DIR/package.json" "$ROOT_DIR/LICENSE" "$ROOT_DIR/THIRD_PARTY_NOTICES.md" "$APP_CONTENTS/Resources/hoop/"
cp "$NODE_PATH" "$APP_CONTENTS/Resources/node"
NODE_PREFIX="$(dirname "$(dirname "$NODE_PATH")")"
NODE_LICENSE=""
for candidate in \
  "${HOOP_NODE_LICENSE:-}" \
  "$NODE_PREFIX/LICENSE" \
  "$NODE_PREFIX/share/doc/node/LICENSE" \
  "$NODE_PREFIX/share/licenses/nodejs/LICENSE"; do
  if [[ -n "$candidate" && -f "$candidate" ]]; then
    NODE_LICENSE="$candidate"
    break
  fi
done
if [[ -n "$NODE_LICENSE" ]]; then
  cp "$NODE_LICENSE" "$APP_CONTENTS/Resources/Node-LICENSE.txt"
elif [[ "$MODE" == "--package" || "$MODE" == "--release" ]]; then
  echo "未找到当前 Node.js 的授权说明，请设置 HOOP_NODE_LICENSE 或使用包含 LICENSE 文件的 Node.js 发行包构建。" >&2
  exit 1
else
  echo "警告：未找到当前 Node.js 的授权说明，跳过写入 Node-LICENSE.txt（分发构建需提供 LICENSE 或设置 HOOP_NODE_LICENSE）。" >&2
fi
/usr/bin/xcrun swift -module-cache-path "$BUILD_DIR/module-cache" "$ROOT_DIR/script/make_icon.swift" "$BUILD_DIR/Hoop.iconset"
/usr/bin/iconutil -c icns "$BUILD_DIR/Hoop.iconset" -o "$APP_CONTENTS/Resources/Hoop.icns"
chmod +x "$APP_BINARY"
/usr/bin/codesign --force --sign "$SIGN_IDENTITY" --options runtime --entitlements "$ROOT_DIR/macos/node.entitlements" "$APP_CONTENTS/Resources/node"
/usr/bin/codesign --force --sign "$SIGN_IDENTITY" --options runtime "$APP_BUNDLE"
/usr/bin/codesign --verify --deep --strict "$APP_BUNDLE"

open_app() {
  pkill -x "$APP_NAME" >/dev/null 2>&1 || true
  if [[ -n "${HOOP_PROJECT_DIR:-}" ]]; then
    /usr/bin/open -n "$APP_BUNDLE" --args --project "$HOOP_PROJECT_DIR"
  else
    /usr/bin/open -n "$APP_BUNDLE"
  fi
}

case "$MODE" in
  --build|build)
    echo "$APP_BUNDLE"
    ;;
  --package|--release)
    PACKAGE="$DIST_DIR/Hoop-$VERSION-macos-$ARCH.zip"
    /usr/bin/ditto -c -k --sequesterRsrc --keepParent "$APP_BUNDLE" "$PACKAGE"
    if [[ "$MODE" == "--release" ]]; then
      /usr/bin/xcrun notarytool submit "$PACKAGE" --keychain-profile "$HOOP_NOTARY_PROFILE" --wait
      /usr/bin/xcrun stapler staple "$APP_BUNDLE"
      /usr/sbin/spctl --assess --type execute "$APP_BUNDLE"
      /usr/bin/ditto -c -k --sequesterRsrc --keepParent "$APP_BUNDLE" "$PACKAGE"
    fi
    (cd "$DIST_DIR" && /usr/bin/shasum -a 256 "$(basename "$PACKAGE")") > "$PACKAGE.sha256"
    echo "$PACKAGE"
    ;;
  run)
    open_app
    ;;
  --debug|debug)
    /usr/bin/lldb -- "$APP_BINARY"
    ;;
  --logs|logs)
    open_app
    /usr/bin/log stream --info --style compact --predicate "process == \"$APP_NAME\""
    ;;
  --telemetry|telemetry)
    open_app
    /usr/bin/log stream --info --style compact --predicate "subsystem == \"$BUNDLE_ID\""
    ;;
  --verify|verify)
    open_app
    for _ in {1..40}; do
      if pgrep -x "$APP_NAME" >/dev/null; then exit 0; fi
      sleep 0.25
    done
    echo "$APP_NAME did not stay running." >&2
    exit 1
    ;;
  *)
    echo "usage: $0 [run|--build|--package|--release|--debug|--logs|--telemetry|--verify]" >&2
    exit 2
    ;;
esac
