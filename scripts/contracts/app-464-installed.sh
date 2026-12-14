#!/usr/bin/env bash
# app-464: builds the Windows installer from this tree and installs it silently for the walks, once
# per tree (the stamp records the tree the installed app was built from).
cd "$(dirname "$0")/../.."
unset T3CODE_DESKTOP_UNTRUSTED_BUNDLE BRIDGECODE_PACKAGE_ROOT
APP="$LOCALAPPDATA/Programs/bridgecode"
STAMP="temporary/app-464/walks/installed-tree.txt"
TREE="$( (git rev-parse HEAD; git diff HEAD; git ls-files --others --exclude-standard -z | xargs -0 sha256sum 2>/dev/null) | sha256sum | cut -c1-16)"
if [ -f "$APP/Bridgecode.exe" ] && [ "$(cat "$STAMP" 2>/dev/null)" = "$TREE" ]; then
  echo "installed app current (tree $TREE)"
  exit 0
fi
LOG="temporary/app-464/installer-build.log"
mkdir -p "$(dirname "$LOG")"
npx vp run dist:desktop:win:x64 > "$LOG" 2>&1
b=$?
tail -5 "$LOG"
[ "$b" -eq 0 ] || { echo "installer build failed (exit $b; log $LOG)"; exit 1; }
VERSION=$(node -p "require('./apps/desktop/package.json').version")
SETUP="release/Bridgecode-$VERSION-x64.exe"
powershell -NoProfile -Command "\$p = Start-Process -FilePath '$SETUP' -ArgumentList '/S','/currentuser' -Wait -PassThru; exit \$p.ExitCode" \
  || { echo "silent install failed"; exit 1; }
[ -f "$APP/Bridgecode.exe" ] || { echo "no installed app at $APP"; exit 1; }
mkdir -p "$(dirname "$STAMP")" && echo "$TREE" > "$STAMP"
echo "installed app built from tree $TREE"
