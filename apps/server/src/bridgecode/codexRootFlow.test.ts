// oxlint-disable effecttsgo/node-builtin-import -- the fixture is a real Git repository, engine processes and files on disk.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { buildAppPackageSync } from "./appPackage.ts";
import * as Spine from "./BridgecodeSpine.ts";
import * as CodexAdapterV2 from "../orchestration-v2/Adapters/CodexAdapter.ts";

// G13.C1: a Codex root in a Codex-only project works the method as a Claude root does: its own agent
// tools off, the engine's status line in every turn, and the user's answers read from signed replies.
const vendored = NodePath.resolve(import.meta.dirname, "../../../desktop/resources/bridgecode");
const BASE = NodeFS.realpathSync.native(
  NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bc codex flow ")),
);
const STATE = NodePath.join(BASE, "state");
const RUBRIC =
  "TOKENS_USED: ~60\n## Goals\n### G1 Add works\n- G1.C1 | CORE | add.js prints the sum of two integers | scope: integers | unsupported: none | evidence: node add.js 2 3\n## Drop\n## Vetoes\n## Backlog\n";
const GIT = ["-c", "user.name=t", "-c", "user.email=t@localhost", "-c", "core.autocrlf=false"];

it.effect(
  "G13.C1 a Codex root has no agent tool of its own, the engine's line every turn, and signed answers",
  () =>
    Effect.gen(function* () {
      const pkg = buildAppPackageSync({
        packageRoot: vendored,
        outDir: NodePath.join(STATE, "pkg"),
      });
      const installer = yield* Spine.makeInstaller({
        package: pkg,
        publicKeyPem: Spine.receiptKeys(STATE).publicKeyPem,
      });
      const root = NodeFS.mkdtempSync(NodePath.join(BASE, "project "));
      const git = (...args: string[]) =>
        NodeChildProcess.spawnSync("git", [...GIT, ...args], { cwd: root, encoding: "utf8" });
      git("init", "-q", "-b", "main");
      git("commit", "-q", "--allow-empty", "-m", "base");
      const installed = yield* installer.install({ projectRoot: root, edition: "codex" });
      assert.strictEqual(installed.state, "ready", installed.notice);
      NodeFS.mkdirSync(NodePath.join(root, "agentic"), { recursive: true });
      NodeFS.writeFileSync(NodePath.join(root, "agentic", "rubric.md"), RUBRIC);
      git("add", "-A");
      git("commit", "-q", "-m", "install and rubric");
      const engine = (...args: string[]) => {
        const r = NodeChildProcess.spawnSync(
          process.execPath,
          [NodePath.join(root, ".bridgecode", "engine", "engine.mjs"), ...args],
          { cwd: root, encoding: "utf8" },
        );
        assert.strictEqual(r.status, 0, `${args.join(" ")}:\n${r.stdout}${r.stderr}`);
        return r.stdout;
      };
      engine("init", "KNOWN_SOLUTION", "demo", "add numbers");
      engine("question", "--kind", "accept", "Accept the sum?");

      const threadId = ThreadId.make("codex-flow-root");
      assert.isNotNull(
        Spine.bridgecodeRootFor({ threadId, cwd: root, delegated: false, worktreePath: null }),
      );
      // The thread configuration: Codex's own agent tools are off, so every role goes through the app.
      const { config } = CodexAdapterV2.codexThreadRuntimeParams({
        backgroundCompaction: false,
        lateBackgroundCompaction: false,
        mcpToolRefresh: false,
        threadId,
        mcpSession: undefined,
        runtimePolicy: { runtimeMode: "full-access", interactionMode: "default", cwd: root },
      });
      assert.strictEqual(config["features.multi_agent"], false);
      assert.strictEqual(config["features.multi_agent_v2"], false);
      assert.strictEqual(config["agents.enabled"], false);

      // The turn context of a reply the user typed is the engine's own status line.
      const messageId = "codex-flow-message";
      Spine.beginTurnStatus(messageId);
      const signed = yield* Spine.signUserReply({
        stateDir: STATE,
        threadId,
        text: "yes",
        messageId,
      });
      assert.isString(signed);
      const line = yield* Effect.promise(() => Spine.takeTurnStatus(messageId));
      assert.strictEqual(line.trim(), engine("status", "--line").trim());
      assert.match(line, /BRIDGECODE demo \(4\.6\.7\)/u);

      // The signed reply is the user's answer.
      assert.match(engine("answer", "--q", "1", "yes", "--quote", "yes"), /question 1: yes/);
    }),
);
