// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/process-env-in-effect -- the fixture is a real installed project and a real Windows shell.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { OrchestratorMcpDelegateTaskInput } from "@t3tools/contracts/orchestratorMcp";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { buildAppPackageSync } from "./appPackage.ts";
import * as Spine from "./BridgecodeSpine.ts";

// G6.C1: every tool and argument the installed policy tells a root to use exists in the root's session,
// and the policy's engine command runs from the root's shell when the machine has no Node of its own.
const vendored = NodePath.resolve(import.meta.dirname, "../../../desktop/resources/bridgecode");
const BASE = NodeFS.realpathSync.native(
  NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bc root policy ")),
);
const STATE = NodePath.join(BASE, "state");
const EDITIONS = [
  ["fusion", "CLAUDE.md"],
  ["claude", "CLAUDE.md"],
  ["codex", "AGENTS.md"],
] as const;

const installed = (edition: (typeof EDITIONS)[number][0]) =>
  Effect.gen(function* () {
    const pkg = buildAppPackageSync({ packageRoot: vendored, outDir: NodePath.join(STATE, "pkg") });
    const installer = yield* Spine.makeInstaller({
      package: pkg,
      publicKeyPem: Spine.receiptKeys(STATE).publicKeyPem,
    });
    const root = NodeFS.mkdtempSync(NodePath.join(BASE, `${edition} `));
    NodeChildProcess.spawnSync("git", ["init", "-q", "-b", "main"], { cwd: root });
    const result = yield* installer.install({ projectRoot: root, edition });
    assert.strictEqual(result.state, "ready", result.notice);
    return root;
  });

it.effect.each(EDITIONS)(
  "G6.C1 the %s policy names only tools and arguments its root has",
  ([edition, file]) =>
    Effect.gen(function* () {
      const root = yield* installed(edition);
      const policy = NodeFS.readFileSync(NodePath.join(root, file), "utf8");
      const threadId = `policy-root-${edition}`;
      assert.isNotNull(
        Spine.bridgecodeRootFor({ threadId, cwd: root, delegated: false, worktreePath: null }),
      );
      // The app's tools the policy names, read from the policy itself.
      const named = [...new Set(policy.match(/`(bridgecode_[a-z_]+|delegate_task)`/gu) ?? [])].map(
        (quoted) => quoted.slice(1, -1),
      );
      assert.deepStrictEqual(named.toSorted(), ["bridgecode_dispatch", "delegate_task"]);
      for (const tool of named) assert.isTrue(Spine.toolAllowed(threadId, tool), tool);
      // The dispatch arguments the policy describes, by the tool's input field names.
      const dispatch = Object.keys(Spine.DispatchToolInput.fields);
      for (const [words, field] of [
        ["the role", "role"],
        ["the criterion IDs in scope", "criteria"],
        ["the assignment", "assignment"],
        ["a request key", "requestKey"],
        ["`worktree: true`", "worktree"],
      ] as const) {
        assert.include(policy, words, field);
        assert.include(dispatch, field);
      }
      // delegate_task runs "on that model and effort": its target names both.
      assert.include(policy, "`delegate_task` tool on that model and effort");
      assert.include(Object.keys(OrchestratorMcpDelegateTaskInput.fields), "target");
    }),
);

it.effect.skipIf(HostProcess.Platform.defaultValue() !== "win32")(
  "G6.C1 the policy's engine command runs from a root's shell on a PATH with no system Node",
  () =>
    Effect.gen(function* () {
      const root = yield* installed("fusion");
      const threadId = "policy-root-shell";
      assert.isNotNull(
        Spine.bridgecodeRootFor({ threadId, cwd: root, delegated: false, worktreePath: null }),
      );
      Spine.prepareBridgecodeBin(STATE);
      const system32 = NodePath.join(process.env.SystemRoot ?? "C:\\Windows", "System32");
      const environment = Spine.bridgecodeEnvironment(
        { SystemRoot: process.env.SystemRoot, PATH: system32 },
        { threadId, cwd: root, delegated: false, worktreePath: null },
      );
      const where = NodeChildProcess.spawnSync("where.exe", ["node.exe"], {
        env: { ...environment, PATH: system32 },
        encoding: "utf8",
      });
      assert.notStrictEqual(where.status, 0, "the machine's PATH here holds no node.exe");
      // The command exactly as the policy writes it, typed into the root's shell.
      const policy = NodeFS.readFileSync(NodePath.join(root, "CLAUDE.md"), "utf8");
      assert.include(policy, "`node .bridgecode/engine/engine.mjs`");
      const run = NodeChildProcess.spawnSync(
        "cmd.exe",
        ["/d", "/c", "node .bridgecode/engine/engine.mjs flow"],
        { cwd: root, env: environment, encoding: "utf8", windowsHide: true },
      );
      assert.strictEqual(run.status, 0, `${run.stdout}${run.stderr}`);
      assert.match(run.stdout, /DEFINE/u);
    }),
);
