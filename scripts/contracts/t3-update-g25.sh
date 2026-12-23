#!/usr/bin/env bash
# G25: the update script in a small repository that holds each case (C1, C2, C5). C3 is read in the
# rehearsal's record and C4 in the guideline and the last update's record.
cd "$(dirname "$0")/../.." || exit 1
out=temporary/t3-updates/g25
mkdir -p "$out"
node --test scripts/t3-update.test.mjs > "$out/script.log" 2>&1
r=0
for id in C1 C2 C5; do
  if grep -q "✔ G25\.$id " "$out/script.log" && ! grep -q "✖ G25\.$id " "$out/script.log"; then
    echo "PASS G25.$id"
  else
    echo "FAIL G25.$id"
    r=1
  fi
done
exit "$r"
