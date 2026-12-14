#!/usr/bin/env bash
set -e
cd "$(dirname "$0")/../../apps/server"
export BRIDGECODE_PACKAGE_ROOT="$PWD/../desktop/resources/bridgecode"
test -f "$BRIDGECODE_PACKAGE_ROOT/engine/engine.mjs"
npx vp test run --reporter=verbose src/bridgecode/answerSpan.test.ts
