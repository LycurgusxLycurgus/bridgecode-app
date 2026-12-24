// oxlint-disable effecttsgo/node-builtin-import -- the fixtures are real files and processes on disk.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeChildProcess from "node:child_process";
import { assert, it } from "@effect/vitest";
import { vi } from "vite-plus/test";
import * as Effect from "effect/Effect";
import { declineProject, openProject } from "./BridgecodeSpine.ts";

it.effect("persists declined folders and reports repository context", () =>
  Effect.gen(function* () {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bc-decline-"));
    const stateDir = NodePath.join(dir, "state");
    const root = NodePath.join(dir, "repository");
    const nested = NodePath.join(root, "nested");
    const plain = NodePath.join(dir, "plain");
    NodeFS.mkdirSync(nested, { recursive: true });
    NodeFS.mkdirSync(plain);
    NodeChildProcess.execFileSync("git", ["init", "-q", root]);
    const open = (projectRoot: string) => openProject({ stateDir, projectRoot, autoInstall: true });
    assert.strictEqual((yield* open(root)).gitContext, "root");
    assert.strictEqual((yield* open(nested)).gitContext, "inside");
    assert.strictEqual((yield* open(plain)).gitContext, "none");
    yield* declineProject({ stateDir, projectRoot: plain });
    vi.resetModules();
    const restarted = yield* Effect.promise(() => import("./BridgecodeSpine.ts"));
    assert.strictEqual(
      (yield* restarted.openProject({ stateDir, projectRoot: plain, autoInstall: true })).state,
      "manual",
    );
    assert.deepStrictEqual(NodeFS.readdirSync(plain), []);
  }),
);
