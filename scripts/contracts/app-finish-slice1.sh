#!/usr/bin/env bash
# Contract check of app-finish slice 1: one verbose test line per criterion ID (G8.C1, G9.C2, G9.C3, G10.C1).
# Every part runs even when an earlier one fails, so each ID shows its own result.
: "${BRIDGECODE_PACKAGE_ROOT:?set BRIDGECODE_PACKAGE_ROOT to the pinned Bridgecode package, or the package tests skip}"
cd "$(dirname "$0")/../.."
r=0
(cd apps/desktop && npx vp test run --reporter=verbose src/app/DesktopIdentity.test.ts) || r=1
(cd packages/shared && npx vp test run --config ../../vite.config.ts --reporter=verbose src/appLinkScheme.test.ts) || r=1
(cd scripts && npx vp test run --config ../vite.config.ts --reporter=verbose build-desktop-artifact.test.ts -t G8.C1) || r=1
(cd apps/server && npx vp test run --reporter=verbose src/bridgecode/profileCombinations.test.ts src/bridgecode/engineReport.test.ts src/bridgecode/openProject.test.ts src/bridgecode/installFailures.test.ts) || r=1
(cd apps/web && npx vp test run --reporter=verbose src/components/settings/EngineSettings.test.tsx) || r=1
(cd apps/web && npx vp test run --project browser --reporter=verbose src/components/BridgecodeSetup.browser.test.tsx -t G9.C3) || r=1
exit $r
