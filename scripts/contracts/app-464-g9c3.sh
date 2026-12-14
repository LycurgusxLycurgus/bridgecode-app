#!/usr/bin/env bash
# Law G9.C3 (app-464): the edition offer, Codex only included, and every profile combination's roles
# as the shipped engine merges them. One verbose line per assertion; every part runs.
cd "$(dirname "$0")/../.."
export BRIDGECODE_PACKAGE_ROOT="$PWD/apps/desktop/resources/bridgecode"
r=0
(cd apps/server && npx vp test run --reporter=verbose src/bridgecode/profileCombinations.test.ts) || r=1
(cd apps/web && npx vp test run --project browser --reporter=verbose src/components/BridgecodeSetup.browser.test.tsx -t G9.C3) || r=1
exit $r
