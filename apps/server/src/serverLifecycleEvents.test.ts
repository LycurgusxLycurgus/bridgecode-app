import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as Lifecycle from "./serverLifecycleEvents.ts";

it.effect("retains each project's installation notice in the lifecycle snapshot", () =>
  Effect.gen(function* () {
    const lifecycle = yield* Lifecycle.ServerLifecycleEvents;
    for (const projectRoot of ["project-one", "project-two"]) {
      yield* lifecycle.publish({
        version: 1,
        type: "bridgecodeInstallNotice",
        payload: { projectRoot, state: "manual", notice: "not installed", next: "open Settings" },
      });
    }
    const snapshot = yield* lifecycle.snapshot;
    assert.deepStrictEqual(
      snapshot.events.flatMap((event) =>
        event.type === "bridgecodeInstallNotice" ? [event.payload.projectRoot] : [],
      ),
      ["project-two", "project-one"],
    );
    for (const state of ["manual", "incompatible", "interrupted"] as const) {
      const projectRoot = `fixture-${state}`;
      yield* lifecycle.publish({
        version: 1,
        type: "bridgecodeInstallNotice",
        payload: { projectRoot, state, notice: state, next: "next action" },
      });
      const latest = yield* lifecycle.snapshot;
      assert.isTrue(
        latest.events.some(
          (event) =>
            event.type === "bridgecodeInstallNotice" &&
            event.payload.projectRoot === projectRoot &&
            event.payload.state === state,
        ),
      );
    }
  }).pipe(Effect.provide(Lifecycle.layer)),
);

it.effect("streams all installation notice states", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const lifecycle = yield* Lifecycle.ServerLifecycleEvents;
      const received = yield* Queue.unbounded<string>();
      yield* Effect.forkScoped(
        lifecycle.stream.pipe(
          Stream.runForEach((event) =>
            event.type === "bridgecodeInstallNotice"
              ? Queue.offer(received, event.payload.state)
              : Effect.void,
          ),
        ),
        { startImmediately: true },
      );
      for (const state of ["manual", "incompatible", "interrupted"] as const) {
        yield* lifecycle.publish({
          version: 1,
          type: "bridgecodeInstallNotice",
          payload: { projectRoot: state, state, notice: state, next: "next" },
        });
        assert.strictEqual(yield* Queue.take(received), state);
      }
    }),
  ).pipe(Effect.provide(Lifecycle.layer)),
);
