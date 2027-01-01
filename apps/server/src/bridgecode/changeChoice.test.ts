// oxlint-disable effecttsgo/node-builtin-import -- the fixtures are real files and processes on disk.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeChildProcess from "node:child_process";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { buildAppPackageSync } from "./appPackage.ts";
import { makeInstaller, receiptKeys } from "./BridgecodeSpine.ts";
import { HARNESS_NOTE } from "./customHarness.ts";

const pinned = process.env.BRIDGECODE_PACKAGE_ROOT!;

it.effect("changes choices and holds edition changes for open tasks", () =>
  Effect.gen(function* () {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bc-choice-"));
    const root = NodePath.join(dir, "project");
    const state = NodePath.join(dir, "state");
    NodeFS.mkdirSync(root);
    const pkg = buildAppPackageSync({
      packageRoot: pinned,
      outDir: NodePath.join(state, "package"),
    });
    const installer = yield* makeInstaller({
      package: pkg,
      publicKeyPem: receiptKeys(state).publicKeyPem,
    });
    const initial = yield* installer.install({ projectRoot: root });
    assert.strictEqual(initial.state, "ready", initial.notice);
    const changed = yield* installer.changeChoice({
      projectRoot: root,
      edition: "exp",
      extensions: ["cheapgpt:cheap-100"],
    });
    assert.strictEqual(changed.state, "ready", changed.notice);
    const metadata = () =>
      JSON.parse(
        NodeFS.readFileSync(NodePath.join(root, ".bridgecode/installation.json"), "utf8"),
      ) as {
        edition: string;
        extensions: Array<{ id: string }>;
      };
    assert.deepStrictEqual(
      metadata().extensions.map((x) => x.id),
      ["cheapgpt-cheap-100"],
    );
    const same = yield* installer.changeChoice({
      projectRoot: root,
      edition: "exp",
      extensions: ["cheapgpt:cheap-100"],
    });
    assert.strictEqual(same.state, "ready", same.notice);
    assert.strictEqual(same.wrote, 0);
    NodeFS.mkdirSync(NodePath.join(root, "agentic/tasks/example"), { recursive: true });
    NodeFS.writeFileSync(
      NodePath.join(root, "agentic/tasks/example/state.json"),
      JSON.stringify({ state: "DEFINE", route: "FOCUSED", version: "4.6.1" }),
    );
    NodeFS.writeFileSync(NodePath.join(root, "agentic/memory.md"), "keep this\n");
    NodeFS.writeFileSync(
      NodePath.join(root, ".bridgecode/roles.override.json"),
      JSON.stringify({ reviewer: { model: "example", effort: "high" } }),
    );
    const report = yield* installer.engineReport({ projectRoot: root });
    const doctor = JSON.parse(
      NodeChildProcess.execFileSync(
        process.execPath,
        [pkg.cli, "doctor", "--project", root, "--json"],
        {
          encoding: "utf8",
        },
      ),
    );
    assert.deepStrictEqual(report.doctor, doctor);
    assert.strictEqual(report.edition, metadata().edition);
    assert.deepStrictEqual(
      report.extensions,
      metadata().extensions.map((x) => x.id),
    );
    // with no active task the engine refuses on stderr, and the report shows no task
    const tasks = NodeChildProcess.spawnSync(
      process.execPath,
      [NodePath.join(root, ".bridgecode/engine/engine.mjs"), "status", "--line"],
      { cwd: root, encoding: "utf8" },
    ).stdout;
    assert.strictEqual(report.tasks, tasks);
    const sourceRoles = JSON.parse(
      NodeFS.readFileSync(NodePath.join(root, ".bridgecode/engine/roles.json"), "utf8"),
    ) as { roles: Record<string, Array<Record<string, unknown>>> };
    const expectedReviewer = (
      sourceRoles.roles.reviewer?.length
        ? sourceRoles.roles.reviewer
        : [
            {
              model: "root",
              effort: "root",
              spawn: "Agent tool",
              context: "fresh",
              claim: "core default",
              source: "core",
            },
          ]
    ).map((row) => ({
      ...row,
      model: "example",
      effort: "high",
      source: String(row.source || "core") + "+override",
    }));
    assert.deepStrictEqual(report.roles.reviewer, expectedReviewer);
    const before = NodeFS.readFileSync(NodePath.join(root, ".bridgecode/installation.json"));
    const held = yield* installer.changeChoice({
      projectRoot: root,
      edition: "claude",
      extensions: [],
    });
    assert.strictEqual(held.state, "update-held", held.notice);
    assert.include(held.notice, "example");
    assert.deepStrictEqual(
      NodeFS.readFileSync(NodePath.join(root, ".bridgecode/installation.json")),
      before,
    );
    const switched = yield* installer.changeChoice({
      projectRoot: root,
      edition: "claude",
      extensions: [],
      fates: [{ slug: "example", fate: "later" }],
    });
    assert.strictEqual(switched.state, "ready", switched.notice);
    assert.strictEqual(metadata().edition, "claude");
    assert.deepStrictEqual(metadata().extensions, []);
    assert.strictEqual(
      NodeFS.readFileSync(NodePath.join(root, "agentic/memory.md"), "utf8"),
      "keep this\n",
    );

    // The user's own models by role, and back to the setup's.
    const overrides = NodePath.join(root, ".bridgecode/roles.override.json");
    const setup = { projectRoot: root, edition: "claude", extensions: [] } as const;
    const own = { reviewer: { model: "claude-opus-5-6", effort: "high" } };
    const chosen = yield* installer.changeChoice({ ...setup, roles: own });
    assert.strictEqual(chosen.state, "ready", chosen.notice);
    assert.deepStrictEqual(JSON.parse(NodeFS.readFileSync(overrides, "utf8")), own);
    const recommended = yield* installer.changeChoice({ ...setup, roles: {} });
    assert.strictEqual(recommended.state, "ready", recommended.notice);
    assert.isFalse(NodeFS.existsSync(overrides));

    // Removing takes only what was installed, and it can be installed again.
    NodeFS.writeFileSync(NodePath.join(root, "mine.txt"), "mine\n");
    const removed = yield* installer.uninstall({ projectRoot: root });
    assert.strictEqual(removed.state, "ready", removed.notice);
    // Its tasks set aside earlier are the user's: they stay.
    assert.deepStrictEqual(NodeFS.readdirSync(NodePath.join(root, ".bridgecode")), ["archive"]);
    assert.isFalse(NodeFS.existsSync(NodePath.join(root, "bridgecode")));
    assert.strictEqual(NodeFS.readFileSync(NodePath.join(root, "mine.txt"), "utf8"), "mine\n");
    assert.strictEqual(
      NodeFS.readFileSync(NodePath.join(root, "agentic/memory.md"), "utf8"),
      "keep this\n",
    );
    const again = yield* installer.install({ projectRoot: root });
    assert.strictEqual(again.state, "ready", again.notice);
  }),
);

it.effect("adapts Custom without replacing the installed edition", () =>
  Effect.gen(function* () {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bc-custom-"));
    const root = NodePath.join(dir, "project");
    const state = NodePath.join(dir, "state");
    NodeFS.mkdirSync(root);
    const pkg = buildAppPackageSync({
      packageRoot: pinned,
      outDir: NodePath.join(state, "package"),
    });
    const installer = yield* makeInstaller({
      package: pkg,
      publicKeyPem: receiptKeys(state).publicKeyPem,
    });
    const custom = { projectRoot: root, edition: "custom" } as const;
    const fusion = { projectRoot: root, edition: "fusion" } as const;
    const note = NodePath.join(root, HARNESS_NOTE);
    const record = NodePath.join(root, ".bridgecode/installation.json");
    const initial = yield* installer.install(custom);
    assert.strictEqual(initial.state, "ready", initial.notice);
    assert.isTrue(NodeFS.existsSync(NodePath.join(root, "AGENTS.md")));
    assert.strictEqual((yield* installer.engineReport(custom)).harness, "unfinished");
    // Installing again, as a first-setup window does, keeps the user's Custom.
    yield* installer.install(fusion);
    assert.lengthOf(initial.continuations ?? [], 1);
    assert.strictEqual(initial.continuations?.[0]?.archivePath, HARNESS_NOTE);
    assert.include(initial.continuations?.[0]?.firstMessage ?? "", "AGENTS.md");
    assert.strictEqual((yield* installer.engineReport(custom)).edition, "custom");

    // Custom over Cheap and the user's models by role takes none of them away.
    const cheap = {
      ...fusion,
      extensions: ["cheapgpt:cheap"],
      roles: { reviewer: { model: "claude-opus-5-6", effort: "high" } },
    };
    const switched = yield* installer.changeChoice(cheap);
    assert.strictEqual(switched.state, "ready", switched.notice);
    const before = NodeFS.readFileSync(record, "utf8");
    const adapted = yield* installer.changeChoice(custom);
    assert.strictEqual(adapted.state, "ready", adapted.notice);
    assert.isTrue(NodeFS.existsSync(NodePath.join(root, "CLAUDE.md")));
    assert.include(adapted.continuations?.[0]?.firstMessage ?? "", "CLAUDE.md");
    const withoutExtensions = NodeFS.readFileSync(record, "utf8");
    const installed = JSON.parse(withoutExtensions);
    assert.strictEqual(installed.edition, JSON.parse(before).edition);
    assert.strictEqual(installed.version, JSON.parse(before).version);
    assert.lengthOf(installed.extensions ?? [], 1);
    assert.deepStrictEqual(
      JSON.parse(
        NodeFS.readFileSync(NodePath.join(root, ".bridgecode/roles.override.json"), "utf8"),
      ),
      cheap.roles,
    );

    const newer = JSON.stringify({ ...installed, version: "9.9.9" });
    NodeFS.writeFileSync(record, newer);
    NodeFS.writeFileSync(note, "Status: working\n\nMy harness notes.");
    assert.strictEqual((yield* installer.engineReport(custom)).harness, "finished");
    const reapplied = yield* installer.changeChoice(custom);
    assert.strictEqual(reapplied.state, "ready", reapplied.notice);
    assert.strictEqual(NodeFS.readFileSync(record, "utf8"), newer);
    assert.strictEqual(
      NodeFS.readFileSync(note, "utf8"),
      "Status: not finished yet\n\nMy harness notes.",
    );

    const restored = yield* installer.changeChoice(cheap);
    assert.strictEqual(restored.state, "ready", restored.notice);
    // The list of what was connected outlives Custom.
    assert.include(NodeFS.readFileSync(note, "utf8"), "My harness notes.");
    assert.strictEqual(NodeFS.readFileSync(record, "utf8"), newer);
    assert.strictEqual((yield* installer.engineReport(fusion)).edition, "fusion");
  }),
);
