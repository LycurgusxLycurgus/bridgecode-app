// oxlint-disable effecttsgo/node-builtin-import -- The fixture writes a package folder on disk.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Lifecycle from "../serverLifecycleEvents.ts";
import { makeInstaller, openProject, receiptKeys } from "./BridgecodeSpine.ts";
import { buildAppPackageSync } from "./appPackage.ts";

const temp = (prefix: string) => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));

/** A package folder the server would find, at another version than the app pins. */
const otherVersionPackage = () => {
  const root = temp("bc-pkg-");
  NodeFS.mkdirSync(NodePath.join(root, "engine"));
  NodeFS.writeFileSync(NodePath.join(root, "engine", "engine.mjs"), "");
  NodeFS.writeFileSync(NodePath.join(root, "package.json"), '{"version":"4.5.0"}');
  return root;
};

/** Points the server at a package folder; returns how to restore the previous value. */
const usePackageRoot = (packageRoot: string) => {
  const previous = process.env.BRIDGECODE_PACKAGE_ROOT;
  process.env.BRIDGECODE_PACKAGE_ROOT = packageRoot;
  return () => {
    if (previous === undefined) delete process.env.BRIDGECODE_PACKAGE_ROOT;
    else process.env.BRIDGECODE_PACKAGE_ROOT = previous;
  };
};

const cases = [
  { name: "no bundled method", packageRoot: () => temp("bc-empty-") },
  { name: "a bundled package of another version", packageRoot: otherVersionPackage },
].flatMap((bundle) => [true, false].map((autoInstall) => ({ ...bundle, autoInstall })));

it.effect.each(cases)(
  "G9.C2 opening a project with $name (automatic $autoInstall) is never silent",
  ({ packageRoot, autoInstall }) => {
    const logs: Array<{ readonly level: string; readonly message: unknown }> = [];
    const logger = Logger.make(({ logLevel, message }) => {
      logs.push({ level: logLevel, message });
    });
    const restore = usePackageRoot(packageRoot());
    return Effect.gen(function* () {
      const lifecycle = yield* Lifecycle.ServerLifecycleEvents;
      const projectRoot = temp("bc-project-");
      const notice = yield* openProject({ stateDir: temp("bc-state-"), projectRoot, autoInstall });
      yield* Lifecycle.publishBridgecodeNotice(lifecycle, projectRoot, notice);
      assert.strictEqual(notice.state, "failed");
      assert.isTrue(notice.state !== "ready" && notice.next.length > 0);
      const snapshot = yield* lifecycle.snapshot;
      assert.isTrue(
        snapshot.events.some(
          (event) =>
            event.type === "bridgecodeInstallNotice" &&
            event.payload.projectRoot === projectRoot &&
            event.payload.state === "failed",
        ),
      );
      assert.isTrue(logs.some((log) => log.level === "Error"));
    }).pipe(
      Effect.ensuring(Effect.sync(restore)),
      Effect.provide(
        Layer.mergeAll(Lifecycle.layer, Logger.layer([logger], { mergeWithExisting: false })),
      ),
    );
  },
);

it.effect("the method the installer bundles sets a project up on its own", () =>
  Effect.gen(function* () {
    const packageRoot = NodePath.resolve(
      import.meta.dirname,
      "../../../desktop/resources/bridgecode",
    );
    const stateDir = temp("bc-bundled-state-");
    const pkg = buildAppPackageSync({ packageRoot, outDir: NodePath.join(stateDir, "package") });
    const installer = yield* makeInstaller({
      package: pkg,
      publicKeyPem: receiptKeys(stateDir).publicKeyPem,
    });
    const projectRoot = temp("bc-bundled-project-");
    const notice = yield* installer.install({ projectRoot });
    assert.strictEqual(notice.state, "ready", notice.notice);
    assert.isTrue(
      NodeFS.existsSync(NodePath.join(projectRoot, ".bridgecode", "engine", "engine.mjs")),
    );
  }),
);
