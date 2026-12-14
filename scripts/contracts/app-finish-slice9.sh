#!/usr/bin/env bash
# Contract check of app-finish slice 9: G2.C1, G9.C5 and G5.C2, G9.C3, one verbose test line per assertion.
: "${BRIDGECODE_PACKAGE_ROOT:?set BRIDGECODE_PACKAGE_ROOT to the pinned Bridgecode package, or the package test skips}"
root="$(cd "$(dirname "$0")/../.." && pwd)"
status=0
cd "$root/apps/server"
npx vp test run --reporter=verbose src/bridgecode/vendoredPackage.test.ts src/bridgecode/declinedNotice.test.ts || status=1
cd "$root/apps/web"
npx vp test run --reporter=verbose src/components/BridgecodeSetup.logic.test.ts || status=1
npx vp test run --reporter=verbose src/components/BridgecodeSetup.browser.test.tsx -t "G9.C3 turning a runnable" || status=1
exit $status
