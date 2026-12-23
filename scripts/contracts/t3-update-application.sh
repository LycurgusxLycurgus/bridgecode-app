#!/usr/bin/env bash
# The Bridge-eval application of a T3 update: one Bridge-eval case, taken by the updated app to its AUDIT.md.
#   bash scripts/contracts/t3-update-application.sh <the app's folder> <results folder> [prepare]
#   BRIDGE_EVAL  the folder of Bridge-eval's core
# Run nothing heavy beside it. Each call uses a new project folder outside this repository.
set -e
cd "$(dirname "$0")/../.."
root=$(cygpath -m "$PWD")
app=$(cygpath -am "$1")
out=$(cygpath -am "$2")
version=$(node -p 'require("./scripts/t3-base.json").version')
eval_core=${BRIDGE_EVAL:-$root/temporary/be17-app/core/bridge-eval}
[ -f "$eval_core/create.mjs" ] || { echo "Set BRIDGE_EVAL to Bridge-eval's core folder"; exit 1; }
export BRIDGECODE_PACKAGE_ROOT="$root/apps/desktop/resources/bridgecode"

try=$(date +%m%d-%H%M%S)
work=$root/temporary/t3-updates/application-$try
projects=$(cygpath -am ..)/bridgecode-application-$try
mkdir -p "$work/core"
cp -r "$eval_core" "$work/core/bridge-eval"
cat > "$work/package.ts" <<'TS'
const { pathToFileURL } = await import("node:url");
const { buildAppPackageSync } = await import(pathToFileURL(process.argv[2]!).href);
buildAppPackageSync({ packageRoot: process.argv[3], outDir: process.argv[4] });
TS
node "$work/package.ts" "$root/apps/server/src/bridgecode/appPackage.ts" "$app/resources/bridgecode" "$work/payload"
# The installer must carry the engine of this checkout, so its versions are what the plan requires.
node -e '
  const [from, to, app, payload, version] = process.argv.slice(1);
  const { readFileSync, writeFileSync } = require("fs");
  const values = { app: `${app}/resources/bridgecode`, folder: app, payload, version };
  const text = readFileSync(from, "utf8").replace(/\{\{(\w+)\}\}/g, (_, name) => values[name]);
  const plan = JSON.parse(text);
  for (const need of plan.requires) {
    const file = need.file.replace(values.app, process.env.BRIDGECODE_PACKAGE_ROOT);
    const read = (value, key) => value[key];
    need.equals = need.json.split(".").reduce(read, JSON.parse(readFileSync(file, "utf8")));
  }
  writeFileSync(to, JSON.stringify(plan));' \
  scripts/contracts/t3-update-application.json "$work/plan.json" "$app" "$work/payload" "$version"
node "$work/core/bridge-eval/create.mjs" "$work/plan.json"
node "$work/core/bridge-eval/folders.mjs" "$work/temporary/bridge-eval/bridgecode-app" "$projects" "$work/payload"
project=$projects/01-cheapgpt-backend
echo "Project: $project"
[ "$3" = prepare ] && exit 0

(cd apps/server && node scripts/verify-bridgecode-live.ts --app "$app" --out "$out" --timeout 3000 \
  --root codex --root-model gpt-6.1-terra --root-effort medium --extension cheapgpt:cheap \
  --project "$project" --prompt "Follow START.md in this folder.")
# Copied last, so a results folder with an audit is one that finished.
cp "$project/AUDIT.md" "$out/AUDIT.md"
