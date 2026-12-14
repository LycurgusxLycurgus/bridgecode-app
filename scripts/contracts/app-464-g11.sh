#!/usr/bin/env bash
# G11 (app-464): each ordinary shell launch of an agent is refused, in Claude and Codex root
# environments, as real processes. The walks' children.json (G12, G13) shows the native children.
cd "$(dirname "$0")/../.."
export BRIDGECODE_PACKAGE_ROOT="$PWD/apps/desktop/resources/bridgecode"
cd apps/server && npx vp test run --reporter=verbose src/bridgecode/agentShims.test.ts src/bridgecode/agentShellGuard.test.ts
