#!/usr/bin/env bash
# Law G3.C10 (app-464): the dispatch tool refuses root overrides; the root's one checkout choice is the engine's independence flag.
cd "$(dirname "$0")/../../apps/server" && BRIDGECODE_PACKAGE_ROOT="$PWD/../desktop/resources/bridgecode" npx vp test run --reporter=verbose src/bridgecode/BridgecodeSpine.test.ts -t "G3\.C10 "
