import { assert, it } from "@effect/vitest";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Effect from "effect/Effect";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { vi } from "vite-plus/test";

vi.mock("electron", () => ({ net: {}, protocol: {} }));

import { desktopAppScheme } from "@t3tools/shared/url";
import * as DesktopCliShim from "./DesktopCliShim.ts";
import * as DesktopStatePaths from "./DesktopStatePaths.ts";

// G8.C1: the identifiers the Windows app claims at runtime are its own, never T3 Code's.
const T3_IDENTIFIER = /^t3$|t3[\s-]?code|t3tools|[\\/]\.t3$/iu;

it.effect("G8.C1 claims no URL scheme, CLI command or data folder of T3 Code's", () =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const identifiers = [
      desktopAppScheme(false),
      desktopAppScheme(true),
      DesktopCliShim.CLI_NAME,
      DesktopStatePaths.resolveDesktopBaseDir({
        homeDirectory: path.join("C:", "Users", "alice"),
        joinPath: path.join,
        t3Home: Option.none(),
      }),
    ];
    for (const identifier of identifiers) {
      assert.notMatch(identifier, T3_IDENTIFIER);
    }
    assert.deepStrictEqual(identifiers.slice(0, 3), ["bridgecode", "bridgecode-dev", "bcode"]);
    assert.strictEqual(identifiers[3], path.join("C:", "Users", "alice", ".bridgecode-app"));
  }).pipe(Effect.provide(NodeServices.layer)),
);
