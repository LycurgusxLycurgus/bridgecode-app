// oxlint-disable effecttsgo/node-builtin-import -- the fixture is a real Git repository with the shipped package installed.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { assert, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { T3_CODE_ORCHESTRATION_INSTRUCTIONS } from "@t3tools/provider-core/server/orchestrationInstructions";
import * as Effect from "effect/Effect";
import * as CodexAdapterV2 from "../orchestration-v2/Adapters/CodexAdapter.ts";
import { buildAppPackageSync } from "./appPackage.ts";
import * as Spine from "./BridgecodeSpine.ts";

// G6.C1 for Codex roots: the installed AGENTS.md is the policy, delivered once by Codex itself;
// none of T3's dispatch guidance reaches the root; a delegated child reads no project instruction file.
const vendored = NodePath.resolve(import.meta.dirname, "../../../desktop/resources/bridgecode");
const BASE = NodeFS.realpathSync.native(
  NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bc codex root ")),
);

const codexProject = Effect.fn("codexRoot.project")(function* () {
  const state = NodePath.join(BASE, "state");
  const pkg = buildAppPackageSync({ packageRoot: vendored, outDir: NodePath.join(state, "pkg") });
  const installer = yield* Spine.makeInstaller({
    package: pkg,
    publicKeyPem: Spine.receiptKeys(state).publicKeyPem,
  });
  const root = NodeFS.mkdtempSync(NodePath.join(BASE, "project "));
  const git = (...args: string[]) =>
    NodeChildProcess.spawnSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@localhost", ...args],
      { cwd: root },
    );
  git("init", "-q", "-b", "main");
  git("commit", "-q", "--allow-empty", "-m", "base");
  const opened = yield* installer.install({ projectRoot: root, edition: "codex", extensions: [] });
  assert.strictEqual(opened.state, "ready", opened.notice);
  return root;
});

it.effect("G6.C1 a Codex-only install holds the 4.6.7 policy once, in AGENTS.md", () =>
  Effect.gen(function* () {
    const root = yield* codexProject();
    const agents = NodeFS.readFileSync(NodePath.join(root, "AGENTS.md"), "utf8");
    assert.strictEqual(agents.split("bridgecode:managed:start").length - 1, 1);
    assert.match(agents, /<!-- bridgecode:managed:start version="4\.6\.7-app\.\d+"/u);
    assert.isFalse(NodeFS.existsSync(NodePath.join(root, "CLAUDE.md")));
  }),
);

it.effect(
  "G6.C1 a Codex root reads its project's AGENTS.md and none of T3's dispatch guidance",
  () =>
    Effect.gen(function* () {
      const root = yield* codexProject();
      const threadId = ThreadId.make("codex-root-policy");
      assert.isNotNull(
        Spine.bridgecodeRootFor({ threadId, cwd: root, delegated: false, worktreePath: null }),
      );
      const params = CodexAdapterV2.codexThreadRuntimeParams({
        backgroundCompaction: false,
        lateBackgroundCompaction: false,
        mcpToolRefresh: false,
        threadId,
        mcpSession: undefined,
        runtimePolicy: { runtimeMode: "full-access", interactionMode: "default", cwd: root },
      });
      assert.isUndefined(params.config.project_doc_max_bytes);
      const context = CodexAdapterV2.codexTurnAdditionalContext({
        threadId,
        runtime: { model: "gpt-6.1-sol" },
        tools: { browser: false, device: false },
      });
      const text = Object.values(context)
        .map((entry) => entry.value)
        .join("\n");
      assert.notInclude(text, T3_CODE_ORCHESTRATION_INSTRUCTIONS.trim().slice(0, 120));
      assert.isFalse(Object.keys(context).some((key) => key.startsWith("t3_code_orchestration")));
    }),
);
