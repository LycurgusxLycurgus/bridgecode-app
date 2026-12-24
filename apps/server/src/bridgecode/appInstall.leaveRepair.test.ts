// oxlint-disable effecttsgo/node-builtin-import -- fixtures exercise the real variant app build and CLI.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as NodeCrypto from "node:crypto";
import * as Lifecycle from "../serverLifecycleEvents.ts";
import { APP_PACKAGE_VERSION } from "./appPackage.ts";
import { confirmUpdate, declineProject, openProject } from "./BridgecodeSpine.ts";
import { currentInstaller, variantCli, variantProject } from "./variantApp.testkit.ts";

const sha = (file: string) =>
  NodeCrypto.createHash("sha256").update(NodeFS.readFileSync(file)).digest("hex");
const folderHash = (root: string): string => {
  const hash = NodeCrypto.createHash("sha256");
  const walk = (dir: string) => {
    for (const entry of NodeFS.readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      const file = NodePath.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else hash.update(`${NodePath.relative(root, file)}\0`).update(NodeFS.readFileSync(file));
    }
  };
  walk(root);
  return hash.digest("hex");
};
const installedVersionOf = (root: string) =>
  (
    JSON.parse(
      NodeFS.readFileSync(NodePath.join(root, ".bridgecode/installation.json"), "utf8"),
    ) as { version: string }
  ).version;

it.effect(
  "G15.C2 a stopped folder's notice names it; a folder left as it is gets no automatic update and no notice, and the Engine section still updates it",
  () =>
    Effect.gen(function* () {
      const lifecycle = yield* Lifecycle.ServerLifecycleEvents;
      const temp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bridge-leave-"));
      const cli = yield* variantCli(temp);
      const edited = variantProject(temp, cli, "edited");
      NodeFS.appendFileSync(NodePath.join(edited, ".bridgecode/engine/cards/loop.md"), "\nmine\n");
      const left = variantProject(temp, cli, "left");
      const stateDir = NodePath.join(temp, "state");
      const reopen = (projectRoot: string) =>
        openProject({ stateDir, projectRoot, autoInstall: true }).pipe(
          Effect.tap((notice) => Lifecycle.publishBridgecodeNotice(lifecycle, projectRoot, notice)),
        );
      const published = (projectRoot: string) =>
        lifecycle.snapshot.pipe(
          Effect.map((snapshot) =>
            snapshot.events.flatMap((event) =>
              event.type === "bridgecodeInstallNotice" && event.payload.projectRoot === projectRoot
                ? [event.payload]
                : [],
            ),
          ),
        );

      yield* reopen(edited);
      const [failed] = yield* published(edited);
      assert.strictEqual(failed?.state, "failed");
      assert.strictEqual(failed?.projectRoot, edited);

      yield* declineProject({ stateDir, projectRoot: left });
      const before = folderHash(left);
      yield* reopen(left);
      yield* reopen(left);
      assert.deepStrictEqual(yield* published(left), []);
      assert.strictEqual(folderHash(left), before);
      assert.strictEqual(installedVersionOf(left), "4.6.1-app.4");

      const updated = yield* confirmUpdate({ stateDir, projectRoot: left, confirmed: true });
      assert.strictEqual(updated.state, "ready", updated.notice);
      assert.strictEqual(installedVersionOf(left), APP_PACKAGE_VERSION);
    }).pipe(Effect.provide(Lifecycle.layer)),
);

it.effect(
  "G15.C3 Repair keeps each edited managed file as <file>.backup and restores the method's file",
  () =>
    Effect.gen(function* () {
      const temp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bridge-repair-"));
      const cli = yield* variantCli(temp);
      const root = variantProject(temp, cli, "repaired");
      const loop = NodePath.join(root, ".bridgecode/engine/cards/loop.md");
      const signal = NodePath.join(root, "bridgecode/signal.md");
      NodeFS.appendFileSync(loop, "\nmy loop note\n");
      NodeFS.appendFileSync(signal, "\nmy signal note\n");
      // A backup name already taken: the next free numbered name is used.
      NodeFS.writeFileSync(`${loop}.backup`, "an older backup\n");
      const editedLoop = NodeFS.readFileSync(loop);
      const editedSignal = NodeFS.readFileSync(signal);
      const installer = yield* currentInstaller(temp);

      const refused = yield* installer.open({ projectRoot: root, autoInstall: true });
      assert.strictEqual(refused.state, "failed", refused.notice);

      const repaired = yield* installer.repair({ projectRoot: root });
      assert.strictEqual(repaired.state, "ready", repaired.notice);
      assert.include(repaired.notice, ".bridgecode/engine/cards/loop.md.backup2");
      assert.include(repaired.notice, "bridgecode/signal.md.backup");
      assert.deepStrictEqual(NodeFS.readFileSync(`${loop}.backup2`), editedLoop);
      assert.deepStrictEqual(NodeFS.readFileSync(`${signal}.backup`), editedSignal);
      assert.strictEqual(NodeFS.readFileSync(`${loop}.backup`, "utf8"), "an older backup\n");
      const pkg = NodePath.join(temp, "state", "package");
      assert.strictEqual(sha(loop), sha(NodePath.join(pkg, "engine/cards/loop.md")));
      assert.strictEqual(sha(signal), sha(NodePath.join(pkg, "bridgecode/signal.md")));
      assert.strictEqual(installedVersionOf(root), APP_PACKAGE_VERSION);
    }),
);
