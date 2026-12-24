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

const pinned = process.env.BRIDGECODE_PACKAGE_ROOT ?? "";
it.effect.skipIf(!NodeFS.existsSync(NodePath.join(pinned, "package.json")))(
  "CLI installs once and preserves user instructions and migration memory",
  () =>
    Effect.gen(function* () {
      const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bridge-install-"));
      const state = NodePath.join(dir, "state");
      const pkg = buildAppPackageSync({
        packageRoot: pinned,
        outDir: NodePath.join(state, "package"),
      });
      const installer = yield* makeInstaller({
        package: pkg,
        publicKeyPem: receiptKeys(state).publicKeyPem,
      });
      const terminal = NodePath.join(dir, "terminal");
      NodeFS.mkdirSync(terminal);
      NodeChildProcess.execFileSync(process.execPath, [
        NodePath.join(pinned, "bin/bridgecode.mjs"),
        "install",
        "--project",
        terminal,
        "--edition",
        "fusion",
        "--no-hooks",
        "--json",
      ]);
      assert.strictEqual(
        (yield* installer.open({ projectRoot: terminal, autoInstall: true })).state,
        "incompatible",
      );
      const standalone = NodePath.join(dir, "standalone");
      NodeFS.mkdirSync(NodePath.join(standalone, ".cheapgpt"), { recursive: true });
      assert.strictEqual(
        (yield* installer.open({ projectRoot: standalone, autoInstall: true })).state,
        "incompatible",
      );
      const root = NodePath.join(dir, "project");
      NodeFS.mkdirSync(root);
      NodeChildProcess.execFileSync("git", ["init", "-q", root]);
      NodeFS.writeFileSync(NodePath.join(root, "CLAUDE.md"), "My own instructions.\n");
      assert.strictEqual(
        (yield* installer.open({ projectRoot: root, autoInstall: true })).state,
        "offer",
      );
      assert.strictEqual(
        (yield* installer.open({ projectRoot: root, autoInstall: false })).state,
        "manual",
      );
      const [a, b] = yield* Effect.all(
        [installer.install({ projectRoot: root }), installer.install({ projectRoot: root })],
        { concurrency: "unbounded" },
      );
      assert.deepStrictEqual([a.state, b.state], ["ready", "ready"]);
      assert.deepStrictEqual([a.wrote, b.wrote].sort(), [0, 1]);
      assert.include(
        NodeFS.readFileSync(NodePath.join(root, "CLAUDE.md"), "utf8"),
        "My own instructions.",
      );
      assert.isFalse(NodeFS.existsSync(NodePath.join(root, ".claude/settings.json")));
      const doctor = NodeChildProcess.execFileSync(
        process.execPath,
        [pkg.cli, "doctor", "--project", root, "--json"],
        { encoding: "utf8" },
      );
      assert.isTrue((JSON.parse(doctor) as { ok: boolean }).ok);
      const scan = (folder: string): string[] =>
        NodeFS.readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
          const file = NodePath.join(folder, entry.name);
          return entry.name === ".git" ? [] : entry.isDirectory() ? scan(file) : [file];
        });
      assert.deepStrictEqual(
        scan(root).filter((file) => NodeFS.readFileSync(file, "utf8").includes("codex exec")),
        [],
      );
      const legacy = NodePath.join(dir, "legacy");
      NodeFS.mkdirSync(NodePath.join(legacy, ".bridgecode"), { recursive: true });
      NodeFS.mkdirSync(NodePath.join(legacy, "agentic"));
      NodeFS.writeFileSync(NodePath.join(legacy, "agentic/memory.md"), "memory\n");
      NodeFS.writeFileSync(NodePath.join(legacy, "old.txt"), "old\n");
      const hash = NodeCrypto.createHash("sha256").update("old\n").digest("hex");
      NodeFS.writeFileSync(
        NodePath.join(legacy, ".bridgecode/app-installation.json"),
        JSON.stringify({ files: { "old.txt": hash } }),
      );
      const migrated = yield* installer.open({ projectRoot: legacy, autoInstall: true });
      assert.strictEqual(migrated.state, "ready", migrated.notice);
      assert.strictEqual(
        NodeFS.readFileSync(NodePath.join(legacy, "agentic/memory.md"), "utf8"),
        "memory\n",
      );
      assert.isFalse(NodeFS.existsSync(NodePath.join(legacy, "old.txt")));
      const metadata = NodePath.join(root, ".bridgecode/installation.json");
      const previous = JSON.parse(NodeFS.readFileSync(metadata, "utf8")) as Record<string, unknown>;
      NodeFS.writeFileSync(metadata, JSON.stringify({ ...previous, version: "4.6.0-app.1" }));
      const taskDir = NodePath.join(root, "agentic/tasks/x");
      NodeFS.mkdirSync(taskDir, { recursive: true });
      NodeFS.writeFileSync(
        NodePath.join(taskDir, "state.json"),
        JSON.stringify({ state: "DEFINE", route: "FOCUSED", version: "4.6.0" }),
      );
      const before = NodeFS.readFileSync(metadata, "utf8");
      const held = yield* installer.open({ projectRoot: root, autoInstall: true });
      assert.strictEqual(held.state, "update-held", held.notice);
      assert.include(held.notice, "x:");
      assert.strictEqual(NodeFS.readFileSync(metadata, "utf8"), before);
    }),
);

it.effect.skipIf(!NodeFS.existsSync(NodePath.join(pinned, "package.json")))(
  "G5.C4 confirmed update preserves the older open task",
  () =>
    Effect.gen(function* () {
      const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bridge-update-yes-"));
      const root = NodePath.join(dir, "project");
      NodeFS.mkdirSync(root);
      NodeChildProcess.execFileSync("git", ["init", "-q", root]);
      const pkg = buildAppPackageSync({
        packageRoot: pinned,
        outDir: NodePath.join(dir, "package"),
      });
      const installer = yield* makeInstaller({
        package: pkg,
        publicKeyPem: receiptKeys(NodePath.join(dir, "state")).publicKeyPem,
      });
      assert.strictEqual((yield* installer.install({ projectRoot: root })).state, "ready");
      const metadata = NodePath.join(root, ".bridgecode/installation.json");
      const files: Record<string, string> = {};
      const collect = (dir: string) => {
        for (const entry of NodeFS.readdirSync(dir, { withFileTypes: true })) {
          const file = NodePath.join(dir, entry.name);
          if (dir === root && [".git", "agentic"].includes(entry.name)) continue;
          if (entry.isDirectory()) collect(file);
          else
            files[NodePath.relative(root, file).replaceAll("\\", "/")] = NodeCrypto.createHash(
              "sha256",
            )
              .update(NodeFS.readFileSync(file))
              .digest("hex");
        }
      };
      collect(root);
      for (const name of ["CLAUDE.md", "AGENTS.md"]) {
        const file = NodePath.join(root, name);
        if (NodeFS.existsSync(file))
          files[name] = NodeCrypto.createHash("sha256")
            .update(NodeFS.readFileSync(file))
            .digest("hex");
      }
      NodeFS.rmSync(metadata);
      NodeFS.writeFileSync(
        NodePath.join(root, ".bridgecode/app-installation.json"),
        JSON.stringify({
          app: "t3code",
          version: "4.6.0",
          digest: "fixture",
          enabled: true,
          files,
        }),
      );
      const task = NodePath.join(root, "agentic/tasks/x/state.json");
      NodeFS.mkdirSync(NodePath.dirname(task), { recursive: true });
      const record = JSON.stringify({ state: "DEFINE", route: "FOCUSED", version: "4.6.0" });
      NodeFS.writeFileSync(task, record);
      const held = yield* installer.open({ projectRoot: root, autoInstall: true });
      assert.strictEqual(held.state, "update-held");
      const updated = yield* installer.confirmUpdate({
        projectRoot: root,
        fates: [{ slug: "x", fate: "later" }],
      });
      assert.strictEqual(updated.state, "ready", updated.notice);
      assert.strictEqual(
        NodeFS.readFileSync(NodePath.join(root, ".bridgecode/archive/x/task/state.json"), "utf8"),
        record,
      );
      const report = yield* installer.engineReport({ projectRoot: root });
      assert.strictEqual(report.installedVersion, report.bundledVersion);
    }),
);

it.effect.skipIf(!NodeFS.existsSync(NodePath.join(pinned, "package.json")))(
  "G5.C1 older app installation without tasks updates only once",
  () =>
    Effect.gen(function* () {
      const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bridge-update-yes-"));
      const root = NodePath.join(dir, "project");
      NodeFS.mkdirSync(root);
      NodeChildProcess.execFileSync("git", ["init", "-q", root]);
      const pkg = buildAppPackageSync({
        packageRoot: pinned,
        outDir: NodePath.join(dir, "package"),
      });
      const installer = yield* makeInstaller({
        package: pkg,
        publicKeyPem: receiptKeys(NodePath.join(dir, "state")).publicKeyPem,
      });
      assert.strictEqual((yield* installer.install({ projectRoot: root })).state, "ready");
      const metadata = NodePath.join(root, ".bridgecode/installation.json");
      const files: Record<string, string> = {};
      const collect = (dir: string) => {
        for (const entry of NodeFS.readdirSync(dir, { withFileTypes: true })) {
          const file = NodePath.join(dir, entry.name);
          if (dir === root && [".git", "agentic"].includes(entry.name)) continue;
          if (entry.isDirectory()) collect(file);
          else
            files[NodePath.relative(root, file).replaceAll("\\", "/")] = NodeCrypto.createHash(
              "sha256",
            )
              .update(NodeFS.readFileSync(file))
              .digest("hex");
        }
      };
      collect(root);
      for (const name of ["CLAUDE.md", "AGENTS.md"]) {
        const file = NodePath.join(root, name);
        if (NodeFS.existsSync(file))
          files[name] = NodeCrypto.createHash("sha256")
            .update(NodeFS.readFileSync(file))
            .digest("hex");
      }
      NodeFS.rmSync(metadata);
      NodeFS.writeFileSync(
        NodePath.join(root, ".bridgecode/app-installation.json"),
        JSON.stringify({
          app: "t3code",
          version: "4.6.0",
          digest: "fixture",
          enabled: true,
          files,
        }),
      );
      const memory = NodePath.join(root, "agentic/memory.md");
      NodeFS.mkdirSync(NodePath.dirname(memory), { recursive: true });
      NodeFS.writeFileSync(memory, "preserved memory\n");
      const before = NodeFS.readFileSync(memory);
      const updated = yield* installer.open({ projectRoot: root, autoInstall: true });
      assert.strictEqual(updated.state, "ready", updated.notice);
      assert.strictEqual(updated.wrote, 1);
      assert.deepStrictEqual(NodeFS.readFileSync(memory), before);
      const reopened = yield* installer.open({ projectRoot: root, autoInstall: true });
      assert.strictEqual(reopened.state, "ready");
      assert.strictEqual(reopened.wrote, 0);
      const report = yield* installer.engineReport({ projectRoot: root });
      assert.strictEqual(report.installedVersion, report.bundledVersion);
    }),
);
