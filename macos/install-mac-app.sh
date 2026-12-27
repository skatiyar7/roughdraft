#!/usr/bin/env bash
# Builds a native ~/Applications/Roughdraft.app (Swift + WebKit) from this checkout
# and registers it as a Markdown editor. Requires Xcode command line tools.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
repo_root="$(cd "$here/.." && pwd)"
node_bin="$(command -v node)"
dest="${1:-$HOME/Applications/Roughdraft.app}"
bundle_id="com.local.roughdraft"

[[ -f "$repo_root/packages/server/dist/cli.js" ]] || { echo "Build first: pnpm build" >&2; exit 1; }

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

rm -rf "$dest"
mkdir -p "$dest/Contents/MacOS" "$dest/Contents/Resources"

swiftc -O -o "$dest/Contents/MacOS/Roughdraft" "$here/Roughdraft.swift"

cp "$here/view-options.js" "$dest/Contents/Resources/view-options.js"

swift "$here/make-icon.swift" "$tmp/AppIcon.iconset"
iconutil -c icns "$tmp/AppIcon.iconset" -o "$dest/Contents/Resources/AppIcon.icns"

cat > "$dest/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Roughdraft</string>
  <key>CFBundleDisplayName</key><string>Roughdraft</string>
  <key>CFBundleIdentifier</key><string>$bundle_id</string>
  <key>CFBundleExecutable</key><string>Roughdraft</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.1.10</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>12.0</string>
  <key>NSPrincipalClass</key><string>NSApplication</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
  <key>RoughdraftRepoRoot</key><string>$repo_root</string>
  <key>RoughdraftNodePath</key><string>$node_bin</string>
  <key>CFBundleDocumentTypes</key><array><dict>
    <key>CFBundleTypeName</key><string>Markdown Document</string>
    <key>CFBundleTypeRole</key><string>Editor</string>
    <key>LSHandlerRank</key><string>Default</string>
    <key>CFBundleTypeExtensions</key><array>
      <string>md</string><string>markdown</string><string>mdown</string><string>mkd</string>
    </array>
    <key>LSItemContentTypes</key><array>
      <string>net.daringfireball.markdown</string>
    </array>
  </dict></array>
</dict></plist>
PLIST

codesign --force --deep --sign - "$dest" >/dev/null 2>&1 || true
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$dest"
echo "Installed $dest"
