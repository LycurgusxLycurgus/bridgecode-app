#!/usr/bin/env bash
# G9 (app-git-guard): the install flow's server half (countdown on every folder kind, failures, declined folders)
# and its popup (the folder without Git, choice, confirmation).
cd "$(dirname "$0")/../.." || exit 1
export BRIDGECODE_PACKAGE_ROOT="$PWD/apps/desktop/resources/bridgecode"
r=0
(cd apps/server && npx vp test run --reporter=verbose src/bridgecode/installCountdown.test.ts src/bridgecode/installFailures.test.ts src/bridgecode/declinedNotice.test.ts src/bridgecode/openProject.test.ts src/bridgecode/profileCombinations.test.ts) || r=1
(cd apps/web && npx vp test run --project unit --project browser --reporter=verbose src/components/BridgecodeSetup.browser.test.tsx src/components/BridgecodeSetup.logic.test.ts) || r=1
exit $r
