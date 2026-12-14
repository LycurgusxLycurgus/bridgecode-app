#!/usr/bin/env bash
# G13 (app-464): G13.C1 asserted by the Codex root's thread tests; G13.C2 read from the installed
# app's Codex-root walk in temporary/app-464/walks/codex.
cd "$(dirname "$0")/../.."
r=0
(export BRIDGECODE_PACKAGE_ROOT="$PWD/apps/desktop/resources/bridgecode"; cd apps/server \
  && npx vp test run --reporter=verbose src/bridgecode/codexRootFlow.test.ts) || r=1
bash scripts/contracts/app-464-installed.sh || exit 1
(cd apps/server && node scripts/verify-bridgecode-live.ts --app "$LOCALAPPDATA/Programs/bridgecode" \
  --root codex --out "$OLDPWD/temporary/app-464/walks/codex") || r=1
exit $r
