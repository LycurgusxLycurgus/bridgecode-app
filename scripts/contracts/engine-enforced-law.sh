#!/usr/bin/env bash
cd "$(dirname "$0")/../../apps/server" || exit 1
npx vp test run --reporter=verbose src/mcp/delegateGuard.test.ts
