// oxlint-disable effecttsgo/node-builtin-import -- the pinned suite runs in an isolated package copy.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { assert, it } from "@effect/vitest";
import {
  buildAppPackageSync,
  patchSuiteFixture,
  patchLaunchFixture,
  patchIssueFixture,
  patchStatusFixture,
  patchSaveFixture,
} from "./appPackage.ts";

const pinned = process.env.BRIDGECODE_PACKAGE_ROOT ?? "";

// oxlint-disable-next-line t3code/no-test-timeout-or-unreasoned-skip -- The pinned package's complete real-process suite needs its own generous ceiling.
it.skipIf(!pinned || !NodeFS.existsSync(pinned))(
  "G2.C1 the package suite passes against the shipped engine",
  () => {
    const temp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bridgecode-suite-"));
    try {
      const copy = NodePath.join(temp, "pinned");
      NodeFS.cpSync(pinned, copy, {
        recursive: true,
        filter: (source) => ![".git", "node_modules"].includes(NodePath.basename(source)),
      });
      const shipped = buildAppPackageSync({
        packageRoot: pinned,
        outDir: NodePath.join(temp, "shipped"),
      });
      const engine = NodePath.join(copy, "engine");
      NodeFS.rmSync(engine, { recursive: true, force: true });
      NodeFS.cpSync(NodePath.join(shipped.dir, "engine"), engine, { recursive: true });
      const testDir = NodePath.join(copy, "test");
      const fixtures = NodeFS.readdirSync(testDir).filter((name) => {
        const file = NodePath.join(testDir, name);
        return (
          NodeFS.statSync(file).isFile() &&
          /function repo\(/u.test(NodeFS.readFileSync(file, "utf8"))
        );
      });
      assert.lengthOf(fixtures, 1, "the pinned suite has one repo fixture");
      const fixture = NodePath.join(testDir, fixtures[0]!);
      NodeFS.writeFileSync(
        fixture,
        patchLaunchFixture(patchSuiteFixture(NodeFS.readFileSync(fixture, "utf8"))),
      );
      const stable = NodePath.join(testDir, "stable-candidate.test.mjs");
      NodeFS.writeFileSync(stable, patchLaunchFixture(NodeFS.readFileSync(stable, "utf8"), true));
      const issue = NodePath.join(testDir, "issue.test.mjs");
      NodeFS.writeFileSync(issue, patchIssueFixture(NodeFS.readFileSync(issue, "utf8")));
      const statusFile = NodePath.join(testDir, "honest-status.test.mjs");
      NodeFS.writeFileSync(statusFile, patchStatusFixture(NodeFS.readFileSync(statusFile, "utf8")));
      const saveFile = NodePath.join(testDir, "save-guard.test.mjs");
      NodeFS.writeFileSync(saveFile, patchSaveFixture(NodeFS.readFileSync(saveFile, "utf8")));
      const run = (args: string[]) =>
        NodeChildProcess.spawnSync(process.execPath, args, {
          cwd: copy,
          encoding: "utf8",
          windowsHide: true,
          timeout: 900_000,
          maxBuffer: 16 * 1024 * 1024,
          env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
        });
      const manifest = run([NodePath.join("scripts", "build-manifest.mjs")]);
      assert.strictEqual(
        manifest.status,
        0,
        `${manifest.stdout}\n${manifest.stderr}\n${manifest.error ?? ""}`,
      );
      for (const args of [
        ["init", "-q"],
        ["add", "--all"],
      ]) {
        const git = NodeChildProcess.spawnSync("git", args, {
          cwd: copy,
          encoding: "utf8",
          windowsHide: true,
        });
        assert.strictEqual(git.status, 0, `${git.stdout}\n${git.stderr}\n${git.error ?? ""}`);
      }
      const pkg = JSON.parse(NodeFS.readFileSync(NodePath.join(copy, "package.json"), "utf8")) as {
        scripts: { test: string };
      };
      assert.match(pkg.scripts.test, /^node --test(?:\s|$)/u);
      const suite = run(pkg.scripts.test.split(/\s+/u).slice(1));
      const output = `${suite.stdout}\n${suite.stderr}`;
      assert.strictEqual(suite.status, 0, `${output}\n${suite.error ?? ""}`);
      assert.match(output, /^(?:#|ℹ)\s*fail\s+0\s*$/mu);
    } finally {
      NodeFS.rmSync(temp, { recursive: true, force: true });
    }
  },
  960_000,
);
