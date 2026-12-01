#!/usr/bin/env bash
# Build AMZ Songbook and (re)install it: /Applications/AMZ Songbook.app + an icon on the Desktop.
# Usage: npm run install-app
set -euo pipefail
cd "$(dirname "$0")/.."
APP="AMZ Songbook.app"
DEST="/Applications/$APP"

npm run build
npx electron-builder --mac --arm64 --publish never
SRC="$(ls -d dist/mac*/"$APP" | head -1)"

osascript -e 'tell application "AMZ Songbook" to quit' >/dev/null 2>&1 || true
sleep 1
rm -rf "$DEST"
cp -R "$SRC" "$DEST"
# Unsigned app: sign it locally (ad hoc) and clear the download flag so it opens with a double-click.
codesign --force --deep --sign - "$DEST" >/dev/null 2>&1 || true
xattr -dr com.apple.quarantine "$DEST" 2>/dev/null || true

# Desktop icon (a link to the app; double-click opens it).
ln -sfn "$DEST" "$HOME/Desktop/AMZ Songbook"
echo "Installed: $DEST (and an icon on the Desktop)."
echo "Installer for another Mac: $(ls dist/*.dmg | head -1)"
