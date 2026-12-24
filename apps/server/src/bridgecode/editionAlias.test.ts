// oxlint-disable effecttsgo/node-builtin-import -- the fixtures are real files and processes on disk.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeChildProcess from "node:child_process";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { buildAppPackageSync } from "./appPackage.ts";
import { makeInstaller, receiptKeys } from "./BridgecodeSpine.ts";
const packageRoot =
  process.env.BRIDGECODE_PACKAGE_ROOT ??
  NodePath.resolve(import.meta.dirname, "../../../desktop/resources/bridgecode");
it.effect.each(["fusion", "exp"] as const)("G16.C3 %s writes fusion", (edition) =>
  Effect.gen(function* () {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bc-alias-"));
    try {
      const projectRoot = NodePath.join(dir, "project");
      NodeChildProcess.execFileSync("git", ["init", "-q", projectRoot]);
      const pkg = buildAppPackageSync({
        packageRoot: packageRoot,
        outDir: NodePath.join(dir, "package"),
      });
      const installer = yield* makeInstaller({
        package: pkg,
        publicKeyPem: receiptKeys(dir).publicKeyPem,
      });
      const result = yield* installer.install({ projectRoot, edition });
      assert.strictEqual(result.state, "ready", result.notice);
      for (const file of ["installation.json", "engine/roles.json"])
        assert.strictEqual(
          JSON.parse(NodeFS.readFileSync(NodePath.join(projectRoot, ".bridgecode", file), "utf8"))
            .edition,
          "fusion",
        );
    } finally {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  }),
);
