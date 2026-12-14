// @effect-diagnostics nodeBuiltinImport:off - read the shipped package's actual files.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { assert, it } from "@effect/vitest";
import { buildAppPackageSync } from "./appPackage.ts";

const vendored = NodePath.resolve(import.meta.dirname, "../../../desktop/resources/bridgecode");

it("G2.C1 the shipped package is Bridgecode 4.6.4-exp for every edition", () => {
  const temp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bridgecode-version-"));
  try {
    const pkg = buildAppPackageSync({ packageRoot: vendored, outDir: NodePath.join(temp, "pkg") });
    const read = (p: string) =>
      NodeFS.readFileSync(NodePath.join(pkg.dir, ...p.split("/")), "utf8");
    assert.match(pkg.version, /^4\.6\.4-exp-app\.\d+$/u);
    assert.include(read("engine/engine.mjs"), "VERSION = '4.6.4-exp'");
    for (const [edition, file] of [
      ["claude", "CLAUDE.md"],
      ["exp", "CLAUDE.md"],
      ["codex", "AGENTS.md"],
    ] as const) {
      const policy = read(`editions/${edition}/${file}`);
      assert.match(policy, /^version: 4\.6\.4-exp$/mu, `${edition} policy`);
      assert.include(policy, "KNOWN_SOLUTION", `${edition} policy`);
    }
  } finally {
    NodeFS.rmSync(temp, { recursive: true, force: true });
  }
});
