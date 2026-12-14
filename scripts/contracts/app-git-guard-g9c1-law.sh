#!/usr/bin/env bash
# G9.C1's law: before anything is written the popup states what the install writes (a folder without Git included),
# and a cancel at any moment before zero leaves every folder kind byte-identical.
cd "$(dirname "$0")/../.." || exit 1
export BRIDGECODE_PACKAGE_ROOT="$PWD/apps/desktop/resources/bridgecode"
r=0
(cd apps/web && npx vp test run --project browser --reporter=verbose src/components/BridgecodeSetup.noGit.browser.test.tsx) || r=1
(cd apps/server && npx vp test run --reporter=verbose src/bridgecode/installCountdown.test.ts -t "G9.C1 cancelling") || r=1
exit $r
