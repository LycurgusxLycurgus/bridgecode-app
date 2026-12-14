// G17.C2 (app-git-guard): the app's engine, installed by the app's package into a folder with no Git
// repository and into one whose repository has no commit, refuses `init` before it creates anything,
// and its refusal names the fix.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeChildProcess from "node:child_process";
import * as NodeOS from "node:os";
import { buildAppPackageSync } from "../../apps/server/src/bridgecode/appPackage.ts";

const repo = NodePath.resolve(import.meta.dirname, "..", "..");
// Outside every repository: a folder inside this one would find this repository's Git.
const work = NodeFS.realpathSync.native(
  NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bc-git-guard-")),
);
const inRepo = NodeChildProcess.spawnSync("git", ["rev-parse", "--show-toplevel"], {
  cwd: work,
  encoding: "utf8",
});
if (inRepo.status === 0) {
  console.log(
    `× G17.C2 the scratch folder ${work} is inside the repository ${inRepo.stdout.trim()}`,
  );
  process.exit(1);
}
const pkg = buildAppPackageSync({
  packageRoot: NodePath.join(repo, "apps", "desktop", "resources", "bridgecode"),
  outDir: NodePath.join(work, "package"),
});
const run = (cwd, file, args) =>
  NodeChildProcess.spawnSync(file, args, { cwd, encoding: "utf8", windowsHide: true });
let failed = false;
for (const kind of ["no repository", "a repository with no commit"]) {
  const project = NodePath.join(work, kind.replaceAll(" ", "-"));
  NodeFS.mkdirSync(project, { recursive: true });
  NodeFS.writeFileSync(NodePath.join(project, "index.html"), "<p>a product</p>\n");
  if (kind !== "no repository") run(project, "git", ["init", "-q"]);
  const installed = run(project, process.execPath, [
    pkg.cli,
    "install",
    "--edition",
    "codex",
    "--project",
    project,
  ]);
  if (installed.status !== 0) {
    console.log(
      `× G17.C2 ${kind}: install failed (${(installed.stderr || installed.stdout).trim().slice(0, 300)})`,
    );
    failed = true;
    continue;
  }
  const r = run(project, process.execPath, [
    NodePath.join(project, ".bridgecode", "engine", "engine.mjs"),
    "init",
    "KNOWN_SOLUTION",
    "probe",
    "a first task",
  ]);
  const out = `${r.stdout}${r.stderr}`.trim();
  const branch = run(project, "git", ["rev-parse", "-q", "--verify", "refs/heads/bc/probe"]);
  const problems = [
    r.status !== 0 && /^REFUSED/mu.test(out) ? null : "init did not refuse",
    /git init/u.test(out) && /commit/iu.test(out)
      ? null
      : "the refusal names no repository and first commit",
    /ask the user/iu.test(out) ? null : "the refusal does not say to ask the user",
    NodeFS.existsSync(NodePath.join(project, "agentic", "tasks", "probe"))
      ? "a task record was created"
      : null,
    branch.status === 0 ? "a task branch was created" : null,
  ].filter(Boolean);
  failed ||= problems.length > 0;
  console.log(
    `${problems.length ? "×" : "✓"} G17.C2 ${kind}: ${problems.length ? problems.join("; ") : "refused, named the fix, created nothing"} · engine said: ${out.split("\n")[0].slice(0, 240)}`,
  );
}
process.exit(failed ? 1 : 0);
