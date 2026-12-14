#!/usr/bin/env bash
# Law G2.C1 (app-464): the app ships Bridgecode 4.6.4-exp, changed only by its labelled substitutions,
# and the package's own suite passes on the shipped engine. The pin is the vendored tree.
cd "$(dirname "$0")/../.."
export BRIDGECODE_PACKAGE_ROOT="$PWD/apps/desktop/resources/bridgecode"
cd apps/server && npx vp test run --reporter=verbose src/bridgecode/packageVersion.test.ts src/bridgecode/appPackage.test.ts src/bridgecode/packageShippedDiff.test.ts src/bridgecode/packageFixtureDiff.test.ts
