// oxlint-disable effecttsgo/node-builtin-import -- real CLI fixtures.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { loadAppPackage } from "./appPackage.ts";
import { makeInstaller, type InstallNotice, type Installer } from "./BridgecodeSpine.ts";

const packageRoot =
  process.env.BRIDGECODE_PACKAGE_ROOT ??
  NodeURL.fileURLToPath(new URL("../../../desktop/resources/bridgecode", import.meta.url));

const fixture = (test: (installer: Installer, projectRoot: string) => Effect.Effect<void>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bc-install-"))),
    (root) =>
      Effect.gen(function* () {
        const pkg = loadAppPackage(packageRoot);
        const installer = yield* makeInstaller({ package: pkg });
        yield* test(installer, root);
      }),
    (root) => Effect.sync(() => NodeFS.rmSync(root, { recursive: true, force: true })),
  );

const ready = (notice: InstallNotice) => assert.strictEqual(notice.state, "ready", notice.notice);
const record = ".bridgecode/installation.json";
const newerRecord = (root: string) => {
  const file = NodePath.join(root, record);
  NodeFS.mkdirSync(NodePath.dirname(file));
  const text = JSON.stringify({
    version: "9.9.9",
    edition: "codex",
    agents: { path: "AGENTS.md" },
  });
  NodeFS.writeFileSync(file, text);
  return text;
};

it.effect("installs and changes edition in both directions", () =>
  fixture((installer, projectRoot) =>
    Effect.gen(function* () {
      ready(yield* installer.install({ projectRoot, edition: "codex" }));
      const readMetadata = () =>
        JSON.parse(NodeFS.readFileSync(NodePath.join(projectRoot, record), "utf8"));
      assert.strictEqual(readMetadata().edition, "codex");
      assert.isFalse(readMetadata().hooksEnabled);
      for (const edition of ["claude", "codex"] as const) {
        const choice = yield* installer.changeChoice({ projectRoot, edition });
        ready(choice);
        const metadata = readMetadata();
        assert.strictEqual(metadata.edition, edition);
        assert.isFalse(metadata.hooksEnabled);
      }
    }),
  ),
);

it.effect("chooses Custom and returns to the edition of a newer install", () =>
  fixture((installer, projectRoot) =>
    Effect.gen(function* () {
      const text = newerRecord(projectRoot);
      const custom = yield* installer.changeChoice({ projectRoot, edition: "custom" });
      ready(custom);
      assert.strictEqual(custom.continuations?.[0]?.slug, "Adapt Bridgecode");
      assert.strictEqual((yield* installer.engineReport({ projectRoot })).edition, "custom");
      ready(yield* installer.changeChoice({ projectRoot, edition: "codex" }));
      assert.strictEqual((yield* installer.engineReport({ projectRoot })).edition, "codex");
      assert.strictEqual(NodeFS.readFileSync(NodePath.join(projectRoot, record), "utf8"), text);
    }),
  ),
);

it.effect("restores a missing managed file, stops on an edited one and keeps it on repair", () =>
  fixture((installer, projectRoot) =>
    Effect.gen(function* () {
      ready(yield* installer.install({ projectRoot }));
      const file = NodePath.join(projectRoot, ".bridgecode/engine/engine.mjs");
      const original = NodeFS.readFileSync(file, "utf8");
      NodeFS.unlinkSync(file);
      ready(yield* installer.confirmUpdate({ projectRoot }));
      assert.strictEqual(NodeFS.readFileSync(file, "utf8"), original);
      NodeFS.writeFileSync(file, "my edit");
      const stopped = yield* installer.confirmUpdate({ projectRoot });
      assert.include(stopped.notice, "edited in this project: .bridgecode/engine/engine.mjs");
      assert.strictEqual(NodeFS.readFileSync(file, "utf8"), "my edit");
      ready(yield* installer.repair({ projectRoot }));
      assert.strictEqual(NodeFS.readFileSync(file + ".backup", "utf8"), "my edit");
      assert.strictEqual(NodeFS.readFileSync(file, "utf8"), original);
    }),
  ),
);

it.effect("holds an old task and puts its later fate in goals", () =>
  fixture((installer, projectRoot) =>
    Effect.gen(function* () {
      const meta = NodePath.join(projectRoot, ".bridgecode");
      const task = NodePath.join(projectRoot, "agentic/tasks/example");
      NodeFS.mkdirSync(meta);
      NodeFS.mkdirSync(task, { recursive: true });
      NodeFS.writeFileSync(NodePath.join(meta, "app-installation.json"), '{"files":{}}');
      NodeFS.writeFileSync(
        NodePath.join(task, "state.json"),
        '{"state":"DEFINE","brief":"Keep the goal"}',
      );
      NodeFS.writeFileSync(
        NodePath.join(task, "log.jsonl"),
        '{"ev":"prompt","t":"2026-12-01T10:00:00Z","text":"The button, never in red."}\n',
      );
      assert.strictEqual(
        (yield* installer.open({ projectRoot, autoInstall: true })).state,
        "update-held",
      );
      ready(
        yield* installer.confirmUpdate({
          projectRoot,
          fates: [{ slug: "example", fate: "later" }],
        }),
      );
      assert.include(
        NodeFS.readFileSync(NodePath.join(projectRoot, "agentic/goals.md"), "utf8"),
        '- "Keep the goal" (what was done is in agentic/tasks/example)',
      );
      const where = NodeChildProcess.spawnSync(
        process.execPath,
        [".bridgecode/engine/engine.mjs", "where", "never in red"],
        { cwd: projectRoot, encoding: "utf8" },
      );
      assert.include(where.stdout, "never in red");
    }),
  ),
);

it.effect("leaves a newer installation alone", () =>
  fixture((installer, projectRoot) =>
    Effect.gen(function* () {
      const text = newerRecord(projectRoot);
      const opened = yield* installer.open({ projectRoot, autoInstall: true });
      ready(opened);
      assert.strictEqual(opened.wrote, 0);
      assert.deepStrictEqual((yield* installer.engineReport({ projectRoot })).doctor, {
        ok: true,
        warnings: [],
      });
      for (const operation of [
        installer.changeChoice({ projectRoot, edition: "claude" }),
        installer.repair({ projectRoot }),
        installer.confirmUpdate({ projectRoot }),
        installer.uninstall({ projectRoot }),
      ]) {
        const result = yield* operation;
        assert.strictEqual(result.state, "failed");
        assert.strictEqual(
          result.notice,
          "This project has Bridgecode 9.9.9, newer than this app's 4.6.12. Update the app, or use the terminal.",
        );
      }
      assert.strictEqual(NodeFS.readFileSync(NodePath.join(projectRoot, record), "utf8"), text);
    }),
  ),
);

it.effect("recognizes what every earlier app installed, with and without its extensions", () =>
  Effect.promise(async () => {
    const dir = packageRoot;
    const load = (name: string) =>
      import(NodeURL.pathToFileURL(NodePath.join(dir, "src", name)).href);
    const { releaseFor } = await load("verification.mjs");
    const { loadPackageContext } = await load("manifest.mjs");
    const context = await loadPackageContext(dir);
    const builds = NodeFS.readdirSync(NodePath.join(dir, "legacy"))
      .filter((name) => name.includes("-app."))
      .map((name) => name.slice(0, -5));
    assert.strictEqual(builds.length, 16);
    for (const version of builds)
      for (const edition of ["fusion", "claude", "codex"])
        for (const extensions of [
          [],
          ["cheapgpt-cheap"],
          ["cheapgpt-cheap-100", "cloop-town"],
          ["cloop-high"],
        ])
          await releaseFor(context, version, { edition, extensions });
  }),
);

it.effect(
  "continuing an old task keeps edits without a commit; not needed removes only its own",
  () =>
    fixture((installer, projectRoot) =>
      Effect.gen(function* () {
        const git = (...args: string[]) => {
          const r = NodeChildProcess.spawnSync(
            "git",
            ["-c", "user.name=a", "-c", "user.email=a@b", ...args],
            { cwd: projectRoot, encoding: "utf8" },
          );
          assert.strictEqual(r.status, 0, r.stderr);
          return r.stdout;
        };
        git("init", "-q");
        git("commit", "-q", "--allow-empty", "-m", "first");
        const meta = NodePath.join(projectRoot, ".bridgecode");
        NodeFS.mkdirSync(meta);
        NodeFS.writeFileSync(NodePath.join(meta, "app-installation.json"), '{"files":{}}');
        for (const slug of ["keep", "drop", "drop-add"]) {
          const task = NodePath.join(projectRoot, "agentic/tasks", slug);
          NodeFS.mkdirSync(task, { recursive: true });
          NodeFS.writeFileSync(NodePath.join(task, "state.json"), '{"state":"LOOP","brief":"b"}');
          git("branch", `bc/${slug}`);
        }
        const worktrees = ["keep-1a", "drop-2b"].map((name) => {
          const path = NodePath.join(projectRoot, "temporary/worktrees", name);
          git("worktree", "add", "-q", "-b", `bc/${name}`, path);
          NodeFS.writeFileSync(NodePath.join(path, "edit.txt"), "no commit yet");
          return path;
        });
        const result = yield* installer.confirmUpdate({
          projectRoot,
          fates: [
            { slug: "keep", fate: "now" },
            { slug: "drop", fate: "not-needed" },
            { slug: "drop-add", fate: "now" },
          ],
        });
        ready(result);
        // One goal is open at a time: one conversation takes both, in order.
        assert.strictEqual(result.continuations?.length, 1);
        assert.match(
          result.continuations![0]!.firstMessage,
          /: (keep, drop-add|drop-add, keep)\. /,
        );
        const goals = NodeFS.readFileSync(NodePath.join(projectRoot, "agentic/goals.md"), "utf8");
        assert.include(goals, "agentic/tasks/keep)");
        assert.include(goals, "agentic/tasks/drop-add)");
        assert.notInclude(goals, "agentic/tasks/drop)");
        assert.isTrue(NodeFS.existsSync(NodePath.join(worktrees[0]!, "edit.txt")));
        assert.isFalse(NodeFS.existsSync(worktrees[1]!));
        assert.deepStrictEqual(
          git("branch", "--list", "--format=%(refname:short)", "bc/*").trim().split("\n"),
          ["bc/drop-add", "bc/keep", "bc/keep-1a"],
        );
      }),
    ),
);

it.effect("an update that stops deletes nothing of a task marked as not needed", () =>
  fixture((installer, projectRoot) =>
    Effect.gen(function* () {
      const git = (...args: string[]) =>
        NodeChildProcess.spawnSync(
          "git",
          ["-c", "user.name=t", "-c", "user.email=t@t", "-C", projectRoot, ...args],
          { encoding: "utf8" },
        );
      git("init", "-q");
      git("commit", "-q", "--allow-empty", "-m", "first");
      ready(yield* installer.install({ projectRoot, edition: "codex" }));
      const file = NodePath.join(projectRoot, record);
      const metadata = JSON.parse(NodeFS.readFileSync(file, "utf8"));
      NodeFS.writeFileSync(file, JSON.stringify({ ...metadata, version: "4.6.7" }));
      NodeFS.writeFileSync(NodePath.join(projectRoot, ".bridgecode/engine/engine.mjs"), "my edit");
      const task = NodePath.join(projectRoot, "agentic/tasks/drop");
      NodeFS.mkdirSync(task, { recursive: true });
      NodeFS.writeFileSync(NodePath.join(task, "state.json"), '{"state":"LOOP","brief":"b"}');
      const worktree = NodePath.join(projectRoot, "temporary/worktrees/drop");
      git("worktree", "add", "-q", "-b", "bc/drop", worktree);
      const edit = NodePath.join(worktree, "edit.txt");
      NodeFS.writeFileSync(edit, "no commit yet");

      const fates = [{ slug: "drop", fate: "not-needed" as const }];
      for (const stopped of [
        yield* installer.confirmUpdate({ projectRoot, fates }),
        yield* installer.changeChoice({ projectRoot, edition: "claude", fates }),
      ]) {
        assert.include(stopped.notice, "edited in this project");
        assert.isTrue(NodeFS.existsSync(edit));
      }
      ready(yield* installer.repair({ projectRoot, fates }));
      assert.isFalse(NodeFS.existsSync(edit));
    }),
  ),
);

it.effect("repair keeps a command the owner added beside Bridgecode's hook", () =>
  fixture((installer, projectRoot) =>
    Effect.gen(function* () {
      const made = NodeChildProcess.spawnSync(
        process.execPath,
        [
          NodePath.join(packageRoot, "bin/bridgecode.mjs"),
          "install",
          "--edition",
          "claude",
          "--hooks",
          "--project",
          projectRoot,
        ],
        { cwd: projectRoot, encoding: "utf8" },
      );
      assert.strictEqual(made.status, 0, made.stderr);
      const file = NodePath.join(projectRoot, ".claude/settings.json");
      const clean = NodeFS.readFileSync(file, "utf8");
      const config = JSON.parse(clean);
      config.hooks.UserPromptSubmit[0].hooks.push({ type: "command", command: "echo mine" });
      const mention = { type: "command", command: "node check.mjs --except bridgecode-turn.mjs" };
      NodeFS.writeFileSync(file, JSON.stringify(config));
      ready(yield* installer.repair({ projectRoot }));
      const after = NodeFS.readFileSync(file, "utf8");
      assert.include(after, "echo mine");
      assert.strictEqual(
        after.split("bridgecode-turn.mjs").length,
        clean.split("bridgecode-turn.mjs").length,
      );
      // Naming our file is not being our hook: whatever Repair answers, the owner's command stays.
      const other = JSON.parse(after);
      other.hooks.UserPromptSubmit.push({ hooks: [mention] });
      NodeFS.writeFileSync(file, JSON.stringify(other));
      yield* installer.repair({ projectRoot });
      assert.include(NodeFS.readFileSync(file, "utf8"), mention.command);
    }),
  ),
);
