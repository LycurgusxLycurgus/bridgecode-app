// @effect-diagnostics nodeBuiltinImport:off - exercise the installed engine in real Git repositories.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { afterAll } from "vite-plus/test";
import { buildAppPackageSync } from "./appPackage.ts";
import * as Spine from "./BridgecodeSpine.ts";

const base = NodeFS.realpathSync.native(
  NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bc-answer-span-")),
);
afterAll(() => NodeFS.rmSync(base, { recursive: true, force: true }));
const stateDir = NodePath.join(base, "state");
const pkg = buildAppPackageSync({
  packageRoot:
    process.env.BRIDGECODE_PACKAGE_ROOT ??
    NodePath.resolve(import.meta.dirname, "../../../desktop/resources/bridgecode"),
  outDir: NodePath.join(base, "package"),
});

// Open every question before signing exactly one desktop message.
const project = Effect.fn("answerSpan.project")(function* (text: string, count = 2) {
  const root = NodeFS.mkdtempSync(NodePath.join(base, "project-"));
  const git = (...args: string[]) =>
    NodeChildProcess.execFileSync(
      "git",
      ["-c", "user.name=test", "-c", "user.email=t@localhost", ...args],
      {
        cwd: root,
      },
    );
  git("init", "-q", "-b", "main");
  git("commit", "-q", "--allow-empty", "-m", "base");
  const installer = yield* Spine.makeInstaller({
    package: pkg,
    publicKeyPem: Spine.receiptKeys(stateDir).publicKeyPem,
  });
  const opened = yield* installer.install({ projectRoot: root, edition: "exp", extensions: [] });
  assert.strictEqual(opened.state, "ready", opened.notice);
  git("add", "-A");
  git("commit", "-qm", "install");
  const run = (expected: number, ...args: string[]) => {
    const r = NodeChildProcess.spawnSync(
      process.execPath,
      [".bridgecode/engine/engine.mjs", ...args],
      {
        cwd: root,
        encoding: "utf8",
        windowsHide: true,
      },
    );
    const out = r.stdout + r.stderr;
    assert.strictEqual(r.status, expected, `${args.join(" ")}\n${out}`);
    if (expected === 2) assert.match(out, /REFUSED:/u);
  };
  run(0, "init", "KNOWN_SOLUTION", "demo", "calibration and acceptance");
  run(0, "question", "Calibrate?");
  run(0, "question", "--kind", "accept", "Accept and merge?");
  if (count === 3) run(0, "question", "Publish?");
  const threadId = NodePath.basename(root);
  Spine.bridgecodeRootFor({ threadId, cwd: root, delegated: false, worktreePath: null });
  const digest = yield* Spine.signUserReply({ stateDir, threadId, text });
  assert.isString(digest);
  return (n: number, quote: string, decision: "yes" | "no" | "refused") => {
    const refused = decision === "refused";
    run(refused ? 2 : 0, "answer", "--q", String(n), refused ? "yes" : decision, "--quote", quote);
    const state = JSON.parse(
      NodeFS.readFileSync(NodePath.join(root, "agentic/tasks/demo/state.json"), "utf8"),
    ) as {
      questions: Array<{ answer: string | null; quote?: string; digest?: string }>;
    };
    const q = state.questions[n - 1];
    assert.strictEqual(q?.answer, refused ? null : decision);
    if (!refused) {
      assert.strictEqual(q?.quote, quote);
      assert.strictEqual(q?.digest, digest);
    }
  };
});

const acceptance = "yes i accept and merge";
it.effect.each([
  { kind: "nested word", first: acceptance, second: "yes" },
  { kind: "nested phrase", first: acceptance, second: "i accept" },
  { kind: "partial overlap", first: "yes i accept", second: "accept and merge" },
])('RT1 refuses $kind "$second" after "$first"', ({ first, second }) =>
  Effect.gen(function* () {
    const answer = yield* project(acceptance);
    answer(1, first, "yes");
    answer(2, second, "refused");
  }),
);

it.effect("RT1 disjoint quotes from one signed message answer both questions", () =>
  Effect.gen(function* () {
    const answer = yield* project("no calibration, yes i accept and merge");
    answer(1, "no calibration", "no");
    answer(2, acceptance, "yes");
  }),
);

it.effect("RT1 twice-written yes answers two questions once per occurrence", () =>
  Effect.gen(function* () {
    const answer = yield* project("yes, and yes merge", 3);
    answer(1, "yes", "yes");
    answer(2, "yes", "yes");
    answer(3, "yes", "refused");
  }),
);
