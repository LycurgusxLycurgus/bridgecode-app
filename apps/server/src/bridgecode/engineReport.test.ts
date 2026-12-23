// oxlint-disable effecttsgo/node-builtin-import -- The fixtures are real installations on disk.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { buildAppPackageSync } from "./appPackage.ts";
import { makeInstaller, receiptKeys } from "./BridgecodeSpine.ts";

// G10.C1: every value the Engine section shows for a project equals what the project's own engine
// and the bundled method's doctor report: never a copy the server derives on its own.
const pinned = process.env.BRIDGECODE_PACKAGE_ROOT!;
const temp = (prefix: string) => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));
const node = (args: string[], cwd: string) =>
  NodeChildProcess.spawnSync(process.execPath, args, { cwd, encoding: "utf8" });
const gitRepo = (root: string) => {
  NodeChildProcess.execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  NodeChildProcess.execFileSync(
    "git",
    ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "base"],
    { cwd: root },
  );
};
const json = (file: string): unknown => {
  try {
    return JSON.parse(NodeFS.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};

/** The roles the project's own engine assigns, as its status prints them (roles.json + override). */
const engineRoles = (root: string): Record<string, string[]> => {
  const out = node([NodePath.join(root, ".bridgecode", "engine", "engine.mjs"), "status"], root);
  const text = out.stdout;
  const start = text.indexOf("\nROLES (");
  assert.isAtLeast(start, 0, `the engine printed no ROLES section:\n${text}${out.stderr}`);
  const roles: Record<string, string[]> = {};
  for (const line of text
    .slice(start + 1)
    .split("\n")
    .slice(1)) {
    const m = /^- ([a-z-]+): (.+)$/u.exec(line.trim());
    if (!m) break;
    roles[m[1]!] = m[2]!.split(" + ");
  }
  return roles;
};

const ROLES = [
  "planner",
  "reviewer",
  "loop-breaker",
  "explorer",
  "builder-dynamic",
  "builder-mechanical",
];

/** The report's rows of every role, in the engine's printed form. */
const reportRoles = (roles: Record<string, unknown>): Record<string, string[]> =>
  Object.fromEntries(
    Object.entries(roles).map(([role, rows]) => [
      role,
      (rows as Array<{ model: string; effort: string; spawn: string }>).map(
        (row) => `${row.model} ${row.effort} via ${row.spawn}`,
      ),
    ]),
  );

/** Roles the engine assigns equal the report's; a role the engine leaves unassigned runs the root's. */
const assertSameRoles = (root: string, roles: Record<string, unknown>, label: string) => {
  const engine = engineRoles(root);
  const report = reportRoles(roles);
  for (const role of ROLES) {
    if (engine[role]) assert.deepStrictEqual(report[role], engine[role], `${label} ${role}`);
    else
      assert.isTrue(
        (report[role] ?? []).every((row) => row.startsWith("root root ")),
        `${label} ${role}: ${report[role]}`,
      );
  }
};

it.effect(
  "G10.C1 the Engine report of every fixture equals its engine's and doctor's own report",
  () =>
    Effect.gen(function* () {
      const dir = temp("bc-report-");
      const state = NodePath.join(dir, "state");
      const pkg = buildAppPackageSync({
        packageRoot: pinned,
        outDir: NodePath.join(state, "package"),
      });
      const installer = yield* makeInstaller({
        package: pkg,
        publicKeyPem: receiptKeys(state).publicKeyPem,
      });
      const folder = (name: string) => {
        const root = NodePath.join(dir, name);
        NodeFS.mkdirSync(root);
        gitRepo(root);
        return root;
      };

      // Installed at the bundled version, with a role override and an open task.
      const current = folder("current");
      const installed = yield* installer.install({
        projectRoot: current,
        edition: "fusion",
        extensions: ["cheapgpt:cheap"],
      });
      assert.strictEqual(installed.state, "ready", installed.notice);
      NodeFS.writeFileSync(
        NodePath.join(current, ".bridgecode", "roles.override.json"),
        JSON.stringify({ reviewer: { model: "override-model", effort: "high" } }),
      );
      const init = node(
        [
          NodePath.join(current, ".bridgecode", "engine", "engine.mjs"),
          "init",
          "KNOWN_SOLUTION",
          "open-task",
          "Finish the open task",
        ],
        current,
      );
      assert.strictEqual(init.status, 0, init.stdout + init.stderr);

      // Installed at an older version: the method's own CLI, outside the app.
      const older = folder("older");
      NodeChildProcess.execFileSync(process.execPath, [
        NodePath.join(pinned, "bin", "bridgecode.mjs"),
        "install",
        "--project",
        older,
        "--edition",
        "fusion",
        "--no-hooks",
        "--json",
      ]);

      // Not installed, and incompatible (a standalone orchestrator).
      const none = folder("none");
      const incompatible = folder("incompatible");
      NodeFS.mkdirSync(NodePath.join(incompatible, ".cheapgpt"));

      for (const [label, root] of [
        ["current", current],
        ["older", older],
        ["none", none],
        ["incompatible", incompatible],
      ] as const) {
        const report = yield* installer.engineReport({ projectRoot: root });
        const doctorRun = node([pkg.cli, "doctor", "--project", root, "--json"], root);
        const doctor = JSON.parse(doctorRun.stdout) as {
          version?: string;
          edition?: string | null;
        };
        const metadata = json(NodePath.join(root, ".bridgecode", "installation.json")) as {
          extensions?: Array<{ id: string }>;
        } | null;
        assert.deepStrictEqual(report.doctor, doctor, `${label} doctor`);
        assert.strictEqual(report.installedVersion, doctor.version ?? null, `${label} installed`);
        assert.strictEqual(report.edition, doctor.edition ?? null, `${label} edition`);
        assert.deepStrictEqual(
          report.extensions,
          (metadata?.extensions ?? []).map((entry) => entry.id),
          `${label} extensions`,
        );
        const engine = NodePath.join(root, ".bridgecode", "engine", "engine.mjs");
        const tasks =
          metadata && NodeFS.existsSync(engine)
            ? node([engine, "status", "--line"], root).stdout
            : "";
        assert.strictEqual(report.tasks, tasks, `${label} tasks`);
        if (label === "current") {
          assert.include(report.tasks, "open-task");
          assertSameRoles(root, report.roles, label);
          assert.include(reportRoles(report.roles).reviewer!.join(" "), "override-model high");
        }
        if (label === "none") assert.isNull(report.installedVersion);
      }
    }),
);
