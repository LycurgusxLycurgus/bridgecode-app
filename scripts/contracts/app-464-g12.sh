#!/usr/bin/env bash
# G12 (app-464): G12.C1 asserted by the install and update fixtures of every edition; G12.C2 read
# from the installed app's Claude-root walk in temporary/app-464/walks/claude.
cd "$(dirname "$0")/../.."
r=0
(export BRIDGECODE_PACKAGE_ROOT="$PWD/apps/desktop/resources/bridgecode"; cd apps/server \
  && npx vp test run --reporter=verbose src/bridgecode/appInstall.earlierApp.test.ts -t "G12\.C1") || r=1
bash scripts/contracts/app-464-installed.sh || exit 1
(cd apps/server && node scripts/verify-bridgecode-live.ts --app "$LOCALAPPDATA/Programs/bridgecode" \
  --root claude --out "$OLDPWD/temporary/app-464/walks/claude") || r=1
exit $r
