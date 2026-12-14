#!/usr/bin/env bash
# Contract of app-finish slice 6, the installed app's identity and setup popup. G9.C3: the popup's
# runnability rule on the live providers' shapes (browser test). G8.C3: the identity scan of the
# sources (catalogues and pinned Π images), then the check of the app built and installed from this
# tree (shipped bundles, Windows entries, surfaces and the 16 px mark); G9.C4: its setup popup. The
# frames are the hybrid evidence, kept in temporary/screenshots/.
cd "$(dirname "$0")/../.."
unset T3CODE_DESKTOP_UNTRUSTED_BUNDLE BRIDGECODE_PACKAGE_ROOT
r=0
if (cd apps/web && npx vp test run --project browser src/components/BridgecodeSetup.browser.test.tsx) > /tmp/slice6-web.log 2>&1; then
  echo "✓ G9.C3 the setup popup's tests pass on the live providers' shapes"
else
  tail -30 /tmp/slice6-web.log
  echo "× G9.C3 the setup popup's tests pass on the live providers' shapes"
  r=1
fi
if node --test scripts/bridgecode-identity-scan.test.mjs > /tmp/slice6-identity.log 2>&1; then
  echo "  ok G8.C3: the sources' catalogues and marks name only Bridgecode"
else
  tail -30 /tmp/slice6-identity.log
  echo "× G8.C3 the sources' catalogues and marks name T3"
  r=1
fi
LOG="$(mktemp -d)/build.log"
npx vp run dist:desktop:win:x64 > "$LOG" 2>&1
b=$?
tail -5 "$LOG"
VERSION=$(node -p "require('./apps/desktop/package.json').version")
SETUP="release/Bridgecode-$VERSION-x64.exe"
APP="$LOCALAPPDATA/Programs/bridgecode"
if [ "$b" -eq 0 ] && [ -f "$SETUP" ]; then
  # Silent: a normal install starts the app through the shell, against the user's own home.
  powershell -NoProfile -Command "\$p = Start-Process -FilePath '$SETUP' -ArgumentList '/S','/currentuser' -Wait -PassThru; exit \$p.ExitCode" || r=1
else
  echo "× G8.C3 the installer did not build (exit $b; log $LOG)"
  echo "× G9.C4 the installer did not build (exit $b; log $LOG)"
  exit 1
fi
node apps/desktop/scripts/verify-bridgecode-ui.mjs --app "$APP" 2>&1 | grep -v "^\s*at "
[ "${PIPESTATUS[0]}" -eq 0 ] || r=1
exit $r
