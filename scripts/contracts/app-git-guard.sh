#!/usr/bin/env bash
# G17 (app-git-guard): the server's install into folders without Git, then the engine's init there (G17.C1),
# and the agent's PATH order for node, codex and claude (G17.C3).
cd "$(dirname "$0")/../.." || exit 1
export BRIDGECODE_PACKAGE_ROOT="$PWD/apps/desktop/resources/bridgecode"
cd apps/server && npx vp test run --reporter=verbose src/bridgecode/installNoGit.test.ts src/bridgecode/agentPath.test.ts
