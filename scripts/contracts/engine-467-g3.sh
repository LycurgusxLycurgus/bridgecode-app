#!/usr/bin/env bash
# G3: native dispatch laws (C1-C10, carried from app-464) and the 4.6.7 council retry (C15), asserted per ID.
cd "$(dirname "$0")/../.." || exit 1
export BRIDGECODE_PACKAGE_ROOT="$PWD/apps/desktop/resources/bridgecode"
node scripts/contracts/engine-467-ids.mjs apps/server G3.C1,G3.C2,G3.C3,G3.C4,G3.C5,G3.C6,G3.C7,G3.C8,G3.C9,G3.C10,G3.C15 \
  src/bridgecode/BridgecodeSpine.test.ts src/bridgecode/dispatchReclaim.test.ts src/bridgecode/providerRequest.test.ts \
  src/bridgecode/noShellLaunch.test.ts src/bridgecode/launchToolVisibility.test.ts src/mcp/McpHttpServer.test.ts src/mcp/OrchestratorMcpService.test.ts \
  src/bridgecode/bridgecodeLaunch.test.ts
