// oxlint-disable effecttsgo/node-builtin-import -- the fixtures are real files and processes on disk.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { assert, it } from "@effect/vitest";
import { afterAll } from "vite-plus/test";
import { ClaudeSettings } from "@t3tools/contracts/settings";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as Spine from "./BridgecodeSpine.ts";
import * as AppPackage from "./appPackage.ts";
import * as Claude from "../orchestration-v2/Adapters/ClaudeAdapter.ts";
import * as Codex from "../orchestration-v2/Adapters/CodexAdapter.ts";

const decodeClaudeSettings = Schema.decodeSync(ClaudeSettings);
const settings = decodeClaudeSettings({});

it.effect("G3.C5 profile rows reach adapter request parameters", () =>
  Effect.gen(function* () {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "provider-request-"));
    try {
      const pkg = AppPackage.buildAppPackageSync({
        packageRoot: PACKAGE_ROOT,
        outDir: NodePath.join(dir, "package"),
      });
      const installer = yield* Spine.makeInstaller({
        package: pkg,
        publicKeyPem: Spine.receiptKeys(dir).publicKeyPem,
      });
      const efforts = ["low", "medium", "high", "xhigh", "max", "ultra"];
      const codexNames = [
        "gpt-6.1-terra",
        "gpt-6-luna",
        "gpt-6.1-sol",
        "gpt-6-astra",
        "gpt-6.2-sol",
        "gpt-6.2-astra",
      ];
      const claudeNames = ["Opus 5.5", "Fable 5.1", "Sonnet 5.5", "Haiku 5.5"];
      const claudeId = (name: string) =>
        `claude-${name.toLowerCase().replace(" ", "-").replace(".", "-")}`;
      const codexModels = codexNames.map((id) => ({
        id,
        names: [id],
        effort: { optionId: "reasoningEffort", values: efforts, defaultValue: "high" },
      }));
      const claudeModels = claudeNames.map((name) => ({
        id: claudeId(name),
        names: [name, claudeId(name)],
        effort: { optionId: "effort", values: efforts, defaultValue: "high" },
      }));
      const catalog: ReadonlyArray<Spine.CatalogInstance> = [
        { instanceId: "codex-work", driver: "codex", signedIn: true, models: codexModels },
        { instanceId: "codex-home", driver: "codex", signedIn: true, models: codexModels },
        { instanceId: "claude", driver: "claudeAgent", signedIn: true, models: claudeModels },
      ];
      const root = { instanceId: "claude", model: "claude-opus-5-5", effort: "high" };

      const check = Effect.fn("providerRequest.check")(function* (
        row: { model: string; effort: string },
        snapshot: ReturnType<typeof Spine.profileSnapshot>,
        label: string,
      ) {
        const target = yield* Spine.resolveTarget({ row, snapshot, catalog });
        const selected = Spine.targetSelection(target);
        const selection = {
          instanceId: selected.providerInstanceId,
          model: selected.model,
          options: selected.options,
        };
        const expectedModel =
          row.model === "root"
            ? root.model
            : row.model.startsWith("gpt-")
              ? row.model
              : claudeId(row.model);
        const expectedEffort = row.model === "root" ? root.effort : row.effort;
        if (target.driver === "codex") {
          const runtimePolicy = {
            runtimeMode: "full-access" as const,
            interactionMode: "default" as const,
            cwd: dir,
          };
          const start = Codex.codexThreadRuntimeParams({
            backgroundCompaction: false,
            lateBackgroundCompaction: false,
            mcpToolRefresh: false,
            threadId: null,
            mcpSession: undefined,
            modelSelection: selection,
            runtimePolicy,
          });
          const turn = yield* Codex.buildCodexTurnStartParams({
            nativeThreadId: "thread",
            codexInput: [{ type: "text", text: "test" }],
            runtimePolicy,
            modelSelection: selection,
          });
          assert.deepStrictEqual(
            [selected.providerInstanceId, start.model, turn.model, turn.effort],
            ["codex-work", expectedModel, expectedModel, expectedEffort],
            label,
          );
        } else {
          const query = Claude.makeClaudeQueryOptions({
            modelSelection: selection,
            nativeThreadId: "thread",
            resume: false,
            cwd: dir,
            settings,
          });
          assert.deepStrictEqual(
            [selected.providerInstanceId, query.model, query.effort],
            ["claude", expectedModel, expectedEffort],
            label,
          );
        }
      });
      for (const edition of ["fusion", "claude", "codex"] as const)
        for (const cheap of ["", "cheapgpt:cheap", "cheapgpt:cheap-100"])
          for (const council of ["", "cloop:town", "cloop:high"]) {
            const selected = [cheap, council].filter(Boolean);
            const projectRoot = NodePath.join(
              dir,
              `${edition}-${cheap || "off"}-${council || "off"}`.replaceAll(":", "-"),
            );
            NodeFS.mkdirSync(projectRoot);
            const result = yield* installer.install({ projectRoot, edition, extensions: selected });
            assert.strictEqual(result.state, "ready", result.notice);
            const report = yield* installer.engineReport({ projectRoot });
            const snapshot = Spine.profileSnapshot({
              taskDir: NodePath.join(projectRoot, "task"),
              root,
              catalog,
            });
            for (const [role, rows] of Object.entries(report.roles))
              for (const row of rows as Array<{ model: string; effort: string }>)
                yield* check(row, snapshot, `${edition} ${selected} ${role}`);
            yield* check({ model: "root", effort: "root" }, snapshot, "explorer root");
          }
      const snapshot = Spine.profileSnapshot({
        taskDir: NodePath.join(dir, "override"),
        root,
        catalog,
      });
      yield* check({ model: "gpt-6.1-terra", effort: "medium" }, snapshot, "cross-family override");
      yield* check({ model: "Fable 5.1", effort: "high" }, snapshot, "display name");
      const refused = yield* Effect.exit(
        Spine.resolveTarget({
          row: { model: "gpt-6.1-terra", effort: "unsupported" },
          snapshot,
          catalog,
        }),
      );
      assert.isTrue(Exit.isFailure(refused));
      assert.include(
        String(Exit.isFailure(refused) ? refused.cause : ""),
        "does not advertise the effort unsupported",
      );
    } finally {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  }),
);

const PACKAGE_ROOT = process.env.BRIDGECODE_PACKAGE_ROOT ?? "";
const BASE = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bc-dispatch-"));
const STATE_DIR = NodePath.join(BASE, "state");
afterAll(() => NodeFS.rmSync(BASE, { recursive: true, force: true }));
const CRIT =
  "- G1.C1 | CORE | tags: | add.js returns the sum for integers (G1.C1), seen in node add.js | scope: integers | unsupported: reject | evidence: hybrid, the goal run prints the sum\n";
const RUBRIC = `TOKENS_USED: ~60\n## Goals\n### G1 Add works\n${CRIT}## Drop\n## Vetoes\n## Backlog\n`;
const EMPTY_RUBRIC = "TOKENS_USED: ~1\n## Goals\n## Drop\n## Vetoes\n## Backlog\n";
const STEP = `STEP BACK · KNOWN_SOLUTION · LOOP · CORE 0/1 · NON-CORE 0/0
- Problem (the whole): add.js must sum two integers
- Cause/class: missing implementation
- Default practices:
  - Remove first: nothing to remove
  - The whole, not the detail: one file
  - The goal, not the measure: node add.js 2 3 prints 5
  - The decision's kind: hybrid, the printed sum
  - The source, not memory: the rubric quoted
  - Great capabilities: built in one sitting
- Real property: the printed sum; excludes string concatenation
- Core specialists:
  - best-agent: the user wants a working adder
  - bertram-gilfoyle: one file, nothing more
  - tony-stark: the goal run shows it
  - signal (cheapest first): the cheap check first
- Full specialists:
  - none used
  - Not used: taste, design, writing, copywriting, imagegen, monoprompting, distillation, memory: no such work
- Local: none
- Objection: floats, out of scope
- Next: the call
`;
const ADD = "const [a,b]=process.argv.slice(2).map(Number);console.log(a+b)\n";
const GIT_ID = ["-c", "user.name=t", "-c", "user.email=t@localhost", "-c", "core.autocrlf=false"];

interface Run {
  readonly code: number | null;
  readonly out: string;
}
const sh = (cwd: string, file: string, args: ReadonlyArray<string>, input?: string): Run => {
  const r = NodeChildProcess.spawnSync(file, [...args], {
    cwd,
    encoding: "utf8",
    windowsHide: true,
    ...(input === undefined ? {} : { input }),
  });
  return { code: r.status, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
};

const readJsonFile = (file: string): unknown => JSON.parse(NodeFS.readFileSync(file, "utf8"));
const makeProject = (name: string) => {
  const root = NodeFS.mkdtempSync(NodePath.join(BASE, `${name} `));
  const write = (p: string, text: string) => {
    NodeFS.mkdirSync(NodePath.dirname(NodePath.join(root, p)), { recursive: true });
    NodeFS.writeFileSync(NodePath.join(root, p), text);
  };
  const git = (...args: ReadonlyArray<string>) => sh(root, "git", [...GIT_ID, ...args]);
  const engine = (args: ReadonlyArray<string>, input?: string) =>
    sh(
      root,
      process.execPath,
      [NodePath.join(root, ".bridgecode", "engine", "engine.mjs"), ...args],
      input,
    );
  const ok = (...args: ReadonlyArray<string>) => {
    const r = engine(args);
    assert.strictEqual(r.code, 0, `${args.join(" ")}:\n${r.out}`);
    return r.out;
  };
  const refused = (re: RegExp, ...args: ReadonlyArray<string>) => {
    const r = engine(args);
    assert.strictEqual(r.code, 2, `${args.join(" ")} should be refused:\n${r.out}`);
    assert.match(r.out, re);
    return r.out;
  };
  const commit = (message: string) => {
    git("add", "-A", "--", ".", ":!temporary", ":!agentic/tasks");
    git("commit", "-q", "--allow-empty", "-m", message);
  };
  const state = () => readJsonFile(NodePath.join(root, "agentic", "tasks", "demo", "state.json"));
  // a new project: no product code before the task (the engine adopts existing code first)
  git("init", "-q", "-b", "main");
  NodeFS.appendFileSync(NodePath.join(root, ".git", "info", "exclude"), "node_modules/\n");
  commit("base");
  return { root, write, git, engine, ok, refused, commit, state };
};
type Project = ReturnType<typeof makeProject>;

let shared:
  | { readonly payload: AppPackage.AppPackage; readonly installer: Spine.Installer }
  | undefined;
const sharedInstaller = Effect.gen(function* () {
  if (shared !== undefined) return shared;
  const payload = AppPackage.buildAppPackageSync({
    packageRoot: PACKAGE_ROOT,
    outDir: NodePath.join(BASE, "payload"),
  });
  const installer = yield* Spine.makeInstaller({
    package: payload,
    publicKeyPem: Spine.receiptKeys(STATE_DIR).publicKeyPem,
  });
  shared = { payload, installer };
  return shared;
});

const installed = Effect.fn("test.installed")(function* (name: string) {
  const { installer } = yield* sharedInstaller;
  const p = makeProject(name);
  const opened = yield* installer.install({
    projectRoot: p.root,
    edition: "fusion",
    extensions: ["cloop:town"],
  });
  assert.strictEqual(opened.state, "ready", opened.notice);
  p.write("agentic/rubric.md", EMPTY_RUBRIC);
  p.commit("install");
  return p;
});

/** The step back, written whole through the engine under the header it prints for this task, and the one-block. */
const step = (p: Project, block: string) => {
  const header =
    p
      .ok("card", "stepback")
      .split("\n")
      .find((line) => line.startsWith("STEP BACK ·")) ?? "";
  const body = STEP.replace(/^- Next:.*/mu, `- Next: ${block}`);
  p.write("temporary/stepback.md", [header, ...body.split("\n").slice(1)].join("\n"));
  p.ok("stepback", "--file", "temporary/stepback.md");
  p.ok("block", block);
};

/** DEFINE up to the open question the user must answer. */
const walkToQuestion = (p: Project) => {
  p.ok("init", "KNOWN_SOLUTION", "demo", "add numbers");
  p.write("agentic/rubric.md", RUBRIC);
  p.write("add.js", ADD);
  p.commit("product and rubric");
  step(p, "the rubric: G1.C1 CORE, the sum of two integers");
  p.ok("draft", "sum two integers");
  p.ok(
    "recipe",
    "G1",
    "--cmd",
    "node add.js 2 3",
    "--artifacts",
    "stdout",
    "--files",
    "add.js",
    "--field",
    "G1.C1=the printed sum",
    "the sum printed",
  );
  p.ok("question", "go?");
};

it.effect("G3.C5 dispatch sends the engine-chosen row and overrides to each provider", () =>
  Effect.gen(function* () {
    const p = yield* installed("provider dispatch");
    walkToQuestion(p);
    const threadId = "provider-dispatch-root";
    assert.isNotNull(
      Spine.bridgecodeRootFor({ threadId, cwd: p.root, delegated: false, worktreePath: null }),
    );
    assert.isNotNull(yield* Spine.signUserReply({ stateDir: STATE_DIR, threadId, text: "yes" }));
    p.ok("answer", "--q", "1", "yes", "--quote", "yes");
    p.ok("advance", "LOOP");
    step(p, "shot 1: the builder's call for G1.C1, written whole");
    p.ok("shot");
    const efforts = ["medium", "high", "max"];
    const catalog: ReadonlyArray<Spine.CatalogInstance> = [
      {
        instanceId: "codex-work",
        driver: "codex",
        signedIn: true,
        models: [
          {
            id: "gpt-6.1-terra",
            names: ["gpt-6.1-terra"],
            effort: { optionId: "reasoningEffort", values: efforts },
          },
        ],
      },
      {
        instanceId: "codex-home",
        driver: "codex",
        signedIn: true,
        models: [
          {
            id: "gpt-6.1-terra",
            names: ["gpt-6.1-terra"],
            effort: { optionId: "reasoningEffort", values: efforts },
          },
        ],
      },
      {
        instanceId: "claude",
        driver: "claudeAgent",
        signedIn: true,
        models: [
          {
            id: "claude-opus-5-5",
            names: ["Opus 5.5", "claude-opus-5-5"],
            effort: { optionId: "effort", values: efforts },
          },
          {
            id: "claude-fable-5-1",
            names: ["Fable 5.1", "claude-fable-5-1"],
            effort: { optionId: "effort", values: efforts },
          },
        ],
      },
    ];
    const captures: Array<{
      row: { model: string; effort: string };
      instance: string;
      model: string | null | undefined;
      effort: string | null | undefined;
      startModel?: string | null | undefined;
    }> = [];
    const ports: Spine.DispatchPorts = {
      catalog: Effect.succeed(catalog),
      launch: (input) =>
        Effect.gen(function* () {
          const state = p.state() as {
            calls: Record<string, { requested: { model: string; effort: string } }>;
          };
          const row = state.calls[input.call]!.requested;
          const selected = Spine.targetSelection(input.target);
          const modelSelection = {
            instanceId: selected.providerInstanceId,
            model: selected.model,
            options: selected.options,
          };
          if (input.target.driver === "codex") {
            const runtimePolicy = {
              runtimeMode: "full-access" as const,
              interactionMode: "default" as const,
              cwd: input.worktree,
            };
            const start = Codex.codexThreadRuntimeParams({
              backgroundCompaction: false,
              lateBackgroundCompaction: false,
              mcpToolRefresh: false,
              threadId: null,
              mcpSession: undefined,
              modelSelection,
              runtimePolicy,
            });
            const turn = yield* Codex.buildCodexTurnStartParams({
              nativeThreadId: "thread",
              codexInput: [{ type: "text", text: "test" }],
              runtimePolicy,
              modelSelection,
            }).pipe(Effect.orDie);
            captures.push({
              row,
              instance: selected.providerInstanceId,
              model: turn.model,
              effort: turn.effort,
              startModel: start.model,
            });
          } else {
            const query = Claude.makeClaudeQueryOptions({
              modelSelection,
              nativeThreadId: "thread",
              resume: false,
              cwd: input.worktree,
              settings,
            });
            captures.push({
              row,
              instance: selected.providerInstanceId,
              model: query.model,
              effort: query.effort,
            });
          }
          return { childThreadId: `child-${captures.length}` };
        }),
    };
    const dispatch = Spine.makeDispatcher(ports);
    const root = {
      threadId,
      projectRoot: p.root,
      selection: { instanceId: "claude", model: "claude-opus-5-5", effort: "high" },
    };
    const request = (role: string, requestKey: string) => ({
      role,
      requestKey,
      criteria: [],
      assignment: "test",
    });
    yield* dispatch(root, request("reviewer", "first-row"));
    yield* dispatch(root, request("reviewer", "second-row"));
    assert.deepStrictEqual(captures[0], {
      row: { ...captures[0]!.row, model: "Opus 5.5", effort: "medium" },
      instance: "claude",
      model: "claude-opus-5-5",
      effort: "medium",
    });
    assert.deepStrictEqual(captures[1], {
      row: { ...captures[1]!.row, model: "gpt-6.1-terra", effort: "max" },
      instance: "codex-work",
      model: "gpt-6.1-terra",
      effort: "max",
      startModel: "gpt-6.1-terra",
    });
    p.write(
      ".bridgecode/roles.override.json",
      JSON.stringify({ "builder-dynamic": { model: "Fable 5.1", effort: "high" } }),
    );
    yield* dispatch(root, request("builder-dynamic", "claude-override"));
    assert.deepStrictEqual(captures[2], {
      row: { ...captures[2]!.row, model: "Fable 5.1", effort: "high" },
      instance: "claude",
      model: "claude-fable-5-1",
      effort: "high",
    });
    p.write(
      ".bridgecode/roles.override.json",
      JSON.stringify({ "builder-dynamic": { model: "gpt-6.1-terra", effort: "medium" } }),
    );
    yield* dispatch(root, request("builder-dynamic", "cross-family-override"));
    assert.deepStrictEqual(captures[3], {
      row: { ...captures[3]!.row, model: "gpt-6.1-terra", effort: "medium" },
      instance: "codex-work",
      model: "gpt-6.1-terra",
      effort: "medium",
      startModel: "gpt-6.1-terra",
    });
    p.write(
      ".bridgecode/roles.override.json",
      JSON.stringify({ "builder-mechanical": { model: "gpt-6.1-terra", effort: "ultra" } }),
    );
    const refused = yield* Effect.exit(
      dispatch(root, request("builder-mechanical", "unsupported-effort")),
    );
    assert.isTrue(Exit.isFailure(refused));
    assert.include(
      String(Exit.isFailure(refused) ? refused.cause : ""),
      "does not advertise the effort ultra",
    );
    assert.include(String(Exit.isFailure(refused) ? refused.cause : ""), "medium, high, max");
    assert.strictEqual(captures.length, 4, "unsupported effort starts no child");
  }),
);
