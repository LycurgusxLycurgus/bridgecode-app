#!/usr/bin/env bash
# Law G10.C1 (app-464): every value the Engine section shows equals the project's own engine and doctor report.
set -e
cd "$(dirname "$0")/../.."
export BRIDGECODE_PACKAGE_ROOT="$PWD/apps/desktop/resources/bridgecode"
(cd apps/server && npx vp test run --reporter=verbose src/bridgecode/engineReport.test.ts -t "G10\.C1 ")
(cd apps/web && npx vp test run --reporter=verbose src/components/settings/EngineSettings.test.tsx -t "G10\.C1 ")
