// oxlint-disable effecttsgo/node-builtin-import -- the fixtures are real files and processes on disk.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Lifecycle from "../serverLifecycleEvents.ts";
import { declineProject, openProject } from "./BridgecodeSpine.ts";

const published = (projectRoot: string) =>
  Effect.gen(function* () {
    const lifecycle = yield* Lifecycle.ServerLifecycleEvents;
    const snapshot = yield* lifecycle.snapshot;
    return snapshot.events.flatMap((event) =>
      event.type === "bridgecodeInstallNotice" && event.payload.projectRoot === projectRoot
        ? [event.payload]
        : [],
    );
  });

it.effect(
  "G9.C5 G5.C2 a cancelled folder publishes no notice; a folder opened with automatic install off publishes its notice with the Engine action",
  () =>
    Effect.gen(function* () {
      const lifecycle = yield* Lifecycle.ServerLifecycleEvents;
      const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bc-declined-notice-"));
      const stateDir = NodePath.join(dir, "state");
      const cancelled = NodePath.join(dir, "cancelled");
      const manual = NodePath.join(dir, "manual");
      NodeFS.mkdirSync(cancelled);
      NodeFS.mkdirSync(manual);
      // The app restarts or the folder is added again: openProject, then the publish the server does.
      const reopen = (projectRoot: string, autoInstall: boolean) =>
        openProject({ stateDir, projectRoot, autoInstall }).pipe(
          Effect.flatMap((notice) =>
            Lifecycle.publishBridgecodeNotice(lifecycle, projectRoot, notice),
          ),
        );
      yield* declineProject({ stateDir, projectRoot: cancelled });
      yield* reopen(cancelled, true);
      yield* reopen(cancelled, false);
      assert.deepStrictEqual(yield* published(cancelled), []);
      yield* reopen(manual, false);
      const [notice] = yield* published(manual);
      assert.strictEqual(notice?.state, "manual");
      assert.strictEqual(notice?.next, "Open Settings > Engine");
    }).pipe(Effect.provide(Lifecycle.layer)),
);
