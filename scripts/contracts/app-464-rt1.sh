#!/usr/bin/env bash
# Regression RT1 (app-464): a project an earlier app build installed updates to the shipped method.
set -e
cd "$(dirname "$0")/../.."
export BRIDGECODE_PACKAGE_ROOT="$PWD/apps/desktop/resources/bridgecode"
cd apps/server && npx vp test run --reporter=verbose src/bridgecode/appInstall.earlierApp.test.ts -t "RT1 "
