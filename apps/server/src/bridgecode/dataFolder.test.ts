// oxlint-disable effecttsgo/node-builtin-import -- the expected path is joined as the platform does it.
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";

import { resolveBaseDir } from "../os-jank.ts";

// G8.C1: the server keeps its data in its own folder, never in T3 Code's ~/.t3.
it.effect("defaults its data folder to its own, not T3 Code's", () =>
  resolveBaseDir(undefined).pipe(
    Effect.map((baseDir) => {
      assert.strictEqual(baseDir, NodePath.join("/home/alice", ".bridgecode-app"));
    }),
    Effect.provide(NodeServices.layer),
    Effect.provideService(HostProcess.HomeDirectory, "/home/alice"),
  ),
);
