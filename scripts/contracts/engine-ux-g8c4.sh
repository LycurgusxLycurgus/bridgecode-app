#!/usr/bin/env bash
cd "$(dirname "$0")/../.." || { echo "FAIL G8.C4 cannot locate repository"; exit 1; }

failed=0
(cd packages/provider-core && npx vp test run src/server/mcpToolPresentation.test.ts) >&2 || failed=1
(cd packages/client-runtime && npx vp test run src/work-log/presentation.test.ts src/work-log/t3ToolSentences.test.ts) >&2 || failed=1

if ((failed)); then
  echo "FAIL G8.C4 Bridgecode work-log label checks failed"
  exit 1
fi
echo "PASS G8.C4"
