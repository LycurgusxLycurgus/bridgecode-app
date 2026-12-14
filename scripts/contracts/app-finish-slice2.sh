#!/usr/bin/env bash
# Contract check of app-finish slice 2: G9.C1's server half, one verbose test line per assertion.
: "${BRIDGECODE_PACKAGE_ROOT:?set BRIDGECODE_PACKAGE_ROOT to the pinned Bridgecode package, or the package tests skip}"
cd "$(dirname "$0")/../../apps/server"
npx vp test run --reporter=verbose src/bridgecode/installCountdown.test.ts
