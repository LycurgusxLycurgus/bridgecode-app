#!/usr/bin/env bash
# G15 (app-fixes): the fixture tests built from the variant app build (G15.C1–C3), the failed dialog in
# the browser (G15.C2), and the real codex_iteration copy updated by this tree's package (G15.C1).
cd "$(dirname "$0")/../.."
export BRIDGECODE_PACKAGE_ROOT="$PWD/apps/desktop/resources/bridgecode"
r=0
(cd apps/server && npx vp test run --reporter=verbose src/bridgecode/appInstall.variant.test.ts src/bridgecode/appInstall.leaveRepair.test.ts) || r=1
(cd apps/web && npx vp test run --reporter=verbose src/components/BridgecodeSetup.browser.test.tsx -t "G15.C2") || r=1
node scripts/contracts/app-fixes-realcopy.mjs || r=1
exit $r
