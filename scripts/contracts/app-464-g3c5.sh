#!/usr/bin/env bash
# Law G3.C5 (app-464): every call reaches its provider as the call the engine made.
cd "$(dirname "$0")/../../apps/server" && BRIDGECODE_PACKAGE_ROOT="$PWD/../desktop/resources/bridgecode" npx vp test run --reporter=verbose src/bridgecode/BridgecodeSpine.test.ts src/bridgecode/providerRequest.test.ts -t "G3\.C5 "
