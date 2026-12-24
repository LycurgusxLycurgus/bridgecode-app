#!/usr/bin/env bash
# G26.C2: the app never upgrades a database without first leaving a complete copy at its earlier version.
cd "$(dirname "$0")/../../apps/server" && npx vp test run --reporter=verbose src/bridgecode/databaseCopy.test.ts -t "G26.C2"
