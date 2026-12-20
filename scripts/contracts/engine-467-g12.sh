#!/usr/bin/env bash
cd "$(dirname "$0")/../.." || exit 1
export BRIDGECODE_PACKAGE_ROOT="$PWD/apps/desktop/resources/bridgecode"
export BRIDGECODE_ISSUE_SINK="C:/Users/Baham/Downloads/circuit-flow-test/opencode/bc-codex-v4-beta/codex_iteration/core/bridge-eval/tools/issue-sink.mjs"
r=0
if (cd apps/server && npx vp test run src/bridgecode/appInstall.earlierApp.test.ts -t 'G12\.C1'); then echo 'PASS G12.C1'; else echo 'FAIL G12.C1'; r=1; fi
if (cd apps/server && npx vp test run src/bridgecode/BridgecodeSpine.test.ts -t 'G12\.C3'); then echo 'PASS G12.C3'; else echo 'FAIL G12.C3'; r=1; fi
if [[ "$ENGINE467_SKIP_LIVE" != 1 ]]; then
  (cd apps/server && node scripts/verify-bridgecode-live.ts --app "$LOCALAPPDATA/Programs/bridgecode" --root claude --out "$OLDPWD/temporary/engine-467-walks/claude" --root-model claude-sonnet-5-5 --root-effort medium --roles "$OLDPWD/scripts/contracts/engine-467-walk-roles.json") || r=1
fi
exit "$r"
