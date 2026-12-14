#!/usr/bin/env bash
set -e
cd "$(dirname "$0")/../../packages/client-runtime"
npx vp test run --reporter=verbose src/work-log/t3ToolSentences.test.ts
