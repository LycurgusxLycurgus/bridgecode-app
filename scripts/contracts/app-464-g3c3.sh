#!/usr/bin/env bash
# Law G3.C3 (app-464): each child writes only where its role allows; an in-place reviewer's write voids its judging.
cd "$(dirname "$0")/../../apps/server" && BRIDGECODE_PACKAGE_ROOT="$PWD/../desktop/resources/bridgecode" npx vp test run --reporter=verbose src/bridgecode/BridgecodeSpine.test.ts -t "G3\.C3 "
