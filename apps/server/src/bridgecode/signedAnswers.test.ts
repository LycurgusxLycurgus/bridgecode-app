// oxlint-disable effecttsgo/node-builtin-import -- the fixtures are real Git repositories, engine processes and files on disk.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { buildAppPackageSync } from "./appPackage.ts";
import * as Spine from "./BridgecodeSpine.ts";

// G4.C1 on the shipped 4.6.7 engine: the four answers, read only from replies the app signed.
const vendored = NodePath.resolve(import.meta.dirname, "../../../desktop/resources/bridgecode");
const BASE = NodeFS.realpathSync.native(
  NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bc answers ")),
);
const STATE = NodePath.join(BASE, "state");
const RUBRIC =
  "TOKENS_USED: ~60\n## Goals\n### G1 Add works\n- G1.C1 | CORE | add.js prints the sum of two integers | scope: integers | unsupported: none | evidence: node add.js 2 3\n## Drop\n## Vetoes\n## Backlog\n";
const GIT = ["-c", "user.name=t", "-c", "user.email=t@localhost", "-c", "core.autocrlf=false"];

const project = Effect.fn("signedAnswers.project")(function* (name: string) {
  const pkg = buildAppPackageSync({
    packageRoot: vendored,
    outDir: NodePath.join(STATE, `pkg-${name}`),
  });
  const installer = yield* Spine.makeInstaller({
    package: pkg,
    publicKeyPem: Spine.receiptKeys(STATE).publicKeyPem,
  });
  const root = NodeFS.mkdtempSync(NodePath.join(BASE, `${name} `));
  const git = (...args: string[]) =>
    NodeChildProcess.spawnSync("git", [...GIT, ...args], { cwd: root, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("commit", "-q", "--allow-empty", "-m", "base");
  const opened = yield* installer.install({ projectRoot: root, edition: "exp", extensions: [] });
  assert.strictEqual(opened.state, "ready", opened.notice);
  NodeFS.mkdirSync(NodePath.join(root, "agentic"), { recursive: true });
  NodeFS.writeFileSync(NodePath.join(root, "agentic", "rubric.md"), RUBRIC);
  git("add", "-A");
  git("commit", "-q", "-m", "install and rubric");
  const engine = (args: string[], input?: string) => {
    const r = NodeChildProcess.spawnSync(
      process.execPath,
      [NodePath.join(root, ".bridgecode", "engine", "engine.mjs"), ...args],
      {
        cwd: root,
        encoding: "utf8",
        ...(input === undefined ? {} : { input }),
      },
    );
    return { code: r.status, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
  };
  const ok = (...args: string[]) => {
    const r = engine(args);
    assert.strictEqual(r.code, 0, `${args.join(" ")}:\n${r.out}`);
    return r.out;
  };
  const refused = (...args: string[]) => {
    const r = engine(args);
    assert.notStrictEqual(r.code, 0, `${args.join(" ")} should be refused:\n${r.out}`);
    return r.out;
  };
  ok("init", "KNOWN_SOLUTION", "demo", "add numbers");
  ok("question", "--kind", "accept", "Accept the sum?");
  Spine.bridgecodeRootFor({
    threadId: `${name}-root`,
    cwd: root,
    delegated: false,
    worktreePath: null,
  });
  const sign = (text: string) =>
    Spine.signUserReply({ stateDir: STATE, threadId: `${name}-root`, text });
  return { root, engine, ok, refused, sign };
});

it.effect("G4.C1 a signed yes-but and a signed no-but are recorded as the user's answers", () =>
  Effect.gen(function* () {
    const p = yield* project("but");
    assert.isString(yield* p.sign("yes, but keep integers only"));
    assert.match(
      p.ok("answer", "--q", "1", "yes-but", "--quote", "yes, but keep integers only"),
      /yes-but/u,
    );
    p.ok("question", "--kind", "accept", "Accept the sum now?");
    assert.isString(yield* p.sign("no, but add floats first"));
    assert.match(
      p.ok("answer", "--q", "2", "no-but", "--quote", "no, but add floats first"),
      /no-but/u,
    );
  }),
);

it.effect("G4.C1 an unsigned prompt record holding the words is never the user's answer", () =>
  Effect.gen(function* () {
    const p = yield* project("unsigned");
    const turn = p.engine(["turn"], "yes, ship it");
    assert.strictEqual(turn.code, 0, turn.out);
    p.refused("answer", "--q", "1", "yes", "--quote", "yes, ship it");
  }),
);

it.effect("G4.C1 an edited receipt is refused and a signed reply is recorded once", () =>
  Effect.gen(function* () {
    const p = yield* project("edited");
    const id = yield* p.sign("no");
    assert.isString(id);
    const file = NodePath.join(p.root, "temporary", "demo", "receipts", `${id}.json`);
    const original = NodeFS.readFileSync(file, "utf8");
    NodeFS.writeFileSync(file, original.replace('"no"', '"yes"'));
    p.refused("answer", "--q", "1", "yes", "--quote", "yes");
    NodeFS.writeFileSync(file, original);
    p.ok("answer", "--q", "1", "no", "--quote", "no");
    p.refused("answer", "--q", "1", "no", "--quote", "no");
  }),
);
