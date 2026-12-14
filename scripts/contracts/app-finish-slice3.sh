#!/usr/bin/env bash
# Contract of app-finish slice 3, the installed artifact. G8.C2: the Windows x64 installer builds with
# the server compile cache prepared and the bundle self-check run. G7.C1: the live walk of the app that
# installer installs (its own server, no BRIDGECODE_PACKAGE_ROOT), with live provider accounts.
cd "$(dirname "$0")/../.."
unset T3CODE_DESKTOP_UNTRUSTED_BUNDLE BRIDGECODE_PACKAGE_ROOT
r=0
LOG="$(mktemp -d)/build.log"
npx vp run dist:desktop:win:x64 > "$LOG" 2>&1
b=$?
tail -25 "$LOG"
if [ "$b" -eq 0 ] \
  && grep -q "\[server-compile-cache\] Prepared server bytecode" "$LOG" \
  && grep -q "\[desktop-artifact\] Bundle self-check passed" "$LOG"; then
  echo "✓ G8.C2 the Windows x64 installer built, its log naming the prepared compile cache and the passed bundle self-check"
else
  echo "× G8.C2 the Windows x64 installer built, its log naming the prepared compile cache and the passed bundle self-check (build exit $b; log $LOG)"
  r=1
fi
VERSION=$(node -p "require('./apps/desktop/package.json').version")
SETUP="release/Bridgecode-$VERSION-x64.exe"
APP="$LOCALAPPDATA/Programs/bridgecode"
if [ "$b" -eq 0 ] && [ -f "$SETUP" ]; then
  powershell -NoProfile -Command "\$p = Start-Process -FilePath '$SETUP' -ArgumentList '/S','/currentuser' -Wait -PassThru; exit \$p.ExitCode" || r=1
fi
if [ -f "$APP/Bridgecode.exe" ]; then
  (cd apps/server && node scripts/verify-bridgecode-live.ts --app "$APP") 2>&1 \
    | sed -E 's/^PASS (G[0-9]+\.C[0-9]+)/✓ \1/; s/^FAIL (G[0-9]+\.C[0-9]+)/× \1/'
  [ "${PIPESTATUS[0]}" -eq 0 ] || r=1
else
  echo "× G7.C1 the live walk of the installed app: no installed app at $APP"
  r=1
fi
exit $r
