#!/usr/bin/env bash
# app-464 cheap checks: typecheck, lint and the tests the 4.6.4-exp spine change can affect.
set -e
cd "$(dirname "$0")/../.."
npx vp run typecheck
npx vp lint apps/server/src apps/web/src
node --test scripts/bridgecode-identity-scan.test.mjs
export BRIDGECODE_PACKAGE_ROOT="$PWD/apps/desktop/resources/bridgecode"
(cd apps/server && npx vp test run src/bridgecode src/mcp/McpHttpServer.test.ts src/mcp/OrchestratorMcpService.test.ts src/orchestration-v2/ProviderEventIngestor.test.ts src/orchestration-v2/RuntimePolicy.test.ts src/orchestration-v2/Adapters/CodexAdapterV2.test.ts)
(cd apps/web && npx vp test run src/components/settings/EngineSettings.test.tsx)
