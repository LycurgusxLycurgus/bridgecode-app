#!/usr/bin/env bash
# G10: the Engine section's values equal the project's engine and doctor report (C1, carried from app-464); the edition is named Fusion (C2).
cd "$(dirname "$0")/../.." || exit 1
export BRIDGECODE_PACKAGE_ROOT="$PWD/apps/desktop/resources/bridgecode"
# Use installed Chromium Edge when the Playwright download cache is unavailable.
edge="C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"
if [[ -z "$PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH" && -f "$edge" ]] &&
   ! (cd apps/web && node -e 'process.exit(require("node:fs").existsSync(require("playwright").chromium.executablePath()) ? 0 : 1)'); then
  export PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH="$edge"
fi
r=0
node scripts/contracts/engine-467-ids.mjs apps/server G10.C1 src/bridgecode/engineReport.test.ts >/tmp/g10c1-server.txt; s=$?
node scripts/contracts/engine-467-ids.mjs apps/web G10.C1 src/components/settings/EngineSettings.test.tsx >/tmp/g10c1-web.txt; w=$?
cat /tmp/g10c1-server.txt /tmp/g10c1-web.txt | grep -E '^(PASS|FAIL) ' | sed 's/^/  /'
if [[ $s == 0 && $w == 0 ]]; then echo "PASS G10.C1"; else echo "FAIL G10.C1"; r=1; fi
if (cd apps/web && npx vp test run EngineSettings BridgecodeSetup); then echo "PASS G10.C2"; else echo "FAIL G10.C2"; r=1; fi
exit "$r"
