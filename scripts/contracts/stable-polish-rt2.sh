#!/usr/bin/env bash
set -e
cd "$(dirname "$0")/../../apps/desktop/resources/bridgecode"
node --test --test-name-pattern=RT2 test/answer-bind.test.mjs
