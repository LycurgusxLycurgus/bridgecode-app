// @effect-diagnostics nodeBuiltinImport:off - fixtures exercise the real variant app build and CLI.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { currentInstaller, variantCli, variantProject } from "./variantApp.testkit.ts";

it.effect(
  "law G15.C1: a folder whose managed files match their install record updates; a hand-edited one stops",
  () =>
    Effect.gen(function* () {
      const temp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bridge-variant-"));
      const cli = yield* variantCli(temp);
      const untouched = variantProject(temp, cli, "untouched");
      const edited = variantProject(temp, cli, "edited");
      const card = NodePath.join(edited, ".bridgecode/engine/cards/loop.md");
      NodeFS.appendFileSync(card, "\nmy own note\n");
      const installer = yield* currentInstaller(temp);

      const updated = yield* installer.open({ projectRoot: untouched, autoInstall: true });
      assert.strictEqual(updated.state, "ready", updated.notice);

      const refused = yield* installer.open({ projectRoot: edited, autoInstall: true });
      assert.strictEqual(refused.state, "failed", refused.notice);
      assert.include(refused.notice, "Managed file conflict: .bridgecode/engine/cards/loop.md");
      assert.include(NodeFS.readFileSync(card, "utf8"), "my own note");
    }),
);

it.effect("law G15.C1: a hand-edited managed instruction block stops the update", () =>
  Effect.gen(function* () {
    const temp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bridge-block-"));
    const cli = yield* variantCli(temp);
    const projectRoot = variantProject(temp, cli, "edited-block");
    const path = NodePath.join(projectRoot, "CLAUDE.md");
    const original = NodeFS.readFileSync(path, "utf8");
    const edited = original.replace(/bridgecode:managed:start.*\n/, "$&my own note\n");
    assert.notStrictEqual(edited, original);
    NodeFS.writeFileSync(path, edited);

    const installer = yield* currentInstaller(temp);
    const refused = yield* installer.open({ projectRoot, autoInstall: true });
    assert.strictEqual(refused.state, "failed", refused.notice);
    assert.include(refused.notice, "Managed CLAUDE.md differs");
    assert.strictEqual(NodeFS.readFileSync(path, "utf8"), edited);
  }),
);
