// oxlint-disable effecttsgo/node-builtin-import -- the fixtures are real files and processes on disk.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeCrypto from "node:crypto";
import * as NodeChildProcess from "node:child_process";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { buildAppPackageSync } from "./appPackage.ts";
import { makeInstaller, receiptKeys } from "./BridgecodeSpine.ts";

const pinned = NodePath.resolve("../desktop/resources/bridgecode");
const snapshot = (dir: string): Record<string, string> => {
  const files: Record<string, string> = {};
  const walk = (at: string, prefix = "") => {
    for (const entry of NodeFS.readdirSync(at, { withFileTypes: true })) {
      const path = NodePath.join(at, entry.name);
      const name = prefix + entry.name;
      if (entry.isDirectory()) walk(path, `${name}/`);
      else files[name] = NodeFS.readFileSync(path).toString("base64");
    }
  };
  walk(dir);
  return files;
};

it.effect.each(["now", "later", "not-needed"] as const)("G5.C4 holds and applies %s", (fate) =>
  Effect.gen(function* () {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bc-fates-"));
    const root = NodePath.join(dir, "project");
    NodeFS.mkdirSync(root);
    const git = (...args: string[]) =>
      NodeChildProcess.execFileSync(
        "git",
        ["-c", "user.name=test", "-c", "user.email=test@localhost", ...args],
        { cwd: root },
      );
    git("init", "-q", "-b", "main");
    git("commit", "-q", "--allow-empty", "-m", "base");
    const pkg = buildAppPackageSync({ packageRoot: pinned, outDir: NodePath.join(dir, "package") });
    const installer = yield* makeInstaller({
      package: pkg,
      publicKeyPem: receiptKeys(NodePath.join(dir, "keys")).publicKeyPem,
    });
    assert.strictEqual((yield* installer.install({ projectRoot: root })).state, "ready");
    const files: Record<string, string> = {};
    const collect = (at: string) => {
      for (const entry of NodeFS.readdirSync(at, { withFileTypes: true })) {
        if (at === root && [".git", "agentic"].includes(entry.name)) continue;
        const path = NodePath.join(at, entry.name);
        if (entry.isDirectory()) collect(path);
        else
          files[NodePath.relative(root, path).replaceAll("\\", "/")] = NodeCrypto.createHash(
            "sha256",
          )
            .update(NodeFS.readFileSync(path))
            .digest("hex");
      }
    };
    collect(root);
    for (const name of ["CLAUDE.md", "AGENTS.md"]) {
      const path = NodePath.join(root, name);
      if (NodeFS.existsSync(path))
        files[name] = NodeCrypto.createHash("sha256")
          .update(NodeFS.readFileSync(path))
          .digest("hex");
    }
    NodeFS.rmSync(NodePath.join(root, ".bridgecode/installation.json"));
    NodeFS.writeFileSync(
      NodePath.join(root, ".bridgecode/app-installation.json"),
      JSON.stringify({ app: "t3code", version: "4.6.0", digest: "fixture", enabled: true, files }),
    );
    const task = NodePath.join(root, "agentic/tasks/old-task");
    const temp = NodePath.join(root, "temporary/old-task");
    NodeFS.mkdirSync(task, { recursive: true });
    NodeFS.mkdirSync(NodePath.join(temp, "runs"), { recursive: true });
    NodeFS.mkdirSync(NodePath.join(temp, "out"), { recursive: true });
    const worktree = NodePath.join(temp, "wt", "call1");
    git("branch", "bc/old-task");
    git("worktree", "add", "-q", "-b", "bc/old-task-call1", worktree, "HEAD");
    NodeFS.writeFileSync(
      NodePath.join(task, "state.json"),
      JSON.stringify({
        state: "DEFINE",
        route: "FOCUSED",
        version: "4.6.0",
        brief: "A recorded goal",
        calls: { call1: { worktree } },
      }),
    );
    NodeFS.writeFileSync(NodePath.join(task, "extra.txt"), "record bytes\n");
    NodeFS.writeFileSync(NodePath.join(temp, "runs", "run.txt"), "run bytes\n");
    NodeFS.writeFileSync(NodePath.join(temp, "out", "out.txt"), "output bytes\n");
    const original = snapshot(task);
    const before = snapshot(root);
    const held = yield* installer.open({ projectRoot: root, autoInstall: true });
    assert.strictEqual(held.state, "update-held");
    assert.deepStrictEqual(
      held.tasks?.map((t) => t.slug),
      ["old-task"],
    );
    assert.deepStrictEqual(snapshot(root), before);
    assert.strictEqual(
      (yield* installer.confirmUpdate({ projectRoot: root, fates: [] })).state,
      "update-held",
    );
    assert.deepStrictEqual(snapshot(root), before);
    assert.strictEqual(
      (yield* installer.confirmUpdate({
        projectRoot: root,
        fates: [
          { slug: "old-task", fate },
          { slug: "extra", fate },
        ],
      })).state,
      "update-held",
    );
    assert.deepStrictEqual(snapshot(root), before);
    const result = yield* installer.confirmUpdate({
      projectRoot: root,
      fates: [{ slug: "old-task", fate }],
    });
    assert.strictEqual(result.state, "ready", result.notice);
    const archive = NodePath.join(root, ".bridgecode/archive/old-task");
    if (fate === "not-needed") {
      assert.isFalse(NodeFS.existsSync(archive));
      assert.match(
        NodeFS.readFileSync(NodePath.join(root, "temporary/discarded-tasks.md"), "utf8"),
        /^\d{4}-\d\d-\d\d old-task: A recorded goal\n$/,
      );
    } else {
      assert.deepStrictEqual(snapshot(NodePath.join(archive, "task")), original);
      assert.strictEqual(
        NodeFS.readFileSync(NodePath.join(archive, "runs/run.txt"), "utf8"),
        "run bytes\n",
      );
      assert.strictEqual(
        NodeFS.readFileSync(NodePath.join(archive, "out/out.txt"), "utf8"),
        "output bytes\n",
      );
      if (fate === "later") {
        const rubric = NodePath.join(root, "agentic/rubric.md");
        const backlog = NodeFS.existsSync(rubric)
          ? rubric
          : NodePath.join(root, "temporary/backlog-tasks.md");
        assert.include(
          NodeFS.readFileSync(backlog, "utf8"),
          '"A recorded goal" (archived at .bridgecode/archive/old-task)',
        );
      } else {
        assert.strictEqual(result.continuations?.[0]?.slug, "old-task");
        assert.include(
          result.continuations?.[0]?.firstMessage ?? "",
          ".bridgecode/archive/old-task",
        );
      }
    }
    assert.isFalse(NodeFS.existsSync(task));
    assert.isFalse(NodeFS.existsSync(temp));
    assert.isFalse(NodeFS.existsSync(worktree));
    for (const branch of ["bc/old-task", "bc/old-task-call1"])
      assert.throws(() => git("show-ref", "--verify", "--quiet", `refs/heads/${branch}`));
    if (fate === "not-needed")
      assert.throws(() => git("show-ref", "--verify", "--quiet", "refs/heads/bc-archive/old-task"));
    else git("show-ref", "--verify", "--quiet", "refs/heads/bc-archive/old-task");
    const report = yield* installer.engineReport({ projectRoot: root });
    assert.strictEqual(report.installedVersion, report.bundledVersion);
  }),
);

it.effect("holds corrupt state and preflights all task reads before moving anything", () =>
  Effect.gen(function* () {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bc-fates-read-"));
    const root = NodePath.join(dir, "project");
    NodeFS.mkdirSync(root);
    NodeChildProcess.execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
    const pkg = buildAppPackageSync({ packageRoot: pinned, outDir: NodePath.join(dir, "package") });
    const installer = yield* makeInstaller({
      package: pkg,
      publicKeyPem: receiptKeys(NodePath.join(dir, "keys")).publicKeyPem,
    });
    assert.strictEqual((yield* installer.install({ projectRoot: root })).state, "ready");
    const tasks = NodePath.join(root, "agentic", "tasks");
    NodeFS.mkdirSync(NodePath.join(tasks, "a-valid"), { recursive: true });
    NodeFS.mkdirSync(NodePath.join(tasks, "z-broken"), { recursive: true });
    NodeFS.writeFileSync(
      NodePath.join(tasks, "a-valid", "state.json"),
      JSON.stringify({ state: "DEFINE", version: "4.6.0", calls: {} }),
    );
    NodeFS.writeFileSync(NodePath.join(tasks, "z-broken", "state.json"), "not json");
    NodeFS.writeFileSync(
      NodePath.join(tasks, "z-broken", "log.jsonl"),
      JSON.stringify({ ev: "init", snap: { reason: "Recover this goal" } }) + "\n",
    );
    const before = snapshot(root);
    const held = yield* installer.confirmUpdate({ projectRoot: root });
    assert.strictEqual(held.state, "update-held");
    assert.deepStrictEqual(
      held.tasks?.find((task) => task.slug === "z-broken"),
      { slug: "z-broken", state: "unreadable", goal: "Recover this goal" },
    );
    const result = yield* installer.confirmUpdate({
      projectRoot: root,
      fates: [
        { slug: "a-valid", fate: "later" },
        { slug: "z-broken", fate: "later" },
      ],
    });
    assert.strictEqual(result.state, "failed");
    assert.deepStrictEqual(snapshot(root), before);
  }),
);
