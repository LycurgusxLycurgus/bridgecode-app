// oxlint-disable effecttsgo/node-builtin-import -- The fixtures are folders on disk.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Logger from "effect/Logger";
import { installProject, openProject } from "./BridgecodeSpine.ts";

// G9.C2: an install reports its true outcome, judged by the bundled method's own doctor; a failure
// carries its reason and a next action that exists in the app, and the server logs it as an error.
const temp = (prefix: string) => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));

const failureLog = () => {
  const logs: Array<{ readonly level: string; readonly message: unknown }> = [];
  const logger = Logger.make(({ logLevel, message }) => {
    logs.push({ level: logLevel, message });
  });
  return { logs, layer: Logger.layer([logger], { mergeWithExisting: false }) };
};

const assertReportedFailure = (
  notice: { readonly state: string; readonly notice: string } & { readonly next?: string },
  logs: ReadonlyArray<{ readonly level: string; readonly message: unknown }>,
) => {
  assert.strictEqual(notice.state, "failed", notice.notice);
  assert.strictEqual(notice.next, "Open Settings > Engine");
  const error = logs.find((log) => log.level === "Error");
  assert.isDefined(error);
  const text = ([] as unknown[]).concat(error!.message).map(String).join(" ");
  assert.include(text, notice.notice);
};

it.effect("G9.C2 a doctor failure reports the doctor's own output and logs an error", () => {
  const { logs, layer } = failureLog();
  return Effect.gen(function* () {
    const stateDir = temp("bc-state-");
    const projectRoot = temp("bc-doctor-");
    const installed = yield* installProject({ stateDir, projectRoot });
    assert.strictEqual(installed.state, "ready", installed.notice);
    // A managed file changed after the install: the bundled method's doctor rejects the project.
    NodeFS.appendFileSync(
      NodePath.join(projectRoot, ".bridgecode", "engine", "engine.mjs"),
      "\n// changed\n",
    );
    const notice = yield* openProject({ stateDir, projectRoot, autoInstall: true });
    assertReportedFailure(notice, logs);
    assert.match(notice.notice, /doctor failed/iu);
    assert.match(notice.notice, /installation integrity|engine\.mjs|changed|mismatch/iu);
  }).pipe(Effect.provide(layer));
});

it.effect(
  "G9.C2 an install into a folder the app cannot write reports its reason and logs an error",
  () => {
    const { logs, layer } = failureLog();
    return Effect.gen(function* () {
      const file = NodePath.join(temp("bc-unwritable-"), "a-file-not-a-folder");
      NodeFS.writeFileSync(file, "x");
      const notice = yield* installProject({ stateDir: temp("bc-state-"), projectRoot: file });
      assertReportedFailure(notice, logs);
      assert.isAbove(notice.notice.length, 0);
    }).pipe(Effect.provide(layer));
  },
);
