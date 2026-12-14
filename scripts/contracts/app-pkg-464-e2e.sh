#!/usr/bin/env bash
# app-pkg-464 E2E: the installer built from this tree and installed silently (app-464-installed.sh); then the
# installed app, on a temporary app home, installs Bridgecode into a fresh test project for each root's edition
# (claude → exp, codex → codex), and the app package's doctor passes there. No model runs (--install-only).
cd "$(dirname "$0")/../.."
bash scripts/contracts/app-464-installed.sh || exit 1
r=0
for root in claude codex; do
  (cd apps/server && node scripts/verify-bridgecode-live.ts --app "$LOCALAPPDATA/Programs/bridgecode" \
    --root "$root" --install-only --timeout 600 --out "$OLDPWD/temporary/app-pkg-464/e2e/$root") || r=1
done
exit $r
