// oxlint-disable effecttsgo/node-builtin-import -- the fixtures are real files and processes on disk.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { buildAppPackageSync } from "./appPackage.ts";
import { makeInstaller, receiptKeys } from "./BridgecodeSpine.ts";
const pinned = process.env.BRIDGECODE_PACKAGE_ROOT!;
/** The roles the project's own engine assigns, as its status prints them (roles.json + override). */
const engineRoles = (root: string): Record<string, string> => {
  const engine = NodePath.join(root, ".bridgecode", "engine", "engine.mjs");
  const run = (...args: string[]) =>
    NodeChildProcess.spawnSync(process.execPath, [engine, ...args], {
      cwd: root,
      encoding: "utf8",
    });
  const init = run("init", "KNOWN_SOLUTION", "probe", "Read the role assignment");
  assert.strictEqual(init.status, 0, init.stdout + init.stderr);
  const text = run("status").stdout;
  const roles: Record<string, string> = {};
  const start = text.indexOf("\nROLES (");
  if (start >= 0)
    for (const line of text
      .slice(start + 1)
      .split("\n")
      .slice(1)) {
      const m = /^- ([a-z-]+): (.+)$/u.exec(line.trim());
      if (!m) break;
      roles[m[1]!] = m[2]!;
    }
  return roles;
};
it.effect.each(["fusion", "claude", "codex"] as const)(
  "G9.C3 every %s profile combination assigns its claimed rows, as the engine merges them",
  (edition) =>
    Effect.gen(function* () {
      const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bc-combos-"));
      const state = NodePath.join(dir, "state");
      const pkg = buildAppPackageSync({
        packageRoot: pinned,
        outDir: NodePath.join(state, "package"),
      });
      const installer = yield* makeInstaller({
        package: pkg,
        publicKeyPem: receiptKeys(state).publicKeyPem,
      });
      for (const cheap of ["", "cheapgpt:cheap", "cheapgpt:cheap-100"])
        for (const council of ["", "cloop:town", "cloop:high"]) {
          const selected = [cheap, council].filter(Boolean);
          const root = NodePath.join(
            dir,
            `${edition}-${cheap || "off"}-${council || "off"}`.replaceAll(":", "-"),
          );
          NodeFS.mkdirSync(root);
          NodeChildProcess.execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
          NodeChildProcess.execFileSync(
            "git",
            [
              "-c",
              "user.name=t",
              "-c",
              "user.email=t@t",
              "commit",
              "-q",
              "--allow-empty",
              "-m",
              "base",
            ],
            { cwd: root },
          );
          const result = yield* installer.install({
            projectRoot: root,
            edition,
            extensions: selected,
          });
          assert.strictEqual(
            result.state,
            "ready",
            `${edition} ${selected.join(" ")}: ${result.notice}`,
          );
          const report = yield* installer.engineReport({ projectRoot: root });
          const engine = engineRoles(root);
          for (const [role, rows] of Object.entries(report.roles)) {
            const shown = (rows as Array<{ model: string; effort: string; spawn: string }>)
              .map((row) => `${row.model} ${row.effort} via ${row.spawn}`)
              .join(" + ");
            if (engine[role] !== undefined)
              assert.strictEqual(shown, engine[role], `${edition} ${selected} ${role} (engine)`);
            else
              assert.match(shown, /^root root /u, `${edition} ${selected} ${role} (engine: root)`);
          }
          const profiles = selected.map((id) => {
            const normalized = id.replace(":", "-");
            const data = JSON.parse(
              NodeFS.readFileSync(NodePath.join(pkg.dir, "roles", `${normalized}.json`), "utf8"),
            ) as {
              editions: Record<
                string,
                { rows: Array<{ role: string; model: string; effort: string; claim: string }> }
              >;
            };
            return { id: normalized, rows: data.editions[edition]!.rows };
          });
          for (const role of [
            "planner",
            "reviewer",
            "loop-breaker",
            "explorer",
            "builder-dynamic",
            "builder-mechanical",
          ]) {
            const claimants = profiles.filter((profile) =>
              profile.rows.some((row) => row.role === role),
            );
            const winner =
              claimants.find((profile) =>
                profile.rows.some((row) => row.role === role && row.claim === "required"),
              ) ?? claimants.sort((a, b) => a.id.localeCompare(b.id))[0];
            const actual = report.roles[role] as Array<{
              model: string;
              effort: string;
              source: string;
            }>;
            if (!winner) {
              assert.strictEqual(actual[0]!.model, "root");
              continue;
            }
            const rows = winner.rows.filter((row) => row.role === role);
            assert.deepStrictEqual(
              actual.map((row) => [row.model, row.effort, row.source]),
              rows.map((row) => [row.model, row.effort, winner.id]),
              `${edition} ${selected} ${role}`,
            );
          }
        }
    }),
);
