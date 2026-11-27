// Builds the native Mac app: compiles native/ with Swift and wraps the program as native/build/Coolimac.app.
//   node scripts/build-native.ts
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, writeFileSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../native/', import.meta.url));
const run = (file: string, args: string[]): void => { execFileSync(file, args, { cwd: root, stdio: 'inherit' }); };

run('/usr/bin/swift', ['build', '-c', 'release']);

const app = join(root, 'build', 'Coolimac.app');
const macos = join(app, 'Contents', 'MacOS');
mkdirSync(macos, { recursive: true });
copyFileSync(join(root, '.build', 'release', 'Coolimac'), join(macos, 'Coolimac'));
chmodSync(join(macos, 'Coolimac'), 0o755);
writeFileSync(join(app, 'Contents', 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>Coolimac</string>
  <key>CFBundleDisplayName</key><string>Coolimac</string>
  <key>CFBundleIdentifier</key><string>local.coolimac</string>
  <key>CFBundleExecutable</key><string>Coolimac</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.1.0</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSPrincipalClass</key><string>NSApplication</string>
  <key>NSAppTransportSecurity</key>
  <dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict>
</plist>
`);
// Signed for this Mac only ("ad hoc"), which is what lets macOS run it from here.
run('/usr/bin/codesign', ['--force', '--sign', '-', app]);
console.log(`Built ${app}`);
