#!/usr/bin/env bash
set -e
cd "$(dirname "$0")/../../apps/desktop/resources/bridgecode"
node --test test/save-guard.test.mjs
