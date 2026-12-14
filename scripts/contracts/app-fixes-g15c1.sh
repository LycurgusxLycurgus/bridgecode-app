#!/usr/bin/env bash
# Law G15.C1 (app-fixes): a managed file stops an update only when it differs from its own install record.
cd "$(dirname "$0")/../../apps/server" && npx vp test run --reporter=verbose src/bridgecode/appInstall.variant.test.ts -t "law G15.C1"
