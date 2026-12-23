// oxlint-disable effecttsgo/node-builtin-import -- compare the pinned fixture as bytes.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { assert, it } from "@effect/vitest";
import {
  patchSuiteFixture,
  patchStatusFixture,
  patchSaveFixture,
  patchIssueFixture,
  patchLaunchFixture,
} from "./appPackage.ts";

const pinned = process.env.BRIDGECODE_PACKAGE_ROOT ?? "";

it.skipIf(!pinned || !NodeFS.existsSync(pinned))(
  "G2.C1 the suite fixture changes no assertions",
  () => {
    const temp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bridgecode-fixture-diff-"));
    try {
      const original = NodePath.join(temp, "original");
      NodeFS.cpSync(NodePath.join(pinned, "test"), original, { recursive: true });
      const copy = NodePath.join(temp, "test");
      NodeFS.cpSync(original, copy, { recursive: true });
      const fixtures = NodeFS.readdirSync(copy).filter((name) => {
        const file = NodePath.join(copy, name);
        return (
          NodeFS.statSync(file).isFile() &&
          /function repo\(/u.test(NodeFS.readFileSync(file, "utf8"))
        );
      });
      assert.lengthOf(fixtures, 1);
      const fixture = NodePath.join(copy, fixtures[0]!);
      NodeFS.writeFileSync(fixture, patchSuiteFixture(NodeFS.readFileSync(fixture, "utf8")));
      const diff = NodeChildProcess.spawnSync("git", ["diff", "--no-index", "--", original, copy], {
        encoding: "utf8",
        windowsHide: true,
      });
      assert.strictEqual(diff.status, 1, diff.stderr);
      const changed = diff.stdout
        .split(/\r?\n/u)
        .filter((line) => /^[+-]/u.test(line) && !/^(---|\+\+\+)/u.test(line));
      assert.isNotEmpty(changed);
      assert.isFalse(changed.some((line) => line.includes("assert")));
      assert.strictEqual((diff.stdout.match(/^diff --git /gmu) ?? []).length, 1);
    } finally {
      NodeFS.rmSync(temp, { recursive: true, force: true });
    }
  },
);

it.skipIf(!pinned)("G16.C2 only the native launch assertions change", () => {
  for (const [file, patch] of Object.entries({
    "engine.test.mjs": (text: string) => patchLaunchFixture(patchSuiteFixture(text)),
    "stable-candidate.test.mjs": (text: string) => patchLaunchFixture(text, true),
    "issue.test.mjs": patchIssueFixture,
    "save-guard.test.mjs": patchSaveFixture,
    "honest-status.test.mjs": patchStatusFixture,
  })) {
    const original = NodeFS.readFileSync(NodePath.join(pinned, "test", file), "utf8");
    const assertions = (source: string) =>
      source
        .split(/\r?\n/u)
        .filter((line) => line.includes("assert."))
        .map((line) => line.trim());
    const expected = assertions(original).map((line) =>
      line
        .replace(
          'spawn: spawn_agent: model seat-a, reasoning_effort max, fork_turns "none"',
          "spawn: app: model seat-a, effort max, fresh context",
        )
        .replace(
          "spawn: spawn_agent: model seat-a, reasoning_effort max",
          "spawn: app: model seat-a, effort max",
        )
        .replace("^spawn: .*\\bcodex exec\\b", "^spawn: app: model gpt-6.1-sol, effort medium"),
    );
    assert.deepStrictEqual(assertions(patch(original)), expected, file);
  }
});
