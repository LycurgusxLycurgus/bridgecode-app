#!/usr/bin/env bash
# G26: the app on the T3 release in scripts/t3-base.json.
#   T3_UPDATE_BEFORE   the ref of the app before the update
#   T3_UPDATE_APP      the new app's folder: the installer's own files, built when missing.
#                      After a change to the app's source, delete it, so the next run tests that change.
#   BUILD_VERSION      the name of the build, needed when it is built
#   T3_UPDATE_EARLIER  the earlier app's folder: the installed one, unless the new app is installed already
#   T3_UPDATE_DATABASE a database the earlier app wrote; it is only read
# Types are not checked again: the whole-repo `vp check` of the guide's step 4 is clean by now.
# C1 and C2 are asserted, C4 is used by hand. C3 is read in home.txt, C5 in tests.txt and C6 in hosts.txt.
cd "$(dirname "$0")/../.." || exit 1
root=$PWD
out=$root/temporary/t3-updates/g26
version=$(node -p 'require("./scripts/t3-base.json").version')
before=${T3_UPDATE_BEFORE:-before-t3-$version}
app=${T3_UPDATE_APP:-$root/temporary/t3-updates/app-$version}
earlier=${T3_UPDATE_EARLIER:-$LOCALAPPDATA/Programs/bridgecode}
database=${T3_UPDATE_DATABASE:-$LOCALAPPDATA/Temp/bc-home-source/statev2.sqlite}
export BRIDGECODE_PACKAGE_ROOT="$root/apps/desktop/resources/bridgecode"
mkdir -p "$out"
rm -f "$out"/*.result
part() { # name, command...
  local name=$1
  shift
  if "$@" > "$out/$name.log" 2>&1; then echo ok; else echo failed; fi > "$out/$name.result"
  ended "$name"
}
# How long the whole run had taken when a part ended; the next update's record compares it.
ended() { echo "$((SECONDS / 60)) min: $1 ended"; }

versions() {
  node -e '
    const read = (path) => JSON.parse(require("fs").readFileSync(path, "utf8")).version;
    const versions = ["scripts/t3-base.json", "apps/server/package.json", "apps/desktop/package.json", "apps/web/package.json"].map(read);
    console.log(versions.join(" "));
    process.exit(new Set(versions).size === 1 ? 0 : 1);'
}
# Reads paths and prints those not identical to T3's; Git's own diff would skip a file not added yet.
ours() {
  local pin
  pin=$(node -p 'require("./scripts/t3-base.json").commit')
  while read -r file; do
    [ "$(git rev-parse -q --verify "$pin:$file")" = "$(git hash-object "$file")" ] || echo "ours: $file"
  done
}
# A failing test in a file identical to T3's is T3's, and C5 compares those with unmodified T3.
tests() { # app, folders...
  local app=$1 log
  shift
  log=$(mktemp)
  (cd "apps/$app" && npx vp test run "$@" 2>&1) | tee "$log"
  grep -qE '^ *Tests .* passed' "$log" && ! grep -q 'Unhandled Error' "$log" || return 1
  sed -nE 's/^ FAIL +(\|[a-z]+\| )?([^ ]+).*/\2/p' "$log" | sort -u |
    sed "s#^#apps/$app/#" | ours | { ! grep .; }
}
web() { tests web --project unit src/components/settings src/components/BridgecodeSetup.logic.test.ts src/components/sidebar; }
# The server runs its test files one at a time, so four groups run side by side.
server() {
  local i pids=() bad=0
  for i in 1 2 3 4; do
    tests server src/bridgecode src/mcp --shard="$i/4" &
    pids+=($!)
  done
  for i in "${pids[@]}"; do wait "$i" || bad=1; done
  return "$bad"
}

part versions versions
part check node scripts/t3-update.mjs check "$before"
part server server
part web web
part copy bash scripts/contracts/t3-update-copy.sh
r=0
# Names each part that did not pass; one without a result did not pass either.
passed() { # criterion, parts...
  local id=$1 verdict=PASS name
  shift
  for name in "$@"; do
    [ "$(cat "$out/$name.result")" = ok ] || { echo "not passed: $name"; verdict=FAIL; }
  done
  echo "$verdict $id"
  [ "$verdict" = PASS ] || r=1
}
passed G26.C1 versions check server web
passed G26.C2 copy

build() {
  local name=${BUILD_VERSION:?name the build, such as 1.2.3-engine.4} zip stage
  zip=$(printf %s "$root"/node_modules/.pnpm/electron-winstaller@*/node_modules/electron-winstaller/vendor/7z-x64.exe)
  stage=$(mktemp -d)
  node scripts/build-desktop-artifact.ts --platform win --target nsis --arch x64 --build-version "$name" &&
    "$zip" x -y "-o$(cygpath -m "$stage")" "release/Bridgecode-$name-x64.exe" '$PLUGINSDIR/app-64.7z' &&
    "$zip" x -y "-o$(cygpath -m "$app")" "$(cygpath -m "$stage")/\$PLUGINSDIR/app-64.7z"
  local done=$?
  rm -r "$stage"
  return $done
}
[ -d "$app" ] || part build build
[ -f "$app/resources/server.asar" ] || { echo "No app to test; read $out/build.log"; exit 1; }
node scripts/contracts/t3-update-home.mjs "$earlier" "$app" "$database" "$out" || r=1
ended "saved data, forward and back"

# G26.C4, a real conversation with Claude and another with Codex, is done by hand: step 5 of the guide.
exit "$r"
