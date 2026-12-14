#!/usr/bin/env bash
# app-git-guard E2E: the installer built from this tree and installed silently (app-464-installed.sh); then the
# installed app, on a temporary app home, installs Bridgecode into a test project that has no Git repository,
# for each root's edition; the install creates the folder's own repository, the doctor passes, and the
# engine's init starts a task there. No model runs (--install-only).
cd "$(dirname "$0")/../.."
bash scripts/contracts/app-464-installed.sh || exit 1
r=0
for root in claude codex; do
  (cd apps/server && node scripts/verify-bridgecode-live.ts --app "$LOCALAPPDATA/Programs/bridgecode" \
    --root "$root" --install-only --no-git --timeout 600 --out "$OLDPWD/temporary/app-git-guard/e2e/$root") || r=1
done
exit $r
