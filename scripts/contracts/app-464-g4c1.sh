#!/usr/bin/env bash
# Law G4.C1 (app-464): the shipped engine reads the user's four answers only from replies the app signed.
cd "$(dirname "$0")/../../apps/server" && npx vp test run --reporter=verbose src/bridgecode/signedAnswers.test.ts
