// G16 (app-pkg-464): the bundled package against this repo's method install (G16.C1), the editions'
// shared policy passages (G16.C2), and the app's package on real projects (G16.C3).
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeChildProcess from "node:child_process";
import {
  APP_PACKAGE_VERSION,
  buildAppPackageSync,
} from "../../apps/server/src/bridgecode/appPackage.ts";

const repo = NodePath.resolve(import.meta.dirname, "..", "..");
const pkgRoot = NodePath.join(repo, "apps", "desktop", "resources", "bridgecode");
const read = (p) => NodeFS.readFileSync(p, "utf8").replace(/\r\n/g, "\n");
const mark = (ok, id, text) => console.log(`${ok ? "✓" : "×"} ${id} ${text}`);
let failed = false;
const report = (ok, id, text) => {
  failed ||= !ok;
  mark(ok, id, text);
};

// G16.C1: each package file the install carries, compared with the install's
const managed = (t) =>
  t
    .replace(/^[\s\S]*?<!-- bridgecode:managed:start[^\n]*\n/, "")
    .replace(/<!-- bridgecode:managed:end -->[\s\S]*$/, "");
const pairs = [
  ["engine/engine.mjs", ".bridgecode/engine/engine.mjs"],
  ["hooks/bridgecode-turn.mjs", ".claude/hooks/bridgecode-turn.mjs"],
  ...NodeFS.readdirSync(NodePath.join(repo, ".bridgecode/engine/cards")).map((f) => [
    `engine/cards/${f}`,
    `.bridgecode/engine/cards/${f}`,
  ]),
  ...NodeFS.readdirSync(NodePath.join(repo, "bridgecode"))
    .filter((f) => f.endsWith(".md"))
    .map((f) => [`bridgecode/${f}`, `bridgecode/${f}`]),
];
const differ = pairs
  .filter(
    ([p, i]) =>
      !NodeFS.existsSync(NodePath.join(pkgRoot, p)) ||
      read(NodePath.join(pkgRoot, p)) !== read(NodePath.join(repo, i)),
  )
  .map(([p]) => p);
if (
  managed(read(NodePath.join(pkgRoot, "editions/exp/CLAUDE.md"))).trim() !==
  managed(read(NodePath.join(repo, "CLAUDE.md"))).trim()
)
  differ.push("editions/exp/CLAUDE.md");
const extra = NodeFS.readdirSync(NodePath.join(pkgRoot, "engine/cards")).filter(
  (f) => !pairs.some(([p]) => p === `engine/cards/${f}`),
);
report(
  !differ.length && !extra.length,
  "G16.C1",
  `package against this repo's install: ${pairs.length + 1} files compared · ${differ.length ? "differ: " + differ.join(", ") : "none differ"}${extra.length ? " · cards only in the package: " + extra.join(", ") : ""}`,
);

// G16.C2: the 5b2 passages of the exp policy, word for word, in the claude and codex editions
const policy = read(NodePath.join(repo, "CLAUDE.md")).split("\n");
const starts = [
  "**The debug sub-loop,**",
  "| debug records under",
  "Two kinds. **Formalized**",
  "- Determinization,",
  "- Reconstruction over the source",
];
const passages = starts.map(
  (s) => policy.find((l) => l.startsWith(s)) ?? `(missing from CLAUDE.md: ${s})`,
);
for (const ed of ["claude/CLAUDE.md", "codex/AGENTS.md"]) {
  const text = read(NodePath.join(pkgRoot, "editions", ed));
  const missing = starts.filter((_, i) => !text.includes(passages[i]));
  report(
    !missing.length,
    "G16.C2",
    `${ed}: ${passages.length - missing.length}/${passages.length} passages${missing.length ? " · missing or different: " + missing.join(" | ") : ""}`,
  );
}

// G16.C3: the app's own package on the user's real project (a copy) and on fresh installs
const work = NodePath.join(repo, "temporary", "app-pkg-464", "run");
NodeFS.rmSync(work, { recursive: true, force: true });
const pkg = buildAppPackageSync({ packageRoot: pkgRoot, outDir: NodePath.join(work, "package") });
const cli = (project, ...args) =>
  NodeChildProcess.spawnSync(process.execPath, [pkg.cli, ...args, "--project", project, "--json"], {
    encoding: "utf8",
  });
const doctorOk = (project) => {
  const r = cli(project, "doctor");
  try {
    const j = JSON.parse(r.stdout);
    return j.ok === true ? "ok" : `FAILED (${JSON.stringify(j).slice(0, 300)})`;
  } catch {
    return `FAILED (${(r.stderr || r.stdout).trim().slice(0, 300)})`;
  }
};
const source =
  "C:/Users/Baham/Downloads/circuit-flow-test/opencode/bc-codex-v4-beta/codex_iteration";
const copy = NodePath.join(work, "codex_iteration");
for (const entry of [".bridgecode", "bridgecode", "CLAUDE.md", "README_HUMAN.txt"])
  NodeFS.cpSync(NodePath.join(source, entry), NodePath.join(copy, entry), { recursive: true });
const metaPath = NodePath.join(copy, ".bridgecode", "installation.json");
const meta = JSON.parse(NodeFS.readFileSync(metaPath, "utf8"));
NodeFS.writeFileSync(
  metaPath,
  `${JSON.stringify({ ...meta, projectRoot: NodePath.resolve(copy) }, null, 2)}\n`,
);
const up = cli(copy, "update");
const after = JSON.parse(NodeFS.readFileSync(metaPath, "utf8")).version;
const d = doctorOk(copy);
report(
  APP_PACKAGE_VERSION === "4.6.4-exp-app.2" &&
    up.status === 0 &&
    after === APP_PACKAGE_VERSION &&
    d === "ok",
  "G16.C3",
  `codex_iteration copy: ${meta.version} → ${after} (app package ${APP_PACKAGE_VERSION}) · update exit ${up.status}${up.status ? ` (${(up.stderr || up.stdout).trim().slice(0, 300)})` : ""} · doctor ${d}`,
);
for (const edition of ["claude", "codex", "exp"]) {
  const project = NodePath.join(work, `fresh-${edition}`);
  NodeFS.mkdirSync(project, { recursive: true });
  NodeChildProcess.spawnSync("git", ["init", "-q"], { cwd: project });
  const r = cli(project, "install", "--edition", edition);
  const dd = doctorOk(project);
  report(
    r.status === 0 && dd === "ok",
    "G16.C3",
    `fresh ${edition} install: exit ${r.status}${r.status ? ` (${(r.stderr || r.stdout).trim().slice(0, 300)})` : ""} · doctor ${dd}`,
  );
}
process.exit(failed ? 1 : 0);
