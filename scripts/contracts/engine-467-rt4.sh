#!/usr/bin/env bash
# RT4 (engine-467): program source is not read as shell text; the 4.6.7 engine's own commands pass the shell-launch guard, launches in scripts stay refused.
cd "$(dirname "$0")/../../apps/server" && npx vp test run --reporter=verbose src/bridgecode/agentShellGuard.test.ts -t "RT4 "
