#!/usr/bin/env bash
# G23.C2: the package content hash recorded in architecture Harness matches the shipped package tree.
cd "$(dirname "$0")/../.." || exit 1
export BRIDGECODE_PACKAGE_ROOT="$PWD/apps/desktop/resources/bridgecode"
if (cd apps/server && npx vp test run src/bridgecode/packageShippedDiff.test.ts) >/dev/null 2>&1; then echo "PASS G23.C2"; else echo "FAIL G23.C2 the recorded package hash differs from the shipped tree"; exit 1; fi
