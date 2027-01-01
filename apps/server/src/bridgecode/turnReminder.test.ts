// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/process-env-in-effect -- real hook and Git fixtures.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { loadAppPackage } from "./appPackage.ts";
import {
  afterClaudeCompaction,
  makeInstaller,
  prepareTurnHook,
  turnReminder,
  turnStarts,
} from "./BridgecodeSpine.ts";

const packageRoot = NodeURL.fileURLToPath(
  new URL("../../../desktop/resources/bridgecode", import.meta.url),
);

it.effect(
  "recovers the open work once, keeps the whole prompt, and skips a native hook that runs",
  () =>
    Effect.acquireUseRelease(
      Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bc-reminder-"))),
      (dir) =>
        Effect.gen(function* () {
          const cwd = NodePath.join(dir, "project");
          const stateDir = NodePath.join(dir, "state");
          NodeFS.mkdirSync(cwd);
          const pkg = loadAppPackage(packageRoot);
          const installer = yield* makeInstaller({ package: pkg });
          const installed = yield* installer.install({ projectRoot: cwd, edition: "codex" });
          assert.strictEqual(installed.state, "ready", installed.notice);
          prepareTurnHook(stateDir, pkg);
          NodeFS.mkdirSync(NodePath.join(cwd, "agentic"), { recursive: true });
          NodeFS.writeFileSync(
            NodePath.join(cwd, "agentic/goals.md"),
            "# Goals\n\nReviewed through: 0\n\n## Always holds\n\n## Later\n- Finish the open work.\n",
          );

          const threadId = "test-thread";
          const thread = { id: threadId, lineage: { relationshipToParent: null } };
          turnStarts(thread as unknown as Parameters<typeof turnStarts>[0], cwd);
          let count = 0;
          const send = (text: string, more: { isNew?: boolean; createdBy?: string } = {}) => {
            const message = {
              messageId: `m${++count}`,
              text,
              createdBy: more.createdBy ?? "user",
            };
            return turnReminder({
              threadId,
              driver: "codex",
              isNew: more.isNew ?? false,
              message,
            }).pipe(Effect.map((entries) => entries.map((entry) => entry.text).join("")));
          };
          const text = "  Keep these words.\n\nKeep this second line too.\n";
          const first = yield* send(text, { isNew: true });
          assert.include(first, "Finish the open work.");
          assert.include(first, "Start this reply with text");
          assert.isTrue(
            first.indexOf("Finish the open work.") < first.indexOf("Start this reply with text"),
          );
          const log = NodePath.join(cwd, ".git/bridgecode-words.jsonl");
          const recorded = JSON.parse(NodeFS.readFileSync(log, "utf8"));
          assert.strictEqual(recorded.text, text);
          assert.strictEqual(recorded.session, threadId);

          const second = yield* send("Continue.");
          assert.notInclude(second, "Finish the open work.");
          assert.include(second, "Start this reply with text");
          assert.strictEqual(yield* send("An agent wrote this.", { createdBy: "agent" }), "");
          assert.strictEqual(yield* send("/compact"), "");
          assert.include(yield* afterClaudeCompaction(threadId), "Finish the open work.");
          assert.notInclude(NodeFS.readFileSync(log, "utf8"), "An agent wrote this.");
          // A conversation in a worktree that has no installation of its own.
          const worktree = NodePath.join(dir, "worktree");
          NodeChildProcess.spawnSync("git", ["-C", cwd, "worktree", "add", "-q", worktree]);
          assert.isFalse(NodeFS.existsSync(NodePath.join(worktree, ".bridgecode")));
          turnStarts(thread as unknown as Parameters<typeof turnStarts>[0], worktree);
          assert.include(yield* send("From the worktree."), "Start this reply with text");
          assert.include(NodeFS.readFileSync(log, "utf8"), "From the worktree.");
          turnStarts(thread as unknown as Parameters<typeof turnStarts>[0], cwd);
          const record = NodePath.join(cwd, ".bridgecode/installation.json");
          const metadata = JSON.parse(NodeFS.readFileSync(record, "utf8"));
          NodeFS.writeFileSync(record, JSON.stringify({ ...metadata, hooksEnabled: true }));
          const home = process.env.CODEX_HOME;
          process.env.CODEX_HOME = dir;
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              if (home === undefined) delete process.env.CODEX_HOME;
              else process.env.CODEX_HOME = home;
            }),
          );
          // Codex has not been told to trust the project's hook yet, so the app still keeps the words.
          const waiting = yield* send("Not approved yet.");
          assert.include(waiting, "Start this reply with text");
          const hooks = NodePath.join(NodeFS.realpathSync.native(cwd), ".codex", "hooks.json");
          NodeFS.writeFileSync(
            NodePath.join(dir, "config.toml"),
            `[hooks.state.'${hooks}:user_prompt_submit:0:0']\n`,
          );
          const before = NodeFS.readFileSync(log, "utf8");
          assert.strictEqual(yield* send("Native hook.", { isNew: true }), "");
          assert.strictEqual(NodeFS.readFileSync(log, "utf8"), before);
        }),
      (dir) => Effect.sync(() => NodeFS.rmSync(dir, { recursive: true, force: true })),
    ),
);
