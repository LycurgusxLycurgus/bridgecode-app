// G15.C1 (app-fixes), on the real input: a copy of the user's codex_iteration method install (installed
// 2026-12-05 by the variant 4.6.1-app.4 build) updated by this tree's app package, as the app runs it.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeChildProcess from "node:child_process";
import { buildAppPackageSync } from "../../apps/server/src/bridgecode/appPackage.ts";

const repoRoot = NodePath.resolve(import.meta.dirname, "..", "..");
const source =
  "C:/Users/Baham/Downloads/circuit-flow-test/opencode/bc-codex-v4-beta/codex_iteration";
const work = NodePath.join(repoRoot, "temporary", "app-fixes", "real-copy");
NodeFS.rmSync(work, { recursive: true, force: true });
const copy = NodePath.join(work, "codex_iteration");
for (const entry of [".bridgecode", "bridgecode", "CLAUDE.md", "README_HUMAN.txt"])
  NodeFS.cpSync(NodePath.join(source, entry), NodePath.join(copy, entry), { recursive: true });
const metaPath = NodePath.join(copy, ".bridgecode", "installation.json");
const meta = JSON.parse(NodeFS.readFileSync(metaPath, "utf8"));
const before = meta.version;
// The record names its folder; the copy lives elsewhere (the only change made to the copy).
NodeFS.writeFileSync(
  metaPath,
  `${JSON.stringify({ ...meta, projectRoot: NodePath.resolve(copy) }, null, 2)}\n`,
);
const pkg = buildAppPackageSync({
  packageRoot: NodePath.join(repoRoot, "apps", "desktop", "resources", "bridgecode"),
  outDir: NodePath.join(work, "package"),
});
const cli = (...args) =>
  NodeChildProcess.spawnSync(process.execPath, [pkg.cli, ...args, "--project", copy, "--json"], {
    encoding: "utf8",
  });
const update = cli("update");
const doctor = cli("doctor");
let ok = false;
try {
  ok = JSON.parse(doctor.stdout).ok === true;
} catch {}
const after = JSON.parse(NodeFS.readFileSync(metaPath, "utf8")).version;
console.log(
  `G15.C1 real codex_iteration copy: ${before} → ${after} · update exit ${update.status}${update.status ? ` (${(update.stderr || update.stdout).trim().slice(0, 160)})` : ""} · doctor ${ok ? "ok" : "FAILED"}`,
);
process.exit(update.status === 0 && ok ? 0 : 1);
