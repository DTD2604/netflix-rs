#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
APP_NAME="Netflix"
VERSION="$(grep -m1 '^version' "$PROJECT_DIR/Cargo.toml" | sed -E 's/.*"([^"]+)".*/\1/')"
APP_BUNDLE="$PROJECT_DIR/dist/${APP_NAME}.app"
DMG_STAGING="$PROJECT_DIR/target/dmg-staging"
RW_DMG="$PROJECT_DIR/target/${APP_NAME}-rw.dmg"
FINAL_DMG="$PROJECT_DIR/dist/${APP_NAME}-macOS-universal-v${VERSION}.dmg"
VOL_NAME="$APP_NAME"

if [[ ! -d "$APP_BUNDLE" ]]; then
  echo "Error: $APP_BUNDLE not found. Run scripts/bundle_macos.sh --universal first."
  exit 1
fi

echo "==> 1. Generating DMG background artwork..."
mkdir -p "$DMG_STAGING/.background"
swift "$PROJECT_DIR/scripts/generate_dmg_bg.swift" "$DMG_STAGING/.background/background.png"

echo "==> 2. Preparing DMG staging folder..."
rm -rf "$DMG_STAGING/${APP_NAME}.app" "$DMG_STAGING/Applications"
cp -R "$APP_BUNDLE" "$DMG_STAGING/${APP_NAME}.app"
ln -s /Applications "$DMG_STAGING/Applications"

echo "==> 3. Creating temporary read-write DMG..."
rm -f "$RW_DMG" "$FINAL_DMG"
hdiutil create \
  -srcfolder "$DMG_STAGING" \
  -volname "$VOL_NAME" \
  -fs HFS+ \
  -fsargs "-c c=64,a=16,e=16" \
  -format UDRW \
  -size 40m \
  "$RW_DMG" >/dev/null

echo "==> 4. Mounting DMG and configuring Finder drag-to-Applications layout..."
if [[ "${CI:-}" == "true" ]]; then
  echo "    CI environment detected; skipping Finder AppleScript layout."
else
  MOUNT_OUT="$(hdiutil attach -readwrite -noverify -noautoopen "$RW_DMG")"
  DEVICE="$(echo "$MOUNT_OUT" | awk '/\/Volumes\// {print $1; exit}')"
  MOUNT_DIR="/Volumes/${VOL_NAME}"

  sleep 1

  # Configure Finder icon view, window size, background picture, and icon coordinates
  osascript <<EOF || echo "Note: Finder layout script skipped (Automation permission may be needed)."
tell application "Finder"
  tell disk "${VOL_NAME}"
    open
    set current view of container window to icon view
    set toolbar visible of container window to false
    set statusbar visible of container window to false
    set the bounds of container window to {220, 140, 880, 540}
    set viewOptions to the icon view options of container window
    set arrangement of viewOptions to not arranged
    set icon size of viewOptions to 112
    set text size of viewOptions to 10
    set background picture of viewOptions to file ".background:background.png"
    set position of item "${APP_NAME}.app" of container window to {175, 190}
    set position of item "Applications" of container window to {485, 190}
    close
    open
    update without registering applications
    delay 2
    close
  end tell
end tell
EOF

  sync
  hdiutil detach "$DEVICE" -quiet || hdiutil detach "$DEVICE" -force -quiet
fi

echo "==> 5. Compressing final DMG..."
hdiutil convert "$RW_DMG" -format UDZO -imagekey zlib-level=9 -o "$FINAL_DMG" >/dev/null
rm -f "$RW_DMG"

echo "==> Done! Installer DMG created at:"
echo "    $FINAL_DMG"
ls -lh "$FINAL_DMG"
