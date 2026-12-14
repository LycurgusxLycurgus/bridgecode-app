#!/usr/bin/env bash
# Law G15.C1 (engine-ux): a managed file, and the instruction file's managed block, stop an update or a
# repair only when they differ from their own install record: the variant fixture (app-fixes) and the
# owner's real app.9 build (RT3's script, 6db090f107).
cd "$(dirname "$0")" || exit 1
variant=$(bash app-fixes-g15c1.sh 2>&1); a=$?
echo "$variant" | grep -E "Tests |FAIL" | tail -3
real=$(bash app-build-update-rt3.sh 2>&1); b=$?
echo "$real" | sed 's/RT3/real app.9 build/'
if [ $a -eq 0 ] && [ $b -eq 0 ]; then echo "PASS G15.C1"; else echo "FAIL G15.C1"; exit 1; fi
