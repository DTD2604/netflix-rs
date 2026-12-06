#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
APP_NAME="Netflix"
VERSION="$(grep -m1 '^version' "$PROJECT_DIR/Cargo.toml" | sed -E 's/.*"([^"]+)".*/\1/')"
BUNDLE_DIR="$PROJECT_DIR/dist/${APP_NAME}.app"
CONTENTS_DIR="$BUNDLE_DIR/Contents"
MACOS_DIR="$CONTENTS_DIR/MacOS"
RESOURCES_DIR="$CONTENTS_DIR/Resources"
ICONSET_DIR="$PROJECT_DIR/target/AppIcon.iconset"
MASTER_PNG="$PROJECT_DIR/target/AppIcon-1024.png"

# Ensure cargo is on PATH
export PATH="$HOME/.cargo/bin:$PATH"

UNIVERSAL=false
if [[ "${1:-}" == "--universal" ]]; then
  UNIVERSAL=true
fi

echo "==> 1. Building release binary..."
cd "$PROJECT_DIR"
if $UNIVERSAL; then
  rustup target add aarch64-apple-darwin x86_64-apple-darwin >/dev/null
  cargo build --release --target aarch64-apple-darwin
  cargo build --release --target x86_64-apple-darwin
else
  cargo build --release
fi

echo "==> 2. Generating Retina Netflix AppIcon.icns..."
mkdir -p "$PROJECT_DIR/target" "$ICONSET_DIR"
swift "$PROJECT_DIR/scripts/generate_icon.swift" "$MASTER_PNG"

sips -z 16 16     "$MASTER_PNG" --out "$ICONSET_DIR/icon_16x16.png"      >/dev/null
sips -z 32 32     "$MASTER_PNG" --out "$ICONSET_DIR/icon_16x16@2x.png"   >/dev/null
sips -z 32 32     "$MASTER_PNG" --out "$ICONSET_DIR/icon_32x32.png"      >/dev/null
sips -z 64 64     "$MASTER_PNG" --out "$ICONSET_DIR/icon_32x32@2x.png"   >/dev/null
sips -z 128 128   "$MASTER_PNG" --out "$ICONSET_DIR/icon_128x128.png"    >/dev/null
sips -z 256 256   "$MASTER_PNG" --out "$ICONSET_DIR/icon_128x128@2x.png" >/dev/null
sips -z 256 256   "$MASTER_PNG" --out "$ICONSET_DIR/icon_256x256.png"    >/dev/null
sips -z 512 512   "$MASTER_PNG" --out "$ICONSET_DIR/icon_256x256@2x.png" >/dev/null
sips -z 512 512   "$MASTER_PNG" --out "$ICONSET_DIR/icon_512x512.png"    >/dev/null
cp "$MASTER_PNG"                      "$ICONSET_DIR/icon_512x512@2x.png"

echo "==> 3. Assembling ${APP_NAME}.app bundle..."
rm -rf "$BUNDLE_DIR"
mkdir -p "$MACOS_DIR" "$RESOURCES_DIR"

if $UNIVERSAL; then
  lipo -create \
    "$PROJECT_DIR/target/aarch64-apple-darwin/release/netflix-rs" \
    "$PROJECT_DIR/target/x86_64-apple-darwin/release/netflix-rs" \
    -output "$MACOS_DIR/$APP_NAME"
  ARCH="universal"
else
  cp "$PROJECT_DIR/target/release/netflix-rs" "$MACOS_DIR/$APP_NAME"
  ARCH="$(uname -m)"
fi
chmod +x "$MACOS_DIR/$APP_NAME"
iconutil -c icns "$ICONSET_DIR" -o "$RESOURCES_DIR/AppIcon.icns"

cat > "$CONTENTS_DIR/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleDisplayName</key>
  <string>Netflix</string>
  <key>CFBundleExecutable</key>
  <string>Netflix</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIdentifier</key>
  <string>com.dowin.netflix-rs</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>Netflix</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>${VERSION}</string>
  <key>CFBundleVersion</key>
  <string>${VERSION}</string>
  <key>LSApplicationCategoryType</key>
  <string>public.app-category.entertainment</string>
  <key>LSMinimumSystemVersion</key>
  <string>10.15</string>
  <key>NSHighResolutionCapable</key>
  <true/>
</dict>
</plist>
EOF

echo "==> 4. Cleaning xattrs & signing ${APP_NAME}.app for macOS..."
xattr -cr "$BUNDLE_DIR" 2>/dev/null || true
SIGN_IDENTITY="${CODESIGN_IDENTITY:-}"
if [[ -z "$SIGN_IDENTITY" ]] && security find-identity -v -p codesigning 2>/dev/null | grep -q '"NetflixDev"'; then
  SIGN_IDENTITY="NetflixDev"
fi
if [[ -n "$SIGN_IDENTITY" ]]; then
  echo "    Signing with certificate: $SIGN_IDENTITY"
  codesign --force --deep --sign "$SIGN_IDENTITY" "$BUNDLE_DIR"
else
  echo "    Signing ad-hoc (-). Tip: create a 'NetflixDev' Code Signing cert in Keychain to prevent TCC re-prompts."
  codesign --force --deep --sign - "$BUNDLE_DIR"
fi

ZIP_PATH="$PROJECT_DIR/dist/${APP_NAME}-macOS-${ARCH}-v${VERSION}.zip"
echo "==> 5. Packaging distributable ZIP: $ZIP_PATH"
rm -f "$ZIP_PATH"
ditto -c -k --sequesterRsrc --keepParent "$BUNDLE_DIR" "$ZIP_PATH"

echo "==> Done!"
echo "    App:     $BUNDLE_DIR"
echo "    Zip:     $ZIP_PATH"
echo "    Install: cp -R \"$BUNDLE_DIR\" /Applications/"
