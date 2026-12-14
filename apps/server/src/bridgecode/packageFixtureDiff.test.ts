// @effect-diagnostics nodeBuiltinImport:off - compare the pinned fixture as bytes.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { assert, it } from "@effect/vitest";
import { patchSuiteFixture } from "./appPackage.ts";

const pinned = process.env.BRIDGECODE_PACKAGE_ROOT ?? "";

it.skipIf(!pinned || !NodeFS.existsSync(pinned))(
  "G2.C1 the suite fixture changes no assertions",
  () => {
    const temp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bridgecode-fixture-diff-"));
    try {
      const original = NodePath.join(pinned, "test");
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
