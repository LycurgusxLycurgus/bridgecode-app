#!/usr/bin/env bash
set -e
cd "$(dirname "$0")/../../apps/desktop/resources/bridgecode"
node --test --test-name-pattern "G21\.C[12]" test/save-guard.test.mjs
