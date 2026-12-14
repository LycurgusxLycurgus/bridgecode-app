#!/usr/bin/env bash
# Law G3.C1 (app-464): every accepted dispatch request ends with exactly one native child and one call ID, in place and independent.
cd "$(dirname "$0")/../../apps/server" && BRIDGECODE_PACKAGE_ROOT="$PWD/../desktop/resources/bridgecode" npx vp test run --reporter=verbose src/bridgecode/BridgecodeSpine.test.ts src/bridgecode/dispatchReclaim.test.ts -t "G3\.C1 "
