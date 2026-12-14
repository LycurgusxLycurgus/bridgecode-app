#!/usr/bin/env bash
set -e
cd "$(dirname "$0")/../../apps/server"
export BRIDGECODE_PACKAGE_ROOT="$PWD/../desktop/resources/bridgecode"
test -f "$BRIDGECODE_PACKAGE_ROOT/engine/engine.mjs"
status=0
npx vp test run --reporter=verbose src/bridgecode/BridgecodeSpine.test.ts src/bridgecode/signedAnswers.test.ts -t 'G(4|22)\.' || status=1
cd "$BRIDGECODE_PACKAGE_ROOT"
node --test test/answer-bind.test.mjs || status=1
exit "$status"
