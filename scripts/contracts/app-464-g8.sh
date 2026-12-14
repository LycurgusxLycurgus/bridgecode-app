#!/usr/bin/env bash
# G8 (app-464): G8.C3 read from the installed app: the identity scan of the shipped icons, then the UI
# walk's frames (window, About, settings in light and dark, the 16 px mark) in temporary/app-464/ui-walk.
cd "$(dirname "$0")/../.."
r=0
node --test scripts/bridgecode-identity-scan.test.mjs || r=1
bash scripts/contracts/app-464-installed.sh || exit 1
rm -rf temporary/app-464/ui-walk
node apps/desktop/scripts/verify-bridgecode-ui.mjs --out temporary/app-464/ui-walk || r=1
exit $r
