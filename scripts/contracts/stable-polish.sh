#!/usr/bin/env bash
set -e
cd "$(dirname "$0")/../../apps/desktop/resources/bridgecode"
node --test test/status-after-done.test.mjs test/answer-bind.test.mjs test/honest-status.test.mjs
