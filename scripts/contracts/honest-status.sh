#!/usr/bin/env bash
set -e
cd "$(dirname "$0")/../.."
result=0
bash scripts/contracts/honest-status-law.sh || result=1
FX=$(mktemp -d)
trap 'rm -rf "$FX"' EXIT
here="$PWD/temporary/bridge-eval/replays"
bash "$here/make-fixture.sh" "$FX/fx" "$PWD"
cp "$here"/{replay.sh,sbnow.sh,sb.md,rubric.md,verdicts.md} "$FX/"
bash "$here/reset.sh" "$FX/fx" "$PWD/apps/desktop/resources/bridgecode/engine/engine.mjs"
(cd "$FX/fx" && bash "$here/replay-quiet.sh" "$FX/fx")
bash "$here/step14.sh" "$FX/fx" || result=1
exit "$result"
