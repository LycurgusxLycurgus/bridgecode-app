#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")/../.."
node --input-type=module <<'NODE'
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const temp = mkdtempSync(join(tmpdir(), "app-update-rt3-"));
const resources = "apps/desktop/resources/bridgecode";
const overlay = "apps/server/src/bridgecode/appPackage.ts";
const env = { ...process.env, HOME: temp, USERPROFILE: temp, GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: join(temp, ".gitconfig"), XDG_CONFIG_HOME: temp };

function cli(root, pkg, command, ...args) {
  const r = spawnSync(process.execPath, [pkg.cli, command, ...args, "--project", root, "--json"],
    { cwd: root, env, encoding: "utf8" });
  if (r.error) throw r.error;
  if (command === "doctor" && r.stdout.trim()) {
    const report = JSON.parse(r.stdout);
    if (report.ok !== true)
      throw new Error(report.checks?.find(c => !c.ok)?.detail || r.stdout);
  }
  if (r.status !== 0) throw new Error(r.stderr.trim() || r.stdout.trim() || command + " failed");
}

let failure;
try {
  // The owner's real 4.6.4-exp-app.9 build (6db090f107); main later changed the payload under the same build (505eea040d). Use its own overlay, resolving Effect from the server as snapshot-app-build.ts does.
  const archive = execFileSync("git", ["archive", "6db090f107", resources, overlay], { maxBuffer: 1 << 30 });
  execFileSync("tar", ["-xf", "-"], { input: archive, cwd: temp });
  const current = pathToFileURL(overlay);
  const schema = pathToFileURL(createRequire(current).resolve("effect/Schema")).href;
  const old = join(temp, overlay);
  writeFileSync(old, readFileSync(old, "utf8").replace('"effect/Schema"', JSON.stringify(schema)));
  const main = (await import(pathToFileURL(old))).buildAppPackageSync({
    packageRoot: join(temp, resources), outDir: join(temp, "main"),
  });
  const tree = (await import(current)).buildAppPackageSync({
    packageRoot: resources, outDir: join(temp, "tree"),
  });

  for (const edition of ["exp", "claude", "codex"]) {
    const root = join(temp, edition);
    try {
      execFileSync("git", ["init", "-q", root], { cwd: temp, env });
      cli(root, main, "install", "--edition", edition, "--extension", "cheapgpt:cheap", "--no-hooks");
      cli(root, tree, "update");
      cli(root, tree, "doctor");
      // The dialog's Repair: the app reinstalls over the folder with its edition and extension.
      const again = join(temp, edition + "-repair");
      execFileSync("git", ["init", "-q", again], { cwd: temp, env });
      cli(again, main, "install", "--edition", edition, "--extension", "cheapgpt:cheap", "--no-hooks");
      cli(again, tree, "install", "--edition", edition, "--extension", "cheapgpt:cheap", "--no-hooks");
      cli(again, tree, "doctor");
    } catch (error) {
      failure ??= error;
    }
  }
} catch (error) {
  failure = error;
} finally {
  rmSync(temp, { recursive: true, force: true });
}
if (failure) {
  console.log("FAIL RT3: " + failure.message.trim().split(/\r?\n/)[0]);
  process.exitCode = 1;
} else console.log("PASS RT3");
NODE
