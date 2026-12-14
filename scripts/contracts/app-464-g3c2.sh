#!/usr/bin/env bash
# Law G3.C2 (app-464): the child runs in the engine-assigned checkout at its real path, in place and independent.
cd "$(dirname "$0")/../../apps/server" && BRIDGECODE_PACKAGE_ROOT="$PWD/../desktop/resources/bridgecode" npx vp test run --reporter=verbose src/bridgecode/BridgecodeSpine.test.ts -t "G3\.C2 "
