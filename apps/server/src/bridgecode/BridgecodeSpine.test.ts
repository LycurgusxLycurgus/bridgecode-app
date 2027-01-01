// oxlint-disable effecttsgo/node-builtin-import -- the fixtures are real Git repositories, engine processes and files on disk.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { assert, describe, it } from "@effect/vitest";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { ClaudeSettings } from "@t3tools/contracts/settings";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import { CommandId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { afterAll } from "vite-plus/test";

import * as ClaudeAdapterV2 from "../orchestration-v2/Adapters/ClaudeAdapter.ts";
import * as CodexAdapterV2 from "../orchestration-v2/Adapters/CodexAdapter.ts";
import { AttachmentToolkit } from "../mcp/toolkits/attachment/tools.ts";
import { DeviceToolkit } from "../mcp/toolkits/device/tools.ts";
import { EnvironmentToolkit } from "../mcp/toolkits/environment/tools.ts";
import { FeedbackToolkit } from "../mcp/toolkits/feedback/tools.ts";
import { HtmlToolkit } from "../mcp/toolkits/html/tools.ts";
import { IssuesToolkit } from "../mcp/toolkits/issues/tools.ts";
import { MessageToolkit } from "../mcp/toolkits/message/tools.ts";
import { OrchestratorToolkit } from "../mcp/toolkits/orchestrator/tools.ts";
import { PreviewToolkit } from "../mcp/toolkits/preview/tools.ts";
import { PreviewControlsToolkit } from "../mcp/toolkits/previewControls/tools.ts";
import { ProjectToolkit } from "../mcp/toolkits/project/tools.ts";
import { PullRequestsToolkit } from "../mcp/toolkits/pullRequests/tools.ts";
import { ThemeToolkit } from "../mcp/toolkits/theme/tools.ts";
import { ThreadToolkit } from "../mcp/toolkits/thread/tools.ts";
import { ToolSearchToolkit } from "../mcp/toolkits/toolSearch/tools.ts";
import { WorkflowToolkit } from "../mcp/toolkits/workflow/tools.ts";
import { WorktreeToolkit } from "../mcp/toolkits/worktree/tools.ts";
import * as Spine from "./BridgecodeSpine.ts";
import * as Ingestor from "../orchestration-v2/ProviderEventIngestor.ts";
import * as AppPackage from "./appPackage.ts";
import * as Lifecycle from "../serverLifecycleEvents.ts";

// The pinned Bridgecode 4.6.0 package the app bundles; the desktop build ships it as resources/bridgecode.
const issueSink = process.env.BRIDGECODE_ISSUE_SINK;
const PACKAGE_ROOT = process.env.BRIDGECODE_PACKAGE_ROOT ?? "";
const HAS_PACKAGE = NodeFS.existsSync(NodePath.join(PACKAGE_ROOT, "engine", "engine.mjs"));

// Every fixture path carries a space and non-ASCII letters, under the system temp directory.
const BASE = NodeFS.realpathSync.native(
  NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "Bridge Código ")),
);
const STATE_DIR = NodePath.join(BASE, "server state");
afterAll(() => NodeFS.rmSync(BASE, { recursive: true, force: true }));

const CRIT =
  "- G1.C1 | CORE | tags: | add.js returns the sum for integers (G1.C1), seen in node add.js | scope: integers | unsupported: reject | evidence: hybrid, the goal run prints the sum\n";
const RUBRIC = `TOKENS_USED: ~60\n## Goals\n### G1 Add works\n${CRIT}## Drop\n## Vetoes\n## Backlog\n`;
const EMPTY_RUBRIC = "TOKENS_USED: ~1\n## Goals\n## Drop\n## Vetoes\n## Backlog\n";
/** The engine's step back, kept under temporary/ (a method path) so it never dirties the tree. */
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
/** A step back's body under the header line `card stepback` prints for the active task. */
const underHeader = (card: string, step: string) =>
  [
    card.split("\n").find((line) => line.startsWith("STEP BACK ·")) ?? "",
    ...step.split("\n").slice(1),
  ].join("\n");
const MET = JSON.stringify({
  verdicts: [
    {
      id: "G1.C1",
      verdict: "MET",
      evidence: "node add.js 2 3 printed 5",
      counterfeit: "string concat 23 excluded",
      boundary: "0 0 printed 0",
      case: "",
    },
  ],
  fixes: [],
  rubric: [],
  ambiguities: [],
  optional: [],
});
/** A reviewer's reply: its step back, then the verdict JSON. */
const REVIEW_REPLY = `${STEP}\n\`\`\`json\n${MET}\n\`\`\`\n`;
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

const readJsonOf = (text: string): unknown => JSON.parse(text);
/** Maps a free drive letter to `target` with Windows' `subst`, or says why none could be. */
const substDrive = (target: string): { readonly drive: string } | { readonly reason: string } => {
  const listed = sh(BASE, "cmd", ["/d", "/c", "subst"]).out;
  for (const letter of "ZYXWVUTSRQPONMLKJIHG") {
    if (NodeFS.existsSync(`${letter}:\\`) || listed.includes(`${letter}:\\:`)) continue;
    const mapped = sh(BASE, "subst", [`${letter}:`, target]);
    if (mapped.code === 0 && NodeFS.existsSync(`${letter}:\\`)) return { drive: `${letter}:` };
    return {
      reason: `subst ${letter}: ${target} failed (exit ${mapped.code}): ${mapped.out.trim()}`,
    };
  }
  return { reason: "every drive letter from G to Z is in use" };
};
const readJsonFile = (file: string): unknown => readJsonOf(NodeFS.readFileSync(file, "utf8"));
const toJson = (value: unknown): string => JSON.stringify(value);
const field = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>)[key] : undefined;

/** Every file under `dir` with its size and modification time: a write anywhere changes it. */
const listTree = (dir: string, out = new Map<string, string>()): Map<string, string> => {
  for (const entry of NodeFS.readdirSync(dir, { withFileTypes: true })) {
    const p = NodePath.join(dir, entry.name);
    if (entry.isDirectory()) listTree(p, out);
    else if (entry.isFile()) {
      const stat = NodeFS.statSync(p);
      out.set(p, `${stat.size}:${stat.mtimeMs}`);
    }
  }
  return out;
};
const changedPaths = (before: Map<string, string>, after: Map<string, string>) =>
  [...new Set([...before.keys(), ...after.keys()])].filter((p) => before.get(p) !== after.get(p));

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
  /** The step back (from a method path), under the header the engine prints for this task, and the one-block, as every engine action needs. */
  let steps = 0;
  const step = (block: string) => {
    steps += 1;
    write(
      "temporary/stepback.md",
      underHeader(
        ok("card", "stepback"),
        STEP.replace("- Next: the call", `- Next: the call (${steps})`),
      ),
    );
    ok("stepback", "--file", "temporary/stepback.md");
    ok("block", block);
  };
  // a new project: no product code before the task (the engine adopts existing code first)
  git("init", "-q", "-b", "main");
  NodeFS.appendFileSync(NodePath.join(root, ".git", "info", "exclude"), "node_modules/\n");
  commit("base");
  return { root, write, git, engine, ok, refused, commit, state, step };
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
  const opened = yield* installer.install({ projectRoot: p.root, extensions: ["cheapgpt:cheap"] });
  assert.strictEqual(opened.state, "ready", opened.notice);
  p.write("agentic/rubric.md", EMPTY_RUBRIC);
  p.commit("install");
  return p;
});

/** DEFINE up to the open question the user must answer (question 1). */
const walkToQuestion = (p: Project) => {
  p.ok("init", "KNOWN_SOLUTION", "demo", "add numbers");
  p.write("agentic/rubric.md", RUBRIC);
  p.write("add.js", ADD);
  p.commit("product and rubric");
  p.step("the rubric: G1.C1 CORE, the sum of two integers");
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

/** The user's signed yes to question 1, then LOOP with shot 1 open. */
const toLoop = Effect.fn("test.toLoop")(function* (p: Project, threadId: string) {
  Spine.bridgecodeRootFor({ threadId, cwd: p.root, delegated: false, worktreePath: null });
  assert.isNotNull(yield* Spine.signUserReply({ stateDir: STATE_DIR, threadId, text: "yes" }));
  p.ok("answer", "--q", "1", "yes", "--quote", "yes");
  p.ok("advance", "LOOP");
  p.step("shot 1: the builder's call for G1.C1, written whole");
  p.ok("shot");
});

const DEFAULT_CLAUDE_SETTINGS = Schema.decodeSync(ClaudeSettings)({});
const ROOT_SELECTION: Spine.RootSelection = {
  instanceId: "claudeAgent",
  model: "claude-opus-5-5",
  effort: "xhigh",
};
const EFFORTS = ["low", "medium", "high", "xhigh", "max"];
const codexInstance = (instanceId: string, signedIn = true): Spine.CatalogInstance => ({
  instanceId,
  driver: "codex",
  signedIn,
  models: [
    {
      id: "gpt-6.1-terra",
      names: ["gpt-6.1-terra", "GPT-6.1 Terra"],
      effort: { optionId: "reasoningEffort", values: EFFORTS },
    },
    {
      id: "gpt-6-luna",
      names: ["gpt-6-luna", "GPT-6 Luna"],
      effort: { optionId: "reasoningEffort", values: EFFORTS },
    },
    ...["gpt-6.1-sol", "gpt-6-astra"].map((id) => ({
      id,
      names: [id],
      effort: { optionId: "reasoningEffort", values: EFFORTS },
    })),
  ],
});
const claudeInstance = (instanceId = "claudeAgent"): Spine.CatalogInstance => ({
  instanceId,
  driver: "claudeAgent",
  signedIn: true,
  models: [
    ...["Sonnet", "Haiku"].map((name) => ({
      id: "claude-" + name.toLowerCase() + "-5-5",
      names: [name + " 5.5", "Claude " + name + " 5.5"],
      effort: { optionId: "effort", values: EFFORTS },
    })),
    {
      id: "claude-opus-5-5",
      names: ["claude-opus-5-5", "Claude Opus 5.5", "Opus 5.5"],
      effort: { optionId: "effort", values: EFFORTS },
    },
    {
      id: "claude-fable-5-1",
      names: ["claude-fable-5-1", "Claude Fable 5.1"],
      effort: { optionId: "effort", values: EFFORTS },
    },
  ],
});
const CATALOG = [codexInstance("codex"), claudeInstance()];

/**
 * T3 behind the dispatcher: a launch is idempotent by launch key, as T3's command receipts are
 * (the key alone makes the command id; see the bridgecodeLaunch test in OrchestratorMcpService).
 */
const fakeT3 = (catalog: ReadonlyArray<Spine.CatalogInstance> = CATALOG) => {
  const children = new Map<string, string>();
  const launches: Array<{ readonly request: Spine.LaunchRequest }> = [];
  const control = {
    crashAt: null as Spine.DispatchStep | "provider-launch" | null,
    unreconciled: null as string | null,
  };
  const crash = (at: string) =>
    Effect.fail(new Spine.BridgecodeRefusal({ reason: `crash at ${at}` }));
  const ports: Spine.DispatchPorts = {
    catalog: Effect.succeed(catalog),
    launch: (request) =>
      Effect.suspend((): ReturnType<Spine.DispatchPorts["launch"]> => {
        launches.push({ request });
        if (control.unreconciled !== null)
          return Effect.succeed({ unreconciled: control.unreconciled });
        const child = children.get(request.launchKey) ?? `child ${request.launchKey}`;
        children.set(request.launchKey, child);
        if (control.crashAt === "provider-launch") {
          control.crashAt = null;
          return crash("provider-launch");
        }
        return Effect.succeed({ childThreadId: child });
      }),
    step: (name) => {
      if (control.crashAt !== name) return Effect.void;
      control.crashAt = null;
      return crash(name);
    },
  };
  return { ports, children, launches, control, dispatch: Spine.makeDispatcher(ports) };
};

/** A dispatch request; `{ worktree: true }` asks the engine for an independent call. */
const request = (role: string, requestKey: string, extra: Record<string, unknown> = {}) => ({
  role,
  criteria: ["G1.C1"],
  assignment: "Make add.js sum two integers; commit in your worktree.",
  requestKey,
  ...extra,
});

const callsWithKey = (p: Project, key: string) =>
  Object.values(
    (field(p.state(), "calls") ?? {}) as Record<string, { readonly key?: string }>,
  ).filter((c) => c.key === key).length;

// The dispatch world: one installed project in LOOP with shot 1 open, its root registered.
let world: { readonly p: Project; readonly root: Spine.RootContext } | undefined;
const loopWorld = Effect.gen(function* () {
  if (world !== undefined) return world;
  const p = yield* installed("dispatch Ünï");
  walkToQuestion(p);
  const threadId = "root-dispatch";
  yield* toLoop(p, threadId);
  world = { p, root: { threadId, projectRoot: p.root, selection: ROOT_SELECTION } };
  return world;
});

/** A dispatched child as T3 runs it: its thread, its working directory and T3's worktree path. */
interface Child {
  readonly threadId: string;
  readonly cwd: string;
  readonly worktreePath: string | null;
}
const CHECKOUTS = [
  { name: "in place", independent: false },
  { name: "independent", independent: true },
] as const;

const launchedCall = Effect.fn("test.launchedCall")(function* (
  role: string,
  key: string,
  independent = false,
) {
  const { p, root } = yield* loopWorld;
  const t3 = fakeT3();
  const result = yield* t3.dispatch(
    root,
    request(role, key, independent ? { worktree: true } : {}),
  );
  assert.strictEqual(result.status, "launched", result.reason ?? "");
  const launch = t3.launches.at(-1);
  assert.isDefined(launch);
  const worktree = launch?.request.worktree ?? "";
  assert.strictEqual(launch?.request.independent, independent);
  if (!independent) assert.strictEqual(worktree, p.root, "an ordinary call runs in the project");
  const runDir = NodePath.join(p.root, "temporary", "demo", "runs", result.call);
  const child: Child = {
    threadId: result.childThreadId!,
    cwd: worktree,
    worktreePath: independent ? worktree : null,
  };
  return { p, root, t3, result, worktree, runDir, call: result.call, child };
});

const refusalOf = <A>(exit: Exit.Exit<A, Spine.BridgecodeRefusal>) =>
  Exit.isFailure(exit) ? String(exit.cause) : "not refused";

const decodeProviderEvent = Schema.decodeUnknownSync(
  Schema.toCodecJson(ProviderAdapter.ProviderAdapterEvent),
);
const T0 = "2026-01-01T00:00:00.000Z";
const atSecond = (s: number) =>
  `2026-01-01T00:${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}.000Z`;
/** Provider events as T3's adapters emit them, decoded through T3's own event schema. */
const providerEvent = {
  thread: (driver: string, providerThreadId: string, nativeId: string) =>
    decodeProviderEvent({
      type: "provider_thread.updated",
      driver,
      providerThread: {
        id: providerThreadId,
        driver,
        providerInstanceId: driver,
        providerSessionId: null,
        appThreadId: null,
        ownerNodeId: null,
        nativeThreadRef: { driver, nativeId, strength: "strong" },
        nativeConversationHeadRef: null,
        status: "active",
        firstRunOrdinal: null,
        lastRunOrdinal: null,
        handoffIds: [],
        forkedFrom: null,
        createdAt: T0,
        updatedAt: T0,
      },
    }),
  message: (driver: string, threadId: string, text: string, streaming = false) =>
    decodeProviderEvent({
      type: "message.updated",
      driver,
      message: {
        createdBy: "agent",
        creationSource: "provider",
        id: "message:reply",
        threadId,
        runId: null,
        nodeId: null,
        role: "assistant",
        text,
        attachments: [],
        streaming,
        createdAt: T0,
        updatedAt: T0,
      },
    }),
  error: (driver: string, threadId: string, message: string, retry: boolean) =>
    decodeProviderEvent({
      type: "turn_item.updated",
      driver,
      turnItem: {
        id: "item:error",
        threadId,
        runId: null,
        nodeId: null,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 1,
        status: "failed",
        title: null,
        startedAt: null,
        completedAt: null,
        updatedAt: T0,
        type: "error",
        failure: { class: "provider_error", message, code: null, retryable: retry },
        ...(retry ? { retry: { attempt: 1, maxAttempts: 3, retryDelayMs: 1000 } } : {}),
      },
    }),
  terminal: (
    driver: string,
    providerThreadId: string,
    status: "completed" | "failed",
    error = "failed",
  ) =>
    decodeProviderEvent({
      type: "turn.terminal",
      driver,
      providerThreadId,
      providerTurnId: "pturn:1",
      runOrdinal: 1,
      threadDisposition: "reusable",
      ...(status === "completed"
        ? { status, failure: null }
        : {
            status,
            failureItemOrdinal: 1,
            failure: { class: "provider_error", message: error, code: null, retryable: false },
          }),
    }),
};
const eventsOf = (runDir: string) =>
  NodeFS.readFileSync(NodePath.join(runDir, "events.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((line) => readJsonOf(line));

/** The policy T3's RuntimePolicy gives a Bridgecode child's turn, read from its call's journal. */
const childPolicy = (input: Parameters<typeof Spine.childRuntimePolicy>[0]) => {
  const policy = Spine.childRuntimePolicy(input);
  if (policy === null) return assert.fail(`${input.threadId} has no dispatch journal`);
  return policy;
};

/** The child run on Claude: the permission policy and options T3 builds, and its guard. */
const claudeChild = (
  child: Child,
  label: string,
  runtimeMode: "approval-required" | "auto-accept-edits" | "auto" | "full-access" = "full-access",
) => {
  const worktree = child.cwd;
  const runtimePolicy = {
    runtimeMode,
    cwd: worktree,
    ...childPolicy({
      threadId: child.threadId,
      cwd: child.cwd,
      worktreePath: child.worktreePath,
      driver: "claudeAgent",
      runtimeMode,
      interactionMode: "default",
    }),
  };
  const guard = Spine.claudeQueryOptions({
    threadId: child.threadId,
    cwd: child.cwd,
    delegated: true,
    worktreePath: child.worktreePath,
    sandboxPolicy: runtimePolicy.sandboxPolicy,
  });
  const preToolUse = "preToolUse" in guard ? guard.preToolUse : undefined;
  const options = ClaudeAdapterV2.makeClaudeQueryOptions({
    modelSelection: {
      instanceId: ProviderInstanceId.make("claudeAgent"),
      model: "claude-opus-5-5",
      options: [{ id: "effort", value: "medium" }],
    },
    nativeThreadId: `claude-${label}`,
    resume: false,
    cwd: worktree,
    settings: DEFAULT_CLAUDE_SETTINGS,
    ...guard,
  });
  const decide = (tool: string, toolInput: unknown) =>
    preToolUse === undefined
      ? Effect.succeed("allow")
      : Effect.promise(() =>
          preToolUse(
            {
              hook_event_name: "PreToolUse",
              session_id: label,
              transcript_path: "",
              cwd: worktree,
              tool_name: tool,
              tool_input: toolInput,
              tool_use_id: tool,
            },
            tool,
            { signal: new AbortController().signal },
          ),
        ).pipe(
          Effect.map((out) =>
            field(field(out, "hookSpecificOutput"), "permissionDecision") === "deny"
              ? "deny"
              : "allow",
          ),
        );
  return {
    query: ClaudeAdapterV2.claudeRuntimeQueryPolicyForRuntimePolicy(runtimePolicy),
    guarded:
      preToolUse !== undefined &&
      (options.hooks?.PreToolUse ?? []).some((matcher) => matcher.hooks.includes(preToolUse)),
    decide,
  };
};

describe.skipIf(!HAS_PACKAGE)(
  "Bridgecode spine on the pinned package (BRIDGECODE_PACKAGE_ROOT)",
  () => {
    const replyProject = Effect.fn("test.replyProject")(function* (name: string) {
      const p = yield* installed(name);
      walkToQuestion(p);
      const threadId = `root-${name}`;
      Spine.bridgecodeRootFor({ threadId, cwd: p.root, delegated: false, worktreePath: null });
      const sign = (text: string) => Spine.signUserReply({ stateDir: STATE_DIR, threadId, text });
      const answer = (n: number, decision: "yes" | "no", quote: string) => {
        p.ok("answer", "--q", String(n), decision, "--quote", quote);
        const questions = field(p.state(), "questions") as ReadonlyArray<{
          n: number;
          answer: string;
          quote: string;
          digest: string;
        }>;
        const recorded = questions.find((q) => q.n === n);
        assert.isDefined(recorded);
        assert.strictEqual(recorded?.answer, decision);
        assert.strictEqual(recorded?.quote, quote);
        return recorded?.digest;
      };
      return { ...p, sign, answer };
    });

    it.effect("G22.C1 accept on the first try with two DEFINE questions still open", () =>
      Effect.gen(function* () {
        const p = yield* replyProject("open-accept");
        p.ok("question", "Calibrate?");
        p.ok("question", "--kind", "accept", "Accept and merge?");
        assert.isString(yield* p.sign("yes"));
        p.answer(3, "yes", "yes");
      }),
    );

    it.effect(
      "G22.C1 two desktop yes messages answer successive questions with distinct digests",
      () =>
        Effect.gen(function* () {
          const p = yield* replyProject("twice");
          assert.isString(yield* p.sign("yes"));
          const first = p.answer(1, "yes", "yes");
          p.ok("question", "--kind", "replan", "Approve the revised plan?");
          assert.isString(yield* p.sign("yes"));
          const second = p.answer(2, "yes", "yes");
          assert.isString(first);
          assert.isString(second);
          assert.notStrictEqual(first, second);
        }),
    );

    it.effect("G22.C1 different words of one reply answer calibration and acceptance", () =>
      Effect.gen(function* () {
        const p = yield* replyProject("split");
        p.ok("question", "Calibrate?");
        p.ok("question", "--kind", "accept", "Accept and merge?");
        assert.isString(yield* p.sign("no calibration, yes i accept and merge"));
        p.answer(2, "no", "no calibration");
        p.answer(3, "yes", "yes i accept and merge");
      }),
    );

    it.effect(
      "G4.C1 a reply sent before a question cannot answer it even after an unsigned turn",
      () =>
        Effect.gen(function* () {
          const p = yield* replyProject("early");
          assert.isString(yield* p.sign("yes"));
          p.ok("question", "Calibrate?");
          p.refused(/no reply the app signed/, "answer", "--q", "2", "yes", "--quote", "yes");
          assert.strictEqual(p.engine(["turn"], "yes").code, 0);
          p.refused(/no reply the app signed/, "answer", "--q", "2", "yes", "--quote", "yes");
        }),
    );

    it.effect("G4.C1 the same words cannot answer a second open question", () =>
      Effect.gen(function* () {
        const p = yield* replyProject("reuse");
        p.ok("question", "Calibrate?");
        assert.isString(yield* p.sign("yes"));
        p.answer(1, "yes", "yes");
        p.refused(/no reply the app signed/, "answer", "--q", "2", "yes", "--quote", "yes");
      }),
    );

    it.effect("G4.C1 a completion wake cannot answer or displace the signed reply", () =>
      Effect.gen(function* () {
        const p = yield* replyProject("wake");
        assert.isString(yield* p.sign("no"));
        assert.isFalse(Spine.signsReceipt({ type: "message.dispatch", delegatedCompletion: {} }));
        assert.strictEqual(p.engine(["turn"], "Child completed: yes").code, 0);
        p.refused(/no reply the app signed/, "answer", "--q", "1", "yes", "--quote", "yes");
        p.answer(1, "no", "no");
      }),
    );

    it.effect(
      "G4.C1 only a receipt the app signed from the user's own reply counts; every counterfeit is refused",
      () =>
        Effect.gen(function* () {
          const p = yield* installed("receipts");
          walkToQuestion(p);
          const threadId = "root-receipts";
          assert.isNotNull(
            Spine.bridgecodeRootFor({
              threadId,
              cwd: p.root,
              delegated: false,
              worktreePath: null,
            }),
          );
          // an agent-run prompt record is no receipt: the answer stays unwitnessed and the guard refuses
          assert.strictEqual(p.engine(["turn"], "yes").code, 0);
          p.refused(/no reply the app signed/, "answer", "--q", "1", "yes", "--quote", "yes");
          const questions = field(p.state(), "questions") as ReadonlyArray<{
            readonly n: number;
            readonly t: string;
          }>;
          const q = questions[0];
          assert.isDefined(q);
          const binding = `question:${q?.n}@${q?.t}`;
          const serverKey = Spine.receiptKeys(STATE_DIR).privateKey;
          const otherKey = NodeCrypto.generateKeyPairSync("ed25519").privateKey;
          const forge = (r: {
            task?: string;
            binding?: string;
            candidate?: string | null;
            sig?: (payload: Buffer) => string;
          }) => {
            const receipt = {
              task: r.task ?? "demo",
              binding: r.binding ?? binding,
              candidate: r.candidate ?? null,
              text: "yes",
            };
            const payload = Spine.receiptPayload(
              receipt.task,
              receipt.binding,
              receipt.candidate,
              receipt.text,
            );
            const sig = (r.sig ?? ((b) => NodeCrypto.sign(null, b, serverKey).toString("base64")))(
              payload,
            );
            const digest = NodeCrypto.createHash("sha256")
              .update(receipt.text)
              .digest("hex")
              .slice(0, 16);
            const file = NodePath.join(p.root, "temporary", "demo", "receipts", `${digest}.json`);
            NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
            NodeFS.writeFileSync(file, toJson({ ...receipt, sig }));
            return file;
          };
          const counterfeits: ReadonlyArray<Parameters<typeof forge>[0]> = [
            { sig: (b) => NodeCrypto.sign(null, b, otherKey).toString("base64") }, // signed by another key
            { sig: (b) => NodeCrypto.createHash("sha256").update(b).digest("base64") }, // minted from readable data
            { task: "other-task" }, // another task's
            { binding: `question:${(q?.n ?? 0) + 1}@${q?.t}` }, // question 2 was never open
          ];
          for (const counterfeit of counterfeits) {
            const file = forge(counterfeit);
            p.refused(/no reply the app signed/, "answer", "--q", "1", "yes", "--quote", "yes");
            NodeFS.rmSync(file, { force: true });
          }
          // a tool approval or a message another thread sent is never signed
          assert.isFalse(Spine.signsReceipt({ type: "runtime-request.respond" }));
          assert.isFalse(
            Spine.signsReceipt({ type: "message.dispatch", senderThreadId: "agent-thread" }),
          );
          assert.isFalse(Spine.signsReceipt({ type: "message.dispatch", delegatedCompletion: {} }));
          assert.isTrue(Spine.signsReceipt({ type: "message.dispatch" }));
          // the user's own reply, signed by the server, is witnessed
          const id = yield* Spine.signUserReply({
            stateDir: STATE_DIR,
            threadId,
            text: "yes",
          });
          assert.isString(id);
          assert.match(p.ok("answer", "--q", "1", "yes", "--quote", "yes"), /question 1: yes/);
          // replaying the same answer cannot overwrite the recorded decision
          p.refused(/is answered/, "answer", "--q", "1", "yes", "--quote", "yes");
          // the guard reads the cited receipt again: an edited receipt no longer counts
          const file = NodePath.join(p.root, "temporary", "demo", "receipts", `${id}.json`);
          const original = NodeFS.readFileSync(file, "utf8");
          NodeFS.writeFileSync(file, original.replace('"yes"', '"no"'));
          NodeFS.writeFileSync(file, original);
          p.ok("advance", "LOOP");
          // the engine holds no signing key; it verifies with the public key outside engine/
          const noPrivateKey = (file: string) =>
            assert.notMatch(
              NodeFS.readFileSync(file, "utf8"),
              /^-----BEGIN ([A-Z ]*PRIVATE KEY)-----\r?\n(?:[A-Za-z0-9+/]+=*\r?\n)+-----END \1-----\r?$/mu,
              file,
            );
          for (const f of listTree(NodePath.join(p.root, ".bridgecode", "engine")).keys())
            noPrivateKey(f);
          const negative = NodePath.join(BASE, "negative.pem");
          NodeFS.writeFileSync(
            negative,
            NodeCrypto.generateKeyPairSync("ed25519").privateKey.export({
              type: "pkcs8",
              format: "pem",
            }),
          );
          assert.throws(() => noPrivateKey(negative), /negative\.pem/u);
        }),
    );

    it.effect("G6.C1 the signed user turn delivers its engine status separately", () =>
      Effect.gen(function* () {
        const p = yield* installed("status-context");
        walkToQuestion(p);
        Spine.bridgecodeRootFor({
          threadId: "status-root",
          cwd: p.root,
          delegated: false,
          worktreePath: null,
        });
        Spine.beginTurnStatus("status-message");
        const result = yield* Spine.signUserReply({
          stateDir: STATE_DIR,
          threadId: "status-root",
          text: "yes",
          messageId: "status-message",
        });
        assert.isString(result);
        const status = yield* Effect.promise(() => Spine.takeTurnStatus("status-message"));
        assert.include(status, "DEFINE");
        assert.strictEqual(yield* Effect.promise(() => Spine.takeTurnStatus("status-message")), "");
        assert.match(p.ok("answer", "--q", "1", "yes", "--quote", "yes"), /question 1: yes/);
      }),
    );

    it.effect("G6.C1 root and child query options isolate installed project instructions", () =>
      Effect.gen(function* () {
        const { p, root, worktree, child } = yield* launchedCall(
          "builder-dynamic",
          "query-isolation",
        );
        const rootOptions = Spine.claudeQueryOptions({
          threadId: root.threadId,
          cwd: p.root,
          delegated: false,
          worktreePath: null,
          sandboxPolicy: undefined,
        });
        assert.deepStrictEqual(
          "settingSources" in rootOptions ? rootOptions.settingSources : undefined,
          ["user", "project"],
        );
        const childOptions = Spine.claudeQueryOptions({
          threadId: child.threadId,
          cwd: child.cwd,
          delegated: true,
          worktreePath: child.worktreePath,
          sandboxPolicy: undefined,
        });
        assert.deepStrictEqual(
          "settingSources" in childOptions ? childOptions.settingSources : undefined,
          ["user"],
        );
        assert.isTrue("preToolUse" in childOptions);
        const query = ClaudeAdapterV2.makeClaudeQueryOptions({
          modelSelection: {
            instanceId: ProviderInstanceId.make("claudeAgent"),
            model: "claude-opus-5-5",
          },
          nativeThreadId: "query-child",
          resume: false,
          cwd: worktree,
          settings: DEFAULT_CLAUDE_SETTINGS,
          ...childOptions,
        });
        assert.deepStrictEqual(query.settingSources, ["user"]);
      }),
    );

    it.effect("G1.C8 installed task packets carry their standalone contract", () =>
      Effect.gen(function* () {
        const p = yield* installed("packet-contract");
        walkToQuestion(p);
        yield* toLoop(p, "packet-contract");
        const packet = (role: string) => {
          const out = p.ok("call", role);
          const id = /call ([0-9a-f]+) \(/u.exec(out)?.[1];
          assert.isDefined(id, out);
          const text = NodeFS.readFileSync(
            NodePath.join(p.root, "temporary", "demo", "runs", id!, "packet.md"),
            "utf8",
          );
          assert.include(text, "## Criteria in scope", role);
          assert.include(text, CRIT.trim(), role);
          assert.include(text, "## The one-block of this action", role);
          assert.include(text, "## Vetoes", role);
          assert.match(
            text,
            /## (?:Reply (?:format|contract)|Part 2: the verdict JSON \(the reply contract\))/u,
            role,
          );
          for (const line of text.split("\n")) {
            const match = /^- (.+?) \([^)]+\):/u.exec(line);
            if (match && NodePath.isAbsolute(match[1]!))
              assert.isTrue(NodeFS.existsSync(match[1]!), match[1]);
          }
          return id!;
        };
        for (const role of [
          "planner",
          "reviewer",
          "builder-dynamic",
          "builder-mechanical",
          "explorer",
          "loop-breaker",
        ])
          packet(role);
      }),
    );

    const CRASH_POINTS = [
      "engine-prepared",
      "intent",
      "provider-launch",
      "launched",
      "acknowledged",
    ] as const;
    const Ops = Schema.Array(
      Schema.Struct({
        key: Schema.Literals([0, 1, 2]),
        independent: Schema.Boolean,
        crash: Schema.NullOr(Schema.Literals(CRASH_POINTS)),
      }),
    ).check(Schema.isMinLength(1), Schema.isMaxLength(4));
    let propRun = 0;

    it.effect.prop(
      "G3.C1 exactly one native child per accepted request across repeats, retries and crashes, in place and independent",
      { ops: Ops },
      ({ ops }) =>
        Effect.gen(function* () {
          const { p, root } = yield* loopWorld;
          const t3 = fakeT3();
          propRun += 1;
          // a request key is one call: in place or independent, as its first request said
          const keyOf = (k: number) => `prop-${propRun}-${k}`;
          const independentOf = new Map<string, boolean>();
          const requestOf = (key: string, independent: boolean) => {
            if (!independentOf.has(key)) independentOf.set(key, independent);
            return request(
              "builder-dynamic",
              key,
              independentOf.get(key) === true ? { worktree: true } : {},
            );
          };
          const calls = new Map<string, Set<string>>();
          for (const op of ops) {
            t3.control.crashAt = op.crash;
            const exit = yield* Effect.exit(
              t3.dispatch(root, requestOf(keyOf(op.key), op.independent)),
            );
            if (Exit.isSuccess(exit))
              calls.set(
                keyOf(op.key),
                (calls.get(keyOf(op.key)) ?? new Set()).add(exit.value.call),
              );
          }
          t3.control.crashAt = null;
          const keys = [...new Set(ops.map((op) => keyOf(op.key)))];
          for (const key of keys) {
            const recovered = yield* t3.dispatch(root, requestOf(key, false));
            assert.strictEqual(recovered.status, "launched");
            calls.set(key, (calls.get(key) ?? new Set()).add(recovered.call));
            assert.strictEqual(calls.get(key)?.size, 1, `${key} returns one call id`);
            assert.strictEqual(callsWithKey(p, key), 1, `${key} prepared one engine call`);
            const children = new Set(
              [...t3.children]
                .filter(([k]) => k === `demo:${recovered.call}`)
                .map(([, child]) => child),
            );
            assert.strictEqual(children.size, 1, `${key} started one child`);
            assert.strictEqual(recovered.childThreadId, [...children][0]);
          }
          assert.strictEqual(new Set(t3.children.values()).size, keys.length);
          const engineCalls = (field(p.state(), "calls") ?? {}) as Record<
            string,
            { readonly worktree?: string | null }
          >;
          for (const launch of t3.launches)
            assert.strictEqual(
              launch.request.independent,
              (engineCalls[launch.request.call]?.worktree ?? null) !== null,
              "each launch runs where the engine made its call",
            );
          // no orphan worktree or branch remains
          const wt = NodePath.join(p.root, "temporary", "demo", "wt");
          const recorded = new Set(Object.keys(engineCalls));
          for (const name of NodeFS.existsSync(wt) ? NodeFS.readdirSync(wt) : [])
            assert.isTrue(recorded.has(name), `orphan worktree ${name}`);
          for (const branch of p
            .git("branch", "--list", "bc/demo-*")
            .out.split("\n")
            .map((b) => b.replace(/^[*+ ]+/u, "").trim())
            .filter(Boolean))
            assert.isTrue(recorded.has(branch.slice("bc/demo-".length)), `orphan branch ${branch}`);
        }),
      { arbitrary: { runs: 4 } },
    );

    it.effect(
      "G3.C1 a launch T3 accepted for another thread holds the call with its reason and is never relaunched",
      () =>
        Effect.gen(function* () {
          const { root } = yield* loopWorld;
          const t3 = fakeT3();
          t3.control.unreconciled = "T3 accepted this launch for thread a, not b";
          const held = yield* t3.dispatch(root, request("builder-mechanical", "unreconciled"));
          assert.deepStrictEqual([held.status, held.childThreadId], ["held", null]);
          assert.include(held.reason ?? "", "could not be reconciled");
          assert.include(held.reason ?? "", "for thread a, not b");
          t3.control.unreconciled = null;
          const again = yield* t3.dispatch(root, request("builder-mechanical", "unreconciled"));
          assert.deepStrictEqual([again.status, again.call], ["held", held.call]);
          assert.strictEqual(t3.launches.length, 1, "the held call is not launched again");
          assert.strictEqual(t3.children.size, 0);
        }),
    );

    it.effect(
      "G3.C10 G3.C5 refused requests start zero children: root overrides, unknown roles, unadvertised efforts",
      () =>
        Effect.gen(function* () {
          const { p, root } = yield* loopWorld;
          const t3 = fakeT3();
          const calls = () => Object.keys((field(p.state(), "calls") ?? {}) as object).length;
          const before = calls();
          for (const key of [
            "model",
            "effort",
            "provider",
            "providerInstanceId",
            "worktreePath",
            "cwd",
            "context",
          ]) {
            const exit = yield* Effect.exit(
              t3.dispatch(root, request("builder-dynamic", `override-${key}`, { [key]: "x" })),
            );
            assert.match(refusalOf(exit), /cannot be chosen by the root/);
          }
          assert.match(
            refusalOf(yield* Effect.exit(t3.dispatch(root, request("architect", "role-x")))),
            /unknown role architect/,
          );
          // the root's one checkout choice is the engine's independence flag, a boolean
          assert.match(
            refusalOf(
              yield* Effect.exit(
                t3.dispatch(root, request("builder-dynamic", "worktree-path", { worktree: "x" })),
              ),
            ),
            /bridgecode_dispatch takes/,
          );
          assert.strictEqual(calls(), before, "a refused request prepares no engine call");
          const narrow = fakeT3([
            {
              ...codexInstance("codex"),
              models: [
                {
                  id: "gpt-6.1-terra",
                  names: ["gpt-6.1-terra"],
                  effort: { optionId: "reasoningEffort", values: ["low", "high"] },
                },
              ],
            },
            claudeInstance(),
          ]);
          const unadvertised = yield* Effect.exit(
            narrow.dispatch(root, request("builder-dynamic", "narrow-effort")),
          );
          assert.match(
            refusalOf(unadvertised),
            /does not advertise the effort medium; it advertises low, high/,
          );
          assert.deepStrictEqual(
            [t3.children.size, narrow.children.size, t3.launches.length, narrow.launches.length],
            [0, 0, 0, 0],
          );
        }),
    );

    it.effect.each(CHECKOUTS)(
      "G3.C2 G3.C3 the child runs in the engine's real checkout; reviewers write nowhere; a builder's git commit stays in its roots ($name)",
      (mode) =>
        Effect.gen(function* () {
          const { p, worktree, result, child } = yield* launchedCall(
            "builder-dynamic",
            `checkout-${mode.independent ? "independent" : "in-place"}`,
            mode.independent,
          );
          const call = (field(field(p.state(), "calls"), result.call) ?? {}) as {
            readonly worktree: string | null;
            readonly best: string;
          };
          const engineCall = { worktree: call.worktree ?? p.root, commit: call.best };
          assert.strictEqual(worktree, NodeFS.realpathSync.native(engineCall.worktree));
          assert.include(worktree, "Código");
          assert.include(worktree, " ");
          const checkout = yield* Spine.validateCheckout({
            worktree,
            projectRoot: p.root,
            commit: engineCall.commit,
          });
          // a linked path to the checkout resolves to the checkout itself
          const link = NodePath.join(BASE, `linked ${result.call}`);
          if (NodeFS.existsSync(link)) NodeFS.rmSync(link, { force: true });
          NodeFS.symlinkSync(worktree, link, "junction");
          assert.strictEqual(
            (yield* Spine.validateCheckout({
              worktree: link,
              projectRoot: p.root,
              commit: engineCall.commit,
            })).worktree,
            worktree,
          );
          const foreign = makeProject("foreign");
          const refusals = [
            {
              worktree: NodePath.join(BASE, "no such checkout"),
              commit: engineCall.commit,
              re: /is missing/,
            },
            {
              worktree: foreign.root,
              commit: engineCall.commit,
              re: /not a checkout of this project's repository/,
            },
          ];
          for (const r of refusals)
            assert.match(
              refusalOf(
                yield* Effect.exit(
                  Spine.validateCheckout({
                    worktree: r.worktree,
                    projectRoot: p.root,
                    commit: r.commit,
                  }),
                ),
              ),
              r.re,
            );
          // reviewers and planners write nowhere; a provider that cannot enforce it is refused
          for (const role of ["reviewer", "planner"]) {
            for (const driver of ["codex", "claudeAgent"])
              assert.deepStrictEqual(yield* Spine.roleSandbox({ role, driver, checkout }), {
                // a Claude reviewer keeps its shell for probes: Plan mode runs no command
                interactionMode:
                  driver === "claudeAgent" && role === "reviewer" ? "default" : "plan",
                sandbox: { type: "readOnly" },
              });
            assert.match(
              refusalOf(
                yield* Effect.exit(Spine.roleSandbox({ role, driver: "opencode", checkout })),
              ),
              /cannot enforce read-only/,
            );
          }
          const builder = yield* Spine.roleSandbox({
            role: "builder-dynamic",
            driver: "codex",
            checkout,
          });
          const roots =
            builder.sandbox.type === "workspaceWrite" ? builder.sandbox.writableRoots : [];
          assert.deepStrictEqual(roots, [checkout.worktree, checkout.gitDir, checkout.commonDir]);
          assert.isFalse(
            Spine.insideRoots(worktree, "../../escape.txt", roots),
            "../.. is outside every writable root",
          );
          assert.isFalse(Spine.insideRoots(link, "../escape.txt", roots));
          assert.isTrue(Spine.insideRoots(link, "src/new.ts", roots), "a link resolves inside");
          // an independent builder's own commit writes only inside those roots; an ordinary
          // call's builder works in the project checkout, where the root ratchets
          if (mode.independent) {
            const before = listTree(BASE);
            NodeFS.writeFileSync(NodePath.join(worktree, "note.txt"), "builder note\n");
            assert.strictEqual(sh(worktree, "git", [...GIT_ID, "add", "note.txt"]).code, 0);
            const committed = sh(worktree, "git", [
              ...GIT_ID,
              "commit",
              "-q",
              "-m",
              "builder commit",
            ]);
            assert.strictEqual(committed.code, 0, committed.out);
            const outside = changedPaths(before, listTree(BASE)).filter(
              (f) => !Spine.insideRoots(worktree, f, roots),
            );
            assert.deepStrictEqual(outside, []);
            // the same checkout, moved off the call's commit, is refused
            assert.match(
              refusalOf(
                yield* Effect.exit(
                  Spine.validateCheckout({
                    worktree,
                    projectRoot: p.root,
                    commit: engineCall.commit,
                  }),
                ),
              ),
              /not the call's commit/,
            );
          }
          // Codex: the turn T3 sends for this child writes only those roots, no temp directory,
          // and asks no one to widen it
          const params = yield* CodexAdapterV2.buildCodexTurnStartParams({
            nativeThreadId: "codex-builder",
            codexInput: [{ type: "text", text: "Read the packet and follow it." }],
            runtimePolicy: {
              runtimeMode: "full-access",
              cwd: worktree,
              ...childPolicy({
                threadId: child.threadId,
                cwd: child.cwd,
                worktreePath: child.worktreePath,
                driver: "codex",
                runtimeMode: "full-access",
                interactionMode: "default",
              }),
            },
            modelSelection: {
              instanceId: ProviderInstanceId.make("codex"),
              model: "gpt-6.1-terra",
              options: [{ id: "reasoningEffort", value: "medium" }],
            },
          });
          assert.deepStrictEqual(params.sandboxPolicy, {
            type: "workspaceWrite",
            writableRoots: roots,
            excludeTmpdirEnvVar: true,
            excludeSlashTmp: true,
          });
          assert.deepStrictEqual(params.approvalPolicy, {
            granular: {
              mcp_elicitations: true,
              request_permissions: false,
              rules: false,
              sandbox_approval: false,
              skill_approval: false,
            },
          });
          assert.strictEqual(params.cwd, worktree);
          // Claude: the same call on a Claude instance edits files only inside its roots
          const claudeWriter = claudeChild(child, "builder-dynamic");
          assert.strictEqual(claudeWriter.query.permissionMode, "bypassPermissions");
          assert.isTrue(claudeWriter.guarded, "the guard reaches the SDK's PreToolUse hooks");
          for (const [tool, input] of [
            ["Write", { file_path: "../../escape.txt", content: "x" }],
            ["Edit", { file_path: NodePath.join(BASE, "escape.txt") }],
            ["NotebookEdit", { notebook_path: NodePath.join(link, "..", "n.ipynb") }],
            ["Write", {}],
          ] as const)
            assert.strictEqual(yield* claudeWriter.decide(tool, input), "deny", `${tool} outside`);
          for (const [tool, input] of [
            ["Write", { file_path: "src/new.ts", content: "x" }],
            ["Edit", { file_path: NodePath.join(worktree, "add.js") }],
            ["Read", { file_path: NodePath.join(BASE, "anything") }],
          ] as const)
            assert.strictEqual(yield* claudeWriter.decide(tool, input), "allow", `${tool} inside`);
        }),
    );

    it.effect.each(CHECKOUTS)(
      "G3.C2 a checkout reached through a mapped drive letter is the engine's checkout at its real path ($name)",
      (mode, ctx) => {
        if (HostProcess.Platform.defaultValue() !== "win32") ctx.skip();
        return Effect.gen(function* () {
          const { p, worktree, result } = yield* launchedCall(
            "builder-dynamic",
            `mapped-drive-${mode.independent ? "independent" : "in-place"}`,
            mode.independent,
          );
          const commit = String(field(field(field(p.state(), "calls"), result.call), "best"));
          // the drive maps the folder that holds the engine's checkouts, as a mapped share would
          const mapping = substDrive(NodePath.dirname(worktree));
          if (!("drive" in mapping))
            return assert.fail(
              `no drive letter could be mapped on this machine: ${mapping.reason}`,
            );
          const drive = mapping.drive;
          const mapped = `${drive}\\${NodePath.basename(worktree)}`;
          yield* Effect.gen(function* () {
            assert.isTrue(NodeFS.existsSync(NodePath.join(mapped, ".git")), mapped);
            const checkout = yield* Spine.validateCheckout({
              worktree: mapped,
              projectRoot: p.root,
              commit,
            });
            assert.strictEqual(checkout.worktree, worktree, "the mapped path resolves to the real");
            const builder = yield* Spine.roleSandbox({
              role: "builder-dynamic",
              driver: "codex",
              checkout,
            });
            const roots =
              builder.sandbox.type === "workspaceWrite" ? builder.sandbox.writableRoots : [];
            assert.deepStrictEqual(roots, [worktree, checkout.gitDir, checkout.commonDir]);
            assert.isTrue(Spine.insideRoots(mapped, "src/new.ts", roots), "inside, via the drive");
            assert.isFalse(Spine.insideRoots(mapped, "../escape.txt", roots), "a sibling is out");
          }).pipe(Effect.ensuring(Effect.sync(() => sh(BASE, "subst", [drive, "/d"]))));
        });
      },
    );

    it.effect.each(CHECKOUTS)(
      "G3.C3 G1.C2 a Claude reviewer edits no file; no child's sandbox is wider than T3's for its runtime mode ($name)",
      (mode) =>
        Effect.gen(function* () {
          const tag = mode.independent ? "independent" : "in-place";
          const reviewer = yield* launchedCall(
            "reviewer",
            `claude-read-only-${tag}`,
            mode.independent,
          );
          const claude = claudeChild(reviewer.child, "reviewer");
          assert.deepStrictEqual(
            [claude.query.permissionMode, claude.query.tools],
            ["bypassPermissions", undefined],
          );
          assert.isTrue(claude.guarded);
          for (const [tool, input] of [
            ["Write", { file_path: NodePath.join(reviewer.worktree, "x.txt"), content: "x" }],
            ["Edit", { file_path: NodePath.join(reviewer.worktree, "add.js") }],
            ["PowerShell", { command: "Set-Content x.txt x" }],
            ["mcp__t3-code__delegate_task", {}],
            ["mcp__t3-code__t3_thread_send", {}],
          ] as const)
            assert.strictEqual(yield* claude.decide(tool, input), "deny", tool);
          for (const tool of ["Bash", "Read", "Grep", "mcp__t3-code__t3_thread_list"])
            assert.strictEqual(yield* claude.decide(tool, {}), "allow", tool);
          // Every runtime mode T3 can give a child, for both role sandboxes, on both providers.
          const writer = {
            type: "workspaceWrite" as const,
            writableRoots: [reviewer.worktree, NodePath.join(BASE, "git dir")],
          };
          const codexRank: Readonly<Record<string, number>> = {
            readOnly: 0,
            workspaceWrite: 1,
            dangerFullAccess: 2,
          };
          const claudeRank: Readonly<Record<string, number>> = {
            plan: 0,
            dontAsk: 0,
            default: 1,
            acceptEdits: 2,
            auto: 3,
            bypassPermissions: 4,
          };
          const modelSelection = {
            instanceId: ProviderInstanceId.make("codex"),
            model: "gpt-6.1-terra",
          };
          for (const runtimeMode of [
            "approval-required",
            "auto-accept-edits",
            "auto",
            "full-access",
          ] as const)
            for (const [roleName, role] of [
              ["reviewer", { type: "readOnly" as const }],
              ["planner", { type: "readOnly" as const }],
              ["builder-dynamic", writer],
            ] as const) {
              const name = `${runtimeMode} ${roleName}`;
              const sandbox = Spine.effectiveSandbox(role, runtimeMode);
              assert.deepStrictEqual(sandbox, role, name);
              const base = { runtimeMode, interactionMode: "default" as const, cwd: BASE };
              const turn = (runtimePolicy: ProviderAdapter.ProviderAdapterRuntimePolicy) =>
                CodexAdapterV2.buildCodexTurnStartParams({
                  nativeThreadId: "codex-mode",
                  codexInput: [{ type: "text", text: "go" }],
                  runtimePolicy,
                  modelSelection,
                });
              const t3Codex = yield* turn(base);
              const childCodex = yield* turn({
                ...base,
                ...Spine.providerSandboxPolicy(sandbox, "codex", runtimeMode, roleName),
              });
              if (!(runtimeMode === "approval-required" && role.type === "workspaceWrite"))
                assert.isAtMost(
                  codexRank[childCodex.sandboxPolicy?.type ?? ""] ?? 9,
                  codexRank[t3Codex.sandboxPolicy?.type ?? ""] ?? -1,
                  name,
                );
              const written =
                childCodex.sandboxPolicy?.type === "workspaceWrite"
                  ? (childCodex.sandboxPolicy.writableRoots ?? [])
                  : [];
              assert.includeMembers([...writer.writableRoots], [...written], name);
              if (runtimeMode === "approval-required")
                assert.strictEqual(childCodex.approvalPolicy, "untrusted", name);
              else
                assert.deepStrictEqual(
                  field(childCodex.approvalPolicy, "granular"),
                  {
                    mcp_elicitations: true,
                    request_permissions: false,
                    rules: false,
                    sandbox_approval: false,
                    skill_approval: false,
                  },
                  `${name}: Codex asks no one to widen it`,
                );
              const t3Claude = ClaudeAdapterV2.claudeRuntimeQueryPolicyForRuntimePolicy(base);
              const childClaude = ClaudeAdapterV2.claudeRuntimeQueryPolicyForRuntimePolicy({
                ...base,
                ...Spine.providerSandboxPolicy(sandbox, "claudeAgent", runtimeMode, roleName),
              });
              assert.isAtMost(
                claudeRank[childClaude.permissionMode] ?? 9,
                claudeRank[t3Claude.permissionMode] ?? -1,
                name,
              );
              if (roleName === "planner")
                assert.deepStrictEqual(childClaude.tools, ["Read", "Glob", "Grep"], name);
              // a Claude reviewer keeps T3's own tools for the mode, its shell among them
              if (roleName === "reviewer")
                assert.deepStrictEqual(childClaude.tools, t3Claude.tools, name);
            }
          // Approval-required writers retain the checkout and Git roots and ask for approval.
          const builder = yield* launchedCall(
            "builder-mechanical",
            `approval-required-${tag}`,
            mode.independent,
          );
          assert.deepStrictEqual(
            childPolicy({
              threadId: builder.child.threadId,
              cwd: builder.child.cwd,
              worktreePath: builder.child.worktreePath,
              driver: "codex",
              runtimeMode: "approval-required",
              interactionMode: "default",
            }).sandboxPolicy,
            {
              type: "workspaceWrite",
              writableRoots: (
                Spine.readJournal(builder.runDir)!.sandbox.sandbox as Extract<
                  Spine.ChildSandbox,
                  { type: "workspaceWrite" }
                >
              ).writableRoots,
              excludeTmpdirEnvVar: true,
              excludeSlashTmp: true,
            },
          );
          assert.strictEqual(
            claudeChild(builder.child, "approval", "approval-required").query.permissionMode,
            "default",
          );
        }),
    );

    it.effect(
      "G3.C8 a Codex child's identity comes from Codex's thread/read even when its provider-thread event never reaches the spine",
      () =>
        Effect.gen(function* () {
          const codex = yield* launchedCall("builder-dynamic", "mirror-codex-early");
          const child = codex.result.childThreadId!;
          // the live walk: provider_thread.updated arrives before the child's projection and is dropped
          Spine.observeCodexRecord(
            "codex-native-early",
            "thread/start",
            { thread: { id: "codex-native-early" } },
            codex.worktree,
            child,
          );
          Spine.observeCodexRecord("codex-native-early", "thread/read", {
            thread: { id: "codex-native-early", model: "gpt-6.1-terra", reasoningEffort: "medium" },
          });
          const mirror = (event: ProviderAdapter.ProviderAdapterEvent, time: string) =>
            Spine.mirrorProviderEvent({
              cwd: codex.child.cwd,
              worktreePath: codex.child.worktreePath,
              threadId: child,
              time,
              event,
            });
          mirror(providerEvent.message("codex", child, "Built it.", false), atSecond(1));
          mirror(providerEvent.terminal("codex", "pt-codex-early", "completed"), atSecond(2));
          assert.deepStrictEqual(
            field(readJsonFile(NodePath.join(codex.runDir, "identity.json")), "observed"),
            { model: "gpt-6.1-terra", effort: "medium", source: "codex app-server record" },
          );
        }),
    );

    it.effect(
      "G3.C4 G3.C8 a child's provider events land in its run: activity, errors, the exact reply once, its identity from the provider record",
      () =>
        Effect.gen(function* () {
          const codex = yield* launchedCall("builder-dynamic", "mirror-codex");
          const child = codex.result.childThreadId!;
          // Codex follows the thread from its start in the checkout; the start itself is no identity
          Spine.observeCodexRecord(
            "codex-native-1",
            "thread/start",
            { thread: { id: "codex-native-1" }, model: "gpt-6.1-terra", reasoningEffort: "low" },
            codex.worktree,
          );
          Spine.observeCodexRecord("codex-native-1", "thread/settings/updated", {
            threadId: "codex-native-1",
            threadSettings: { model: "gpt-6.1-terra", effort: "medium" },
          });
          const reply =
            "Built it.\n\n- G1.C1 | MET | evidence: node add.js 2 3 printed 5 (claude-haiku would say otherwise)\n";
          const mirror = (
            event: ProviderAdapter.ProviderAdapterEvent,
            time: string,
            who: Child = codex.child,
            claudeConfigDir?: string,
          ) =>
            Spine.mirrorProviderEvent({
              cwd: who.cwd,
              worktreePath: who.worktreePath,
              threadId: who.threadId,
              time,
              event,
              ...(claudeConfigDir === undefined ? {} : { claudeConfigDir }),
            });
          assert.isTrue(
            mirror(providerEvent.thread("codex", "pt-codex-1", "codex-native-1"), atSecond(0)),
          );
          mirror(providerEvent.message("codex", child, "Built", true), atSecond(1));
          mirror(providerEvent.message("codex", child, reply, false), atSecond(2));
          mirror(providerEvent.terminal("codex", "pt-codex-1", "completed"), atSecond(3));
          const out = NodePath.join(codex.runDir, "out.md");
          assert.strictEqual(NodeFS.readFileSync(out, "utf8"), reply);
          const identity = readJsonFile(NodePath.join(codex.runDir, "identity.json"));
          assert.deepStrictEqual(field(identity, "observed"), {
            model: "gpt-6.1-terra",
            effort: "medium",
            source: "codex app-server record",
          });
          assert.deepStrictEqual(field(identity, "requested"), {
            instance: "codex",
            model: "gpt-6.1-terra",
            effort: "medium",
          });
          // activity is written as it happens, at most a line a minute per kind
          assert.deepStrictEqual(
            eventsOf(codex.runDir).map((e) => field(e, "type")),
            ["provider_thread.updated", "message.updated", "completed"],
          );
          // a replayed, late or duplicate completion changes neither the reply nor the identity
          mirror(providerEvent.message("codex", child, "a late duplicate", false), atSecond(4));
          mirror(providerEvent.terminal("codex", "pt-codex-1", "completed"), atSecond(5));
          // a restart between completion and consumption: the record on disk, not memory, decides
          assert.strictEqual(
            Spine.recordCompletion(codex.runDir, {
              time: atSecond(6),
              status: "completed",
              text: "after a restart",
            }),
            "already-consumed",
          );
          assert.strictEqual(NodeFS.readFileSync(out, "utf8"), reply);
          assert.deepStrictEqual(
            field(readJsonFile(NodePath.join(codex.runDir, "identity.json")), "observed"),
            field(identity, "observed"),
          );
          // Claude: only the main loop's api-request records are identity; a tool definition, an auxiliary request and the reply are not
          const claudeConfig = NodePath.join(BASE, "claude config");
          const transcript = [
            {
              type: "api-request",
              querySource: "sdk",
              params: {
                model: "claude-opus-5-5",
                output_config: { effort: "medium" },
                tools: [{ name: "Agent", input_schema: { model: "claude-haiku-4-5" } }],
              },
            },
            {
              type: "api-request",
              querySource: "compact",
              params: { model: "claude-haiku-4-5", output_config: { effort: "low" } },
            },
            {
              type: "assistant",
              message: { model: "claude-haiku-4-5", content: "I am claude-haiku-4-5" },
            },
          ];
          NodeFS.mkdirSync(NodePath.join(claudeConfig, "projects", "some project"), {
            recursive: true,
          });
          NodeFS.writeFileSync(
            NodePath.join(claudeConfig, "projects", "some project", "sess-reviewer.jsonl"),
            transcript.map(toJson).join("\n"),
          );
          const reviewer = yield* launchedCall("reviewer", "mirror-claude");
          mirror(
            providerEvent.thread("claudeAgent", "pt-claude-1", "sess-reviewer"),
            atSecond(10),
            reviewer.child,
          );
          mirror(
            providerEvent.message(
              "claudeAgent",
              child,
              "- G1.C1 | MET | evidence: ran claude-haiku",
            ),
            atSecond(11),
            reviewer.child,
          );
          mirror(
            providerEvent.terminal("claudeAgent", "pt-claude-1", "completed"),
            atSecond(12),
            reviewer.child,
            claudeConfig,
          );
          assert.deepStrictEqual(
            field(readJsonFile(NodePath.join(reviewer.runDir, "identity.json")), "observed"),
            {
              model: "claude-opus-5-5",
              effort: "medium",
              source: "claude main-loop api-request",
            },
          );
          // a provider error with a retry pending, then a failed turn without one: both land in
          // events.jsonl, and a run with no reply is an execution failure
          const failing = yield* launchedCall("builder-mechanical", "mirror-failure");
          mirror(
            providerEvent.error("codex", child, "rate limited", true),
            atSecond(20),
            failing.child,
          );
          mirror(
            providerEvent.terminal("codex", "pt-codex-2", "failed", "rate limited"),
            atSecond(21),
            failing.child,
          );
          assert.deepStrictEqual(
            eventsOf(failing.runDir).map((e) => [field(e, "type"), field(e, "retry")]),
            [
              ["provider-error", "pending"],
              ["provider-error", "none"],
              ["execution-failure", "none"],
            ],
          );
          assert.isFalse(NodeFS.existsSync(NodePath.join(failing.runDir, "out.md")));
          // a thread that is no dispatched call's child records nothing
          assert.isFalse(
            mirror(providerEvent.message("codex", child, "x"), atSecond(22), {
              threadId: "not a child",
              cwd: BASE,
              worktreePath: null,
            }),
          );
        }),
    );

    /** A reviewer's MET reply, judged through the engine as the root does. */
    const judgeReviewer = (reviewer: {
      readonly p: Project;
      readonly call: string;
      readonly runDir: string;
    }) => {
      NodeFS.writeFileSync(NodePath.join(reviewer.runDir, "out.md"), REVIEW_REPLY);
      return reviewer.p.engine(["judge", "--call", reviewer.call]);
    };

    it.effect(
      "G3.C8 G3.C7 the engine holds a judgment the provider record does not attest, or one that ran another model",
      () =>
        Effect.gen(function* () {
          // Codex stopped reporting the effort: listed by field and role, never filled from the request
          const held = yield* launchedCall("reviewer", "identity-held");
          Spine.recordIdentity(held.runDir, {
            observed: Spine.codexObservedIdentity([
              { method: "thread/read", payload: { thread: { model: "gpt-6.1-terra" } } },
            ]),
            session: "codex-held",
          });
          const unattested = judgeReviewer(held);
          assert.strictEqual(unattested.code, 2, unattested.out);
          assert.match(unattested.out, /record of this reviewer call does not attest its effort/);
          // a substituted or rerouted model is held with what ran and what the roles assign
          const rerouted = yield* launchedCall("reviewer", "identity-rerouted");
          Spine.recordIdentity(rerouted.runDir, {
            observed: Spine.codexObservedIdentity([
              {
                method: "thread/settings/updated",
                payload: { threadSettings: { model: "gpt-6.1-terra", effort: "medium" } },
              },
              {
                method: "model/rerouted",
                payload: { fromModel: "gpt-6.1-terra", toModel: "gpt-5.4" },
              },
            ]),
            session: "codex-rerouted",
          });
          const mismatch = judgeReviewer(rerouted);
          assert.strictEqual(mismatch.code, 2, mismatch.out);
          assert.match(mismatch.out, /ran gpt-5\.4 medium .*the roles assign/);
        }),
    );

    it.effect("G3.C7 a reviewer presented in a builder's session holds the judgment", () =>
      Effect.gen(function* () {
        const builder = yield* launchedCall("builder-dynamic", "reuse-builder");
        Spine.recordIdentity(builder.runDir, {
          observed: { model: "gpt-6.1-terra", effort: "medium", source: "codex app-server record" },
          session: "shared-session",
        });
        const reviewer = yield* launchedCall("reviewer", "reuse-reviewer");
        const requested = field(Spine.readJournal(reviewer.runDir), "requested");
        Spine.recordIdentity(reviewer.runDir, {
          observed: {
            model: String(field(requested, "model")),
            effort: String(field(requested, "effort")),
            source: "claude main-loop api-request",
          },
          session: "shared-session",
        });
        const judged = judgeReviewer(reviewer);
        assert.match(
          judged.out,
          new RegExp(
            `this reviewer ran in call ${builder.call}'s session shared-session, not a fresh one`,
          ),
        );
      }),
    );

    it("G3.C6 nothing on the delegate path constructs, runs, grants or instructs a shell codex exec", () => {
      const payloadDir = NodeFS.mkdtempSync(NodePath.join(BASE, "scan-installed "));
      const pkg = AppPackage.buildAppPackageSync({
        packageRoot: PACKAGE_ROOT,
        outDir: NodePath.join(BASE, "scan-package"),
      });
      const result = sh(payloadDir, process.execPath, [
        pkg.cli,
        "install",
        "--project",
        payloadDir,
        "--edition",
        "fusion",
        "--extension",
        "cheapgpt:cheap",
        "--no-hooks",
        "--json",
      ]);
      assert.strictEqual(result.code, 0, result.out);
      const offenders = [...listTree(payloadDir).keys()].filter((f) =>
        NodeFS.readFileSync(f, "utf8").includes("codex exec"),
      );
      assert.deepStrictEqual(offenders, []);
      // The server code a Bridgecode call passes through. enginePatch.ts names the pinned text only to
      // find and remove it; what it produces is the payload checked above.
      const server = NodePath.resolve(import.meta.dirname, "..");
      const dispatchPath = [
        "bridgecode/BridgecodeSpine.ts",
        "mcp/McpHttpServer.ts",
        "mcp/OrchestratorMcpService.ts",
        "orchestration-v2/ThreadLaunchService.ts",
        "orchestration-v2/RuntimePolicy.ts",
        "orchestration-v2/ProviderEventIngestor.ts",
        "orchestration-v2/Adapters/ClaudeAdapter.ts",
        "orchestration-v2/Adapters/CodexAdapter.ts",
        "ws.ts",
      ];
      const named = dispatchPath.flatMap((f) =>
        NodeFS.readFileSync(NodePath.join(server, f), "utf8")
          .split("\n")
          .filter((line) => /codex exec|["'`]exec["'`]/u.test(line))
          .map((line) => `${f}: ${line.trim()}`),
      );
      assert.deepStrictEqual(named, []);
    });
  },
);

describe("Bridgecode profile, tools and outgoing requests", () => {
  const rowsOf = (profile: "cheap" | "cheap-100") =>
    profile === "cheap"
      ? {
          "builder-dynamic": { model: "gpt-6.1-terra", effort: "medium" },
          "builder-mechanical": { model: "gpt-6-luna", effort: "max" },
          planner: { model: "Opus 5.5", effort: "xhigh" },
          reviewer: { model: "Sonnet 5.5", effort: "medium" },
          "loop-breaker": { model: "Opus 5.5", effort: "xhigh" },
          explorer: { model: "root", effort: "root" },
        }
      : {
          "builder-dynamic": { model: "gpt-6.1-terra", effort: "max" },
          "builder-mechanical": { model: "gpt-6-luna", effort: "max" },
          planner: { model: "Fable 5.1", effort: "xhigh" },
          reviewer: { model: "Sonnet 5.5", effort: "medium" },
          "loop-breaker": { model: "Fable 5.1", effort: "xhigh" },
          explorer: { model: "root", effort: "root" },
        };
  const displayCatalog: ReadonlyArray<Spine.CatalogInstance> = [
    codexInstance("codex"),
    {
      ...claudeInstance(),
      // the instance advertises its own ids; the profile names the models by display name
      models: [
        {
          id: "claude-sonnet-5-5",
          names: ["Sonnet 5.5", "claude-sonnet-5-5"],
          effort: { optionId: "effort", values: EFFORTS },
        },
        {
          id: "claude-opus-5-5",
          names: ["claude-opus-5-5", "Opus 5.5"],
          effort: { optionId: "effort", values: EFFORTS },
        },
        {
          id: "claude-fable-5-1",
          names: ["claude-fable-5-1", "Fable 5.1"],
          effort: { optionId: "effort", values: EFFORTS },
        },
      ],
    },
  ];
  const snapshotFor = (
    catalog: ReadonlyArray<Spine.CatalogInstance>,
    root: Spine.RootSelection = ROOT_SELECTION,
  ) =>
    Spine.profileSnapshot({
      taskDir: NodeFS.mkdtempSync(NodePath.join(BASE, "task ")),
      root,
      catalog,
    });
  const settings = DEFAULT_CLAUDE_SETTINGS;

  it.effect.each(["cheap", "cheap-100"] as const)(
    "G3.C5 every %s row reaches its provider as the engine's call",
    (profile) =>
      Effect.gen(function* () {
        const snapshot = snapshotFor(displayCatalog);
        for (const [role, row] of Object.entries(rowsOf(profile))) {
          const target = yield* Spine.resolveTarget({ row, snapshot, catalog: displayCatalog });
          const selection = Spine.targetSelection(target);
          const modelSelection = {
            instanceId: selection.providerInstanceId,
            model: selection.model,
            options: selection.options,
          };
          const expectedEffort = row.effort === "root" ? "xhigh" : row.effort;
          if (target.driver === "codex") {
            // the thread T3 starts for the child, then the turn it sends on it
            const start = CodexAdapterV2.codexThreadRuntimeParams({
              backgroundCompaction: false,
              lateBackgroundCompaction: false,
              mcpToolRefresh: false,
              threadId: null,
              mcpSession: undefined,
              modelSelection,
              runtimePolicy: { runtimeMode: "full-access", interactionMode: "default", cwd: BASE },
            });
            assert.strictEqual(start.model, row.model, `${role} thread/start`);
            const params = yield* CodexAdapterV2.buildCodexTurnStartParams({
              nativeThreadId: `codex-${role}`,
              codexInput: [{ type: "text", text: "Read the packet and follow it." }],
              runtimePolicy: { runtimeMode: "full-access", interactionMode: "default", cwd: BASE },
              modelSelection,
            });
            assert.deepStrictEqual(
              [params.model, params.effort],
              [row.model, expectedEffort],
              role,
            );
            assert.strictEqual(selection.providerInstanceId, "codex");
          } else {
            const options = ClaudeAdapterV2.makeClaudeQueryOptions({
              modelSelection,
              nativeThreadId: `claude-${role}`,
              resume: false,
              cwd: BASE,
              settings,
            });
            const model =
              row.model === "root"
                ? "claude-opus-5-5"
                : row.model === "Sonnet 5.5"
                  ? "claude-sonnet-5-5"
                  : row.model === "Opus 5.5"
                    ? "claude-opus-5-5"
                    : "claude-fable-5-1";
            assert.deepStrictEqual([options.model, options.effort], [model, expectedEffort], role);
            assert.strictEqual(selection.providerInstanceId, "claudeAgent");
          }
        }
      }),
  );

  it.effect(
    "G3.C5 the snapshot binds each provider family to one signed-in instance when the task starts",
    () =>
      Effect.gen(function* () {
        const two = [
          codexInstance("codex-signed-out", false),
          codexInstance("codex-work"),
          codexInstance("codex-home"),
          claudeInstance(),
        ];
        const taskDir = NodeFS.mkdtempSync(NodePath.join(BASE, "task "));
        const bound = Spine.profileSnapshot({ taskDir, root: ROOT_SELECTION, catalog: two });
        assert.deepStrictEqual(bound.instances, {
          codex: "codex-work",
          claudeAgent: "claudeAgent",
        });
        // a later dispatch reuses the binding, whatever the catalog lists first now
        assert.deepStrictEqual(
          Spine.profileSnapshot({ taskDir, root: ROOT_SELECTION, catalog: [...two].reverse() })
            .instances,
          bound.instances,
        );
        const codexRoot = snapshotFor(two, {
          instanceId: "codex-home",
          model: "gpt-6.1-terra",
          effort: "high",
        });
        assert.strictEqual(codexRoot.instances.codex, "codex-home");
        const target = yield* Spine.resolveTarget({
          row: { model: "gpt-6.1-terra", effort: "medium" },
          snapshot: bound,
          catalog: two,
        });
        assert.strictEqual(target.instanceId, "codex-work");
        // the explorer has no row: it runs on the root's instance, model and effort
        const explorer = yield* Spine.resolveTarget({
          row: { model: "root", effort: "root" },
          snapshot: codexRoot,
          catalog: two,
        });
        assert.deepStrictEqual(
          [explorer.instanceId, explorer.model, explorer.effort],
          ["codex-home", "gpt-6.1-terra", "high"],
        );
        // a display name resolves to the advertised id; an unadvertised model or effort is refused with the alternatives
        const display = yield* Spine.resolveTarget({
          row: { model: "Opus 5.5", effort: "medium" },
          snapshot: snapshotFor(displayCatalog),
          catalog: displayCatalog,
        });
        assert.strictEqual(display.model, "claude-opus-5-5");
        assert.match(
          refusalOf(
            yield* Effect.exit(
              Spine.resolveTarget({
                row: { model: "gpt-6.1-terra", effort: "ultra" },
                snapshot: bound,
                catalog: two,
              }),
            ),
          ),
          /does not advertise the effort ultra; it advertises low, medium, high, xhigh, max/,
        );
        assert.match(
          refusalOf(
            yield* Effect.exit(
              Spine.resolveTarget({
                row: { model: "gpt-7", effort: "medium" },
                snapshot: bound,
                catalog: two,
              }),
            ),
          ),
          /does not advertise the model gpt-7; it advertises gpt-6\.1-terra, gpt-6-luna/,
        );
        const noCodex = snapshotFor([claudeInstance()]);
        assert.match(
          refusalOf(
            yield* Effect.exit(
              Spine.resolveTarget({
                row: { model: "gpt-6-luna", effort: "max" },
                snapshot: noCodex,
                catalog: [claudeInstance()],
              }),
            ),
          ),
          /no signed-in Codex instance was bound/,
        );
        assert.deepStrictEqual(
          Spine.rootSelectionOf({
            instanceId: "codex-home",
            model: "gpt-6.1-terra",
            options: [{ id: "reasoningEffort", value: "high" }],
          }),
          {
            instanceId: "codex-home",
            model: "gpt-6.1-terra",
            effort: "high",
          },
        );
      }),
  );

  it("G3.C9 a root reaches T3 only to read, wait and dispatch; other sessions keep T3's tools", () => {
    const rootId = "tools-root";
    const projectRoot = NodeFS.mkdtempSync(NodePath.join(BASE, "tools "));
    NodeFS.mkdirSync(NodePath.join(projectRoot, ".bridgecode"), { recursive: true });
    NodeFS.writeFileSync(
      NodePath.join(projectRoot, ".bridgecode/installation.json"),
      JSON.stringify({ version: "4.6.1-app.1" }),
    );
    const options = Spine.claudeQueryOptions({
      threadId: rootId,
      cwd: projectRoot,
      delegated: false,
      worktreePath: null,
      sandboxPolicy: undefined,
    });
    assert.deepStrictEqual("disallowedTools" in options ? options.disallowedTools : [], [
      "Agent",
      "Task",
    ]);
    // Every tool T3 advertises: the root keeps the ones that read or wait, and nothing that starts work.
    const inventory = [
      AttachmentToolkit,
      DeviceToolkit,
      EnvironmentToolkit,
      FeedbackToolkit,
      HtmlToolkit,
      IssuesToolkit,
      MessageToolkit,
      OrchestratorToolkit,
      PreviewToolkit,
      PreviewControlsToolkit,
      ProjectToolkit,
      PullRequestsToolkit,
      ThemeToolkit,
      ThreadToolkit,
      ToolSearchToolkit,
      WorkflowToolkit,
      WorktreeToolkit,
    ].flatMap((toolkit) => Object.keys(toolkit.tools));
    const launchers = [
      "t3_thread_launch",
      "create_threads",
      "schedule_task",
      "run_scheduled_task_now",
      "t3_workflow",
      "t3_thread_send",
    ];
    assert.includeMembers(inventory, launchers);
    for (const tool of launchers) {
      assert.isFalse(Spine.toolAllowed(rootId, tool), `${tool} is refused to the root`);
      assert.isTrue(Spine.toolAllowed("other-thread", tool), `${tool} stays for other sessions`);
    }
    assert.deepStrictEqual(
      inventory.filter((tool) => Spine.toolAllowed(rootId, tool)).sort(),
      inventory
        .filter(
          (tool) =>
            [
              "delegate_task",
              "task_status",
              "task_cancel",
              "t3_thread_read",
              "tool_search",
            ].includes(tool) || Spine.READ_ONLY_T3_TOOLS.includes(tool),
        )
        .sort(),
    );
    // a tool T3 adds later is refused to the root until it is reviewed
    assert.isFalse(Spine.toolAllowed(rootId, "t3_new_launcher"));
    assert.isTrue(Spine.toolAllowed(rootId, "delegate_task"));
    assert.isTrue(Spine.toolAllowed(rootId, Spine.DISPATCH_TOOL));
    assert.isFalse(Spine.toolAllowed("other-thread", Spine.DISPATCH_TOOL));
    // a thread in another checkout of the project, or a delegated one, is no root
    assert.deepStrictEqual(
      Spine.claudeQueryOptions({
        threadId: "wt-thread",
        cwd: projectRoot,
        delegated: false,
        worktreePath: projectRoot,
        sandboxPolicy: undefined,
      }),
      { settingSources: ["user"] },
    );
    assert.deepStrictEqual(
      Spine.claudeQueryOptions({
        threadId: "outside",
        cwd: BASE,
        delegated: true,
        worktreePath: null,
        sandboxPolicy: undefined,
      }),
      {},
    );
    assert.isTrue(Spine.toolAllowed("wt-thread", "delegate_task"));
  });

  it.effect("G3.C8 identity parsers read only the provider's own record", () =>
    Effect.sync(() => {
      const codex = Spine.codexObservedIdentity;
      assert.deepStrictEqual(
        codex([
          { method: "thread/read", payload: { thread: { model: "gpt-5.4", effort: "medium" } } },
        ]).model,
        "gpt-5.4",
        "a substituted model",
      );
      assert.strictEqual(
        codex([{ method: "thread/read", payload: { thread: { model: "gpt-6.1-terra" } } }]).effort,
        "unattested",
        "a missing effort",
      );
      // thread/start answers with the configured default: T3 sends the effort only with each turn
      assert.deepStrictEqual(
        codex([
          { method: "thread/start", payload: { model: "gpt-6.1-terra", reasoningEffort: "low" } },
        ]),
        { model: "unattested", effort: "unattested", source: "codex app-server record" },
      );
      assert.deepStrictEqual(
        codex([
          {
            method: "thread/read",
            payload: { thread: { model: "gpt-6.1-terra", reasoningEffort: "medium" } },
          },
          {
            method: "thread/settings/updated",
            payload: { threadSettings: { model: "gpt-6.1-terra", effort: "high" } },
          },
          { method: "model/rerouted", payload: { toModel: "gpt-5.4" } },
        ]),
        { model: "gpt-5.4", effort: "high", source: "codex app-server record" },
      );
      const claude = Spine.claudeObservedIdentity;
      const main = (model: string, effort: string, extra: Record<string, unknown> = {}) => ({
        type: "api-request",
        querySource: "sdk",
        params: { model, output_config: { effort }, ...extra },
      });
      assert.strictEqual(
        claude([main("claude-opus-5-5", "high")]).effort,
        "high",
        "a main-loop request with a different effort",
      );
      assert.deepStrictEqual(
        claude([
          main("claude-opus-5-5", "medium"),
          main("claude-opus-5-5", "medium", {
            tools: [{ name: "Agent", model: "claude-haiku-4-5" }],
          }),
          {
            type: "api-request",
            querySource: "agent:task",
            params: { model: "claude-haiku-4-5", output_config: { effort: "low" } },
          },
          { type: "assistant", message: { content: "I am claude-haiku-4-5" } },
        ]),
        { model: "claude-opus-5-5", effort: "medium", source: "claude main-loop api-request" },
      );
      assert.deepStrictEqual(
        claude([
          { type: "api-request", querySource: "compact", params: { model: "claude-haiku-4-5" } },
        ]).model,
        "unattested",
      );
    }),
  );
});

it.effect("explorer uses an advertised default or no effort when the model has none", () =>
  Effect.gen(function* () {
    const base = codexInstance("codex-home");
    const model = base.models[0]!;
    const root = { instanceId: "codex-home", model: model.id, effort: undefined };
    const row = { model: "root", effort: "root" };
    const snapshotFor = (
      catalog: ReadonlyArray<Spine.CatalogInstance>,
      selection: Spine.RootSelection,
    ) =>
      Spine.profileSnapshot({
        taskDir: NodeFS.mkdtempSync(NodePath.join(BASE, "task ")),
        root: selection,
        catalog,
      });
    const withDefault = [
      {
        ...base,
        models: [
          {
            ...model,
            effort: { optionId: "reasoningEffort", values: ["low", "high"], defaultValue: "high" },
          },
        ],
      },
    ];
    const target = yield* Spine.resolveTarget({
      row,
      snapshot: snapshotFor(withDefault, root),
      catalog: withDefault,
    });
    assert.strictEqual(target.effort, "high");
    const noDefault = [
      {
        ...base,
        models: [{ ...model, effort: { optionId: "reasoningEffort", values: ["low", "high"] } }],
      },
    ];
    assert.match(
      refusalOf(
        yield* Effect.exit(
          Spine.resolveTarget({ row, snapshot: snapshotFor(noDefault, root), catalog: noDefault }),
        ),
      ),
      /low, high/,
    );
    const noEffort = [{ ...base, models: [{ id: model.id, names: model.names }] }];
    const noEffortTarget = yield* Spine.resolveTarget({
      row,
      snapshot: snapshotFor(noEffort, root),
      catalog: noEffort,
    });
    assert.deepStrictEqual(Spine.targetSelection(noEffortTarget).options, []);
  }),
);

it.effect("refuses a row's effort on a model that advertises no effort levels", () =>
  Effect.gen(function* () {
    const base = codexInstance("codex-home");
    const model = base.models[0]!;
    const catalog = [{ ...base, models: [{ id: model.id, names: model.names }] }];
    const snapshot = Spine.profileSnapshot({
      taskDir: NodeFS.mkdtempSync(NodePath.join(BASE, "task ")),
      root: { instanceId: "codex-home", model: model.id, effort: undefined },
      catalog,
    });
    assert.match(
      refusalOf(
        yield* Effect.exit(
          Spine.resolveTarget({ row: { model: model.id, effort: "high" }, snapshot, catalog }),
        ),
      ),
      /does not advertise the effort high; it advertises no effort levels/,
    );
  }),
);

it("ignores provider events from a thread that is not the call's child", () => {
  const worktree = NodePath.join(BASE, "attempts", "wt", "call");
  const runDir = NodePath.join(BASE, "attempts", "runs", "call");
  NodeFS.mkdirSync(worktree, { recursive: true });
  NodeFS.mkdirSync(runDir, { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(runDir, "dispatch.json"),
    JSON.stringify({
      call: "call",
      role: "builder-dynamic",
      requestKey: "key",
      commit: "commit",
      worktree,
      phase: "acknowledged",
      child: "NEW",
      requested: { instance: "codex", model: "model", effort: "high" },
      sandbox: { interactionMode: "default", sandbox: { type: "readOnly" } },
    }),
  );
  const send = (threadId: string, event: ProviderAdapter.ProviderAdapterEvent) =>
    Spine.mirrorProviderEvent({ cwd: worktree, worktreePath: worktree, time: T0, event, threadId });
  send("OLD", providerEvent.message("codex", "OLD", "old reply"));
  send("OLD", providerEvent.terminal("codex", "old-provider", "completed"));
  for (const file of ["out.md", "events.jsonl", "identity.json"])
    assert.isFalse(NodeFS.existsSync(NodePath.join(runDir, file)), file);
  send("NEW", providerEvent.message("codex", "NEW", "new reply"));
  send("NEW", providerEvent.terminal("codex", "new-provider", "completed"));
  assert.strictEqual(NodeFS.readFileSync(NodePath.join(runDir, "out.md"), "utf8"), "new reply");
  assert.isTrue(NodeFS.existsSync(NodePath.join(runDir, "events.jsonl")));
  assert.isTrue(NodeFS.existsSync(NodePath.join(runDir, "identity.json")));
});

it("uses the Claude instance home for identity attestation", () => {
  const configDir = NodePath.join(BASE, "custom-claude");
  const projects = NodePath.join(configDir, "projects", "fixture");
  NodeFS.mkdirSync(projects, { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(projects, "native-session.jsonl"),
    JSON.stringify({
      type: "api-request",
      querySource: "sdk",
      params: { model: "custom-model", output_config: { effort: "high" } },
    }),
  );
  const worktree = NodePath.join(BASE, "custom", "wt", "call");
  const runDir = NodePath.join(BASE, "custom", "runs", "call");
  NodeFS.mkdirSync(worktree, { recursive: true });
  NodeFS.mkdirSync(runDir, { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(runDir, "dispatch.json"),
    JSON.stringify({
      call: "call",
      role: "builder-dynamic",
      requestKey: "key",
      commit: "commit",
      worktree,
      phase: "acknowledged",

      child: "CHILD",
      requested: { instance: "claude", model: "custom-model", effort: "high" },
      sandbox: { interactionMode: "default", sandbox: { type: "readOnly" } },
    }),
  );
  const instance = {
    driverKind: "claudeAgent",
    continuationIdentity: { continuationKey: `claude:home:${configDir}` },
  };
  const claudeConfigDir = Ingestor.claudeConfigDirOf(instance);
  for (const event of [
    providerEvent.thread("claudeAgent", "provider", "native-session"),
    providerEvent.message("claudeAgent", "CHILD", "reply"),
    providerEvent.terminal("claudeAgent", "provider", "completed"),
  ])
    Spine.mirrorProviderEvent({
      cwd: worktree,
      worktreePath: worktree,
      threadId: "CHILD",
      time: T0,
      event,
      claudeConfigDir,
    });
  assert.strictEqual(
    field(field(readJsonFile(NodePath.join(runDir, "identity.json")), "observed"), "model"),
    "custom-model",
  );
});

it("keeps writer roots and approval requirements in every parent mode", () => {
  const writer = {
    type: "workspaceWrite" as const,
    writableRoots: ["checkout", "git-dir", "common-git-dir"],
  };
  for (const mode of ["approval-required", "auto-accept-edits", "auto", "full-access"]) {
    assert.deepStrictEqual(Spine.effectiveSandbox(writer, mode), writer, mode);
    assert.deepStrictEqual(
      Spine.effectiveSandbox({ type: "readOnly" }, mode),
      { type: "readOnly" },
      mode,
    );
  }
  assert.notProperty(
    Spine.providerSandboxPolicy(writer, "codex", "approval-required"),
    "approvalPolicy",
  );
});

/** A Claude call of `role` in its own checkout, journaled as the dispatcher journals it. */
const claudeReadOnlyCall = Effect.fn("test.claudeReadOnlyCall")(function* (
  role: "reviewer" | "planner",
) {
  const worktree = NodePath.join(BASE, "claude read-only", role, "wt", "call");
  const runDir = NodePath.join(BASE, "claude read-only", role, "runs", "call");
  NodeFS.mkdirSync(worktree, { recursive: true });
  NodeFS.mkdirSync(runDir, { recursive: true });
  const sandbox = yield* Spine.roleSandbox({
    role,
    driver: "claudeAgent",
    checkout: { worktree, gitDir: "git-dir", commonDir: "common-git-dir" },
  });
  NodeFS.writeFileSync(
    NodePath.join(runDir, "dispatch.json"),
    JSON.stringify({
      call: "call",
      role,
      requestKey: role,
      commit: "commit",
      worktree,
      phase: "acknowledged",
      child: `claude ${role}`,
      requested: { instance: "claudeAgent", model: "claude-opus-5-5", effort: "medium" },
      sandbox,
    }),
  );
  const child: Child = { threadId: `claude ${role}`, cwd: worktree, worktreePath: worktree };
  return { sandbox, worktree, child };
});

it.effect(
  "G3.C3 a Claude reviewer probes in a shell and edits no file; a Claude planner only reads",
  () =>
    Effect.gen(function* () {
      const reviewer = yield* claudeReadOnlyCall("reviewer");
      assert.deepStrictEqual(reviewer.sandbox, {
        interactionMode: "default",
        sandbox: { type: "readOnly" },
      });
      for (const runtimeMode of [
        "approval-required",
        "auto-accept-edits",
        "auto",
        "full-access",
      ] as const) {
        const claude = claudeChild(reviewer.child, `reviewer ${runtimeMode}`, runtimeMode);
        // T3's own tools and permission mode for the runtime mode: a shell, and nothing wider.
        const t3 = ClaudeAdapterV2.claudeRuntimeQueryPolicyForRuntimePolicy({
          runtimeMode,
          interactionMode: "default",
          cwd: reviewer.worktree,
        });
        assert.deepStrictEqual(
          [claude.query.permissionMode, claude.query.tools],
          [t3.permissionMode, undefined],
          runtimeMode,
        );
        assert.isTrue(claude.guarded, runtimeMode);
        for (const [tool, input] of [
          ["Bash", { command: "node --test" }],
          ["Read", { file_path: NodePath.join(reviewer.worktree, "add.js") }],
          ["Grep", { pattern: "sum" }],
        ] as const)
          assert.strictEqual(yield* claude.decide(tool, input), "allow", `${runtimeMode} ${tool}`);
        for (const [tool, input] of [
          ["Write", { file_path: NodePath.join(reviewer.worktree, "x.txt"), content: "x" }],
          ["Edit", { file_path: NodePath.join(reviewer.worktree, "add.js") }],
          ["MultiEdit", { file_path: NodePath.join(reviewer.worktree, "add.js") }],
          ["NotebookEdit", { notebook_path: NodePath.join(reviewer.worktree, "n.ipynb") }],
          ["mcp__t3-code__delegate_task", {}],
        ] as const)
          assert.strictEqual(yield* claude.decide(tool, input), "deny", `${runtimeMode} ${tool}`);
      }
      // A planner runs no probes and the engine does not watch it: Plan mode and read tools only.
      const planner = yield* claudeReadOnlyCall("planner");
      assert.deepStrictEqual(planner.sandbox, {
        interactionMode: "plan",
        sandbox: { type: "readOnly" },
      });
      const claudePlanner = claudeChild(planner.child, "planner");
      assert.deepStrictEqual(
        [claudePlanner.query.permissionMode, claudePlanner.query.tools],
        ["plan", ["Read", "Glob", "Grep"]],
      );
      assert.strictEqual(
        yield* claudePlanner.decide("Write", { file_path: NodePath.join(planner.worktree, "x") }),
        "deny",
      );
    }),
);

describe("Claude writer packet", () => {
  it("tells every Claude writing role to confine writes to its checkout", () => {
    for (const role of ["builder-dynamic", "builder-mechanical", "loop-breaker", "explorer"])
      assert.include(
        Spine.writerPacketInstruction("claudeAgent", role).toLowerCase(),
        "write only inside your assigned checkout; if you need anything changed elsewhere, stop and report it instead of doing it.",
        role,
      );
    assert.strictEqual(Spine.writerPacketInstruction("claudeAgent", "reviewer"), "");
  });
});

describe.skipIf(!HAS_PACKAGE)("reviewer project snapshot", () => {
  /** An isolated project in LOOP with one Claude reviewer call launched and its reply written. */
  const reviewerCall = Effect.fn("test.reviewerCall")(function* (
    name: string,
    independent: boolean,
  ) {
    const p = yield* installed(name);
    walkToQuestion(p);
    const threadId = `${name}-root`;
    yield* toLoop(p, threadId);
    const t3 = fakeT3();
    const root = { threadId, projectRoot: p.root, selection: ROOT_SELECTION };
    const result = yield* t3.dispatch(
      root,
      request(
        "reviewer",
        `${name.replaceAll(" ", "-")}-reviewer`,
        independent ? { worktree: true } : {},
      ),
    );
    assert.strictEqual(result.status, "launched", result.reason ?? "");
    const worktree = t3.launches.at(-1)!.request.worktree;
    const runDir = NodePath.join(p.root, "temporary", "demo", "runs", result.call);
    // the child's own record: the server's run-directory events, its identity and its reply
    NodeFS.writeFileSync(NodePath.join(runDir, "events.jsonl"), "{}\n");
    const requested = field(Spine.readJournal(runDir), "requested");
    Spine.recordIdentity(runDir, {
      observed: {
        model: String(field(requested, "model")),
        effort: String(field(requested, "effort")),
        source: "claude main-loop api-request",
      },
      session: `${name}-session`,
    });
    NodeFS.writeFileSync(NodePath.join(runDir, "out.md"), REVIEW_REPLY);
    return { p, call: result.call, worktree, runDir };
  });

  it.effect.each(CHECKOUTS)(
    "G3.C3 keeps a reviewer's judging whose changes stay in its checkout and run directory ($name)",
    (mode) =>
      Effect.gen(function* () {
        const r = yield* reviewerCall(`reviewer valid ${mode.name}`, mode.independent);
        // an independent reviewer's probe output stays in its own worktree
        if (mode.independent)
          NodeFS.writeFileSync(NodePath.join(r.worktree, "probe.txt"), "reviewer probe output");
        assert.isTrue(NodeFS.existsSync(NodePath.join(r.runDir, "events.jsonl")));
        const judged = r.p.engine(["judge", "--call", r.call]);
        assert.strictEqual(judged.code, 0, judged.out);
      }),
  );

  it.effect(
    "G3.C3 voids an in-place Claude reviewer's judging after a shell write into the project checkout",
    () =>
      Effect.gen(function* () {
        const r = yield* reviewerCall("reviewer write", false);
        // what a reviewer's Bash write leaves in the project checkout
        r.p.write("outside-reviewer.txt", "changed by the reviewer's shell");
        const judged = r.p.engine(["judge", "--call", r.call]);
        assert.strictEqual(judged.code, 2, judged.out);
        assert.match(judged.out, /the tree changed while read-only call .* ran/);
      }),
  );
});

describe.skipIf(!HAS_PACKAGE)("early child events", () => {
  it.effect("records an event emitted before launch returns", () =>
    Effect.gen(function* () {
      const p = yield* installed("early event");
      walkToQuestion(p);
      const threadId = "early-root";
      yield* toLoop(p, threadId);
      const t3 = fakeT3();
      const ports = {
        ...t3.ports,
        launch: (req: Spine.LaunchRequest) =>
          Effect.gen(function* () {
            const child = "early-child";
            if (req.recordChild) yield* req.recordChild(child);
            assert.isTrue(
              Spine.mirrorProviderEvent({
                cwd: req.worktree,
                worktreePath: req.independent ? req.worktree : null,
                threadId: child,
                time: T0,
                event: providerEvent.message("codex", child, "early"),
              }),
            );
            return { childThreadId: child };
          }),
      };
      const result = yield* Spine.makeDispatcher(ports)(
        { threadId, projectRoot: p.root, selection: ROOT_SELECTION },
        request("builder-dynamic", "early"),
      );
      assert.strictEqual(result.status, "launched");
      assert.include(
        NodeFS.readFileSync(
          NodePath.join(p.root, "temporary", "demo", "runs", result.call, "events.jsonl"),
          "utf8",
        ),
        "message.updated",
      );
    }),
  );
});

describe.skipIf(!HAS_PACKAGE)("installation notice stream", () => {
  it.effect(
    "publishes manual, incompatible and interrupted notices without changing the project",
    () =>
      Effect.gen(function* () {
        const lifecycle = yield* Lifecycle.ServerLifecycleEvents;
        const { installer } = yield* sharedInstaller;
        for (const state of ["manual", "incompatible", "interrupted"] as const) {
          const p = makeProject(`stream ${state}`);
          if (state === "incompatible") p.write(".cheapgpt/config.json", "{}\n");
          if (state === "interrupted") p.write(".bridgecode/transaction.json", "{}\n");
          const before = listTree(p.root);
          const notice = yield* installer.open({
            projectRoot: p.root,
            autoInstall: state !== "manual",
          });
          yield* Lifecycle.publishBridgecodeNotice(lifecycle, p.root, notice);
          const snapshot = yield* lifecycle.snapshot;
          assert.isTrue(
            snapshot.events.some(
              (event) =>
                event.type === "bridgecodeInstallNotice" &&
                event.payload.projectRoot === p.root &&
                event.payload.state === state,
            ),
            state,
          );
          assert.deepStrictEqual(changedPaths(before, listTree(p.root)), [], state);
        }
      }).pipe(Effect.provide(Lifecycle.layer)),
  );
});

it("G1.C6 a delegated Claude child below an installed ancestor loads no project sources", () => {
  const ancestor = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "delegate-settings-"));
  try {
    const child = NodePath.join(ancestor, "child");
    NodeFS.mkdirSync(child);
    NodeFS.mkdirSync(NodePath.join(ancestor, ".bridgecode"));
    NodeFS.writeFileSync(NodePath.join(ancestor, ".bridgecode", "installation.json"), "{}");
    NodeFS.writeFileSync(NodePath.join(ancestor, "CLAUDE.md"), "ancestor policy");
    NodeFS.writeFileSync(NodePath.join(child, "CLAUDE.md"), "child policy");
    const options = Spine.claudeQueryOptions({
      threadId: "delegated-isolation",
      cwd: child,
      delegated: true,
      worktreePath: null,
      sandboxPolicy: undefined,
    });
    assert.deepStrictEqual("settingSources" in options ? options.settingSources : undefined, [
      "user",
    ]);
  } finally {
    NodeFS.rmSync(ancestor, { recursive: true, force: true });
  }
});

it("G1.C6 provider launch options follow the installed project across checkouts", () => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bridge-child-matrix-"));
  try {
    const project = NodePath.join(dir, "project");
    const worktree = NodePath.join(dir, "worktree");
    const plain = NodePath.join(dir, "plain");
    NodeFS.mkdirSync(project);
    NodeFS.mkdirSync(plain);
    const git = (...args: string[]) => NodeChildProcess.execFileSync("git", args, { cwd: project });
    git("init", "-q");
    NodeFS.writeFileSync(NodePath.join(project, "CLAUDE.md"), "policy\n");
    git("add", "CLAUDE.md");
    git("-c", "user.name=test", "-c", "user.email=test@example.com", "commit", "-qm", "fixture");
    git("worktree", "add", "-q", "-b", "fixture-child", worktree);
    NodeFS.mkdirSync(NodePath.join(project, ".bridgecode"));
    NodeFS.writeFileSync(NodePath.join(project, ".bridgecode", "installation.json"), "{}");
    const subfolder = NodePath.join(project, "subfolder");
    NodeFS.mkdirSync(subfolder);
    const delegated = IdAllocator.derive.delegatedTaskThread({
      commandId: CommandId.make("matrix"),
    });
    for (const [cwd, restricted] of [
      [project, true],
      [subfolder, true],
      [worktree, true],
      [plain, false],
    ] as const) {
      const claude = Spine.claudeQueryOptions({
        threadId: delegated,
        cwd,
        delegated: true,
        worktreePath: null,
        sandboxPolicy: undefined,
      });
      assert.strictEqual(
        "settingSources" in claude ? claude.settingSources?.[0] : undefined,
        restricted ? "user" : undefined,
        cwd,
      );
      const codex = CodexAdapterV2.codexThreadRuntimeParams({
        backgroundCompaction: false,
        lateBackgroundCompaction: false,
        mcpToolRefresh: false,
        threadId: delegated,
        mcpSession: undefined,
        runtimePolicy: { runtimeMode: "full-access", interactionMode: "default", cwd },
      });
      assert.strictEqual(codex.config.project_doc_max_bytes, restricted ? 0 : undefined, cwd);
      const root = CodexAdapterV2.codexThreadRuntimeParams({
        backgroundCompaction: false,
        lateBackgroundCompaction: false,
        mcpToolRefresh: false,
        threadId: ThreadId.make("root-matrix"),
        mcpSession: undefined,
        runtimePolicy: { runtimeMode: "full-access", interactionMode: "default", cwd },
      });
      assert.isUndefined(root.config.project_doc_max_bytes, cwd);
    }
  } finally {
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
});

describe.skipIf(!HAS_PACKAGE)("G4.C1 desktop replies", () => {
  it.effect("rejects an edited receipt before accepting it", () =>
    Effect.gen(function* () {
      const p = yield* installed("edited-receipt");
      walkToQuestion(p);
      Spine.bridgecodeRootFor({
        threadId: "edited-root",
        cwd: p.root,
        delegated: false,
        worktreePath: null,
      });
      const id = yield* Spine.signUserReply({
        stateDir: STATE_DIR,
        threadId: "edited-root",
        text: "yes",
      });
      const file = NodePath.join(p.root, "temporary", "demo", "receipts", `${id}.json`);
      const original = NodeFS.readFileSync(file, "utf8");
      NodeFS.writeFileSync(file, original.replace('"yes"', '"no"'));
      p.refused(/no reply the app signed/, "answer", "--q", "1", "yes", "--quote", "yes");
    }),
  );
  it.effect("records a genuine no once", () =>
    Effect.gen(function* () {
      const p = yield* installed("desktop-no");
      walkToQuestion(p);
      Spine.bridgecodeRootFor({
        threadId: "no-root",
        cwd: p.root,
        delegated: false,
        worktreePath: null,
      });
      yield* Spine.signUserReply({ stateDir: STATE_DIR, threadId: "no-root", text: "no" });
      assert.match(p.ok("answer", "--q", "1", "no", "--quote", "no"), /question 1: no/);
      p.refused(/is answered/, "answer", "--q", "1", "no", "--quote", "no");
    }),
  );
});

describe.skipIf(!HAS_PACKAGE)("G5.C2 notice action", () => {
  it.effect("publishes the Engine action for a foreign installation", () =>
    Effect.gen(function* () {
      const lifecycle = yield* Lifecycle.ServerLifecycleEvents;
      const { installer } = yield* sharedInstaller;
      const p = makeProject("foreign notice");
      p.write(".bridgecode/installation.json", JSON.stringify({ version: "4.6.0" }));
      const notice = yield* installer.open({ projectRoot: p.root, autoInstall: true });
      assert.strictEqual(notice.state, "incompatible");
      yield* Lifecycle.publishBridgecodeNotice(lifecycle, p.root, notice);
      const snapshot = yield* lifecycle.snapshot;
      const event = snapshot.events.find(
        (e) => e.type === "bridgecodeInstallNotice" && e.payload.projectRoot === p.root,
      );
      assert.isDefined(event);
      assert.strictEqual(
        event?.type === "bridgecodeInstallNotice" ? event.payload.next : undefined,
        "Open Settings > Engine",
      );
    }).pipe(Effect.provide(Lifecycle.layer)),
  );
});

it.effect.skipIf(!HAS_PACKAGE)("repairs an interrupted install after publishing its notice", () =>
  Effect.gen(function* () {
    const lifecycle = yield* Lifecycle.ServerLifecycleEvents;
    const { installer, payload } = yield* sharedInstaller;
    const p = makeProject("interrupted install repair");
    // Stop the real installer after its first transaction write, leaving its journal.
    const preload = NodePath.join(BASE, "interrupt-install.cjs");
    NodeFS.writeFileSync(
      preload,
      `const fs = require("node:fs/promises");
const rename = fs.rename;
fs.rename = async (...args) => { await rename(...args); process.exit(77); };
require("node:module").syncBuiltinESMExports();
`,
    );
    const interrupted = sh(p.root, process.execPath, [
      "--require",
      preload,
      payload.cli,
      "install",
      "--edition",
      "fusion",
      "--extension",
      "cheapgpt:cheap",
      "--no-hooks",
      "--project",
      p.root,
      "--json",
    ]);
    assert.strictEqual(interrupted.code, 77, interrupted.out);
    const journal = NodePath.join(p.root, ".bridgecode", "transaction.json");
    assert.isTrue(NodeFS.existsSync(journal));
    const entries = (readJsonFile(journal) as { entries: Array<{ path: string }> }).entries;
    assert.isTrue(entries.some((entry) => NodeFS.existsSync(NodePath.join(p.root, entry.path))));

    // Include directories, hidden and ignored files, and exact bytes, including Git data.
    const tree = (dir: string, relative = ""): Array<[string, string]> =>
      NodeFS.readdirSync(dir, { withFileTypes: true })
        .flatMap((entry) => {
          const name = NodePath.join(relative, entry.name);
          const full = NodePath.join(dir, entry.name);
          return entry.isDirectory()
            ? [[name, "directory"] as [string, string], ...tree(full, name)]
            : [[name, NodeFS.readFileSync(full).toString("base64")] as [string, string]];
        })
        .sort(([a], [b]) => a.localeCompare(b));
    const before = tree(p.root);
    const notice = yield* installer.open({ projectRoot: p.root, autoInstall: true });
    yield* Lifecycle.publishBridgecodeNotice(lifecycle, p.root, notice);
    const snapshot = yield* lifecycle.snapshot;
    assert.isTrue(
      snapshot.events.some(
        (event) =>
          event.type === "bridgecodeInstallNotice" &&
          event.payload.projectRoot === p.root &&
          event.payload.state === "interrupted" &&
          event.payload.next === "Open Settings > Engine",
      ),
    );
    assert.deepStrictEqual(tree(p.root), before);

    const repaired = yield* installer.repair({ projectRoot: p.root });
    assert.strictEqual(repaired.state, "ready", repaired.notice);
    assert.isFalse(NodeFS.existsSync(journal));
    const doctor = sh(p.root, process.execPath, [
      payload.cli,
      "doctor",
      "--project",
      p.root,
      "--json",
    ]);
    assert.strictEqual(doctor.code, 0, doctor.out);
    assert.isTrue((readJsonOf(doctor.out) as { ok: boolean }).ok);
  }).pipe(Effect.provide(Lifecycle.layer)),
);

describe.skipIf(!HAS_PACKAGE)("4.6.7 integration", () => {
  it.effect.each(["planner", "reviewer"] as const)("G3.C15 %s retries and replays", (role) =>
    Effect.gen(function* () {
      const p = makeProject("seats");
      const { installer } = yield* sharedInstaller;
      const result = yield* installer.install({
        projectRoot: p.root,
        edition: "fusion",
        extensions: ["cloop:town"],
      });
      assert.strictEqual(result.state, "ready", result.notice);
      p.write("agentic/rubric.md", EMPTY_RUBRIC);
      p.commit("install");
      walkToQuestion(p);
      const root = { threadId: "seat-" + role, projectRoot: p.root, selection: ROOT_SELECTION };
      Spine.bridgecodeRootFor({
        threadId: root.threadId,
        cwd: p.root,
        delegated: false,
        worktreePath: null,
      });
      const t3 = fakeT3();
      const narrow = "Does the new zero-input run prove the boundary?";
      if (role === "reviewer") {
        const state = p.state() as Record<string, unknown>;
        p.write(
          "agentic/tasks/demo/state.json",
          toJson({
            ...state,
            state: "GATE",
            gate: { disputed: { ids: ["G1.C1"], t: "2026-01-01" } },
            runs: [{ t: "2026-01-02", goal: "G1", ids: ["G1.C1"] }],
          }),
        );
      }
      for (const seatKey of ["A", "B"]) {
        for (const requestKey of [seatKey, seatKey + "-retry"]) {
          const input = request(role, requestKey, {
            seatKey,
            ...(role === "reviewer" ? { narrow } : {}),
          });
          const first = yield* t3.dispatch(root, input);
          assert.strictEqual(first.status, "launched", first.reason ?? "");
          const replay = yield* t3.dispatch(root, input);
          assert.strictEqual(replay.childThreadId, first.childThreadId);
          const packet = NodeFS.readFileSync(
            NodePath.join(p.root, "temporary/demo/runs", first.call, "packet.md"),
            "utf8",
          );
          assert.include(packet, input.assignment);
          if (role === "reviewer") assert.include(packet, narrow);
        }
        assert.strictEqual(callsWithKey(p, seatKey), 2);
      }
      assert.strictEqual(t3.children.size, 4);
      assert.lengthOf(t3.launches, 4);
    }),
  );
  it.effect.each(["DONE", "STOPPED"])("G12.C3 %s signed report", (state) =>
    Effect.gen(function* () {
      const p = yield* installed("issue");
      const threadId = "report-" + state;
      Spine.bridgecodeRootFor({ threadId, cwd: p.root, delegated: false, worktreePath: null });
      const sign = (text: string) => Spine.signUserReply({ stateDir: STATE_DIR, threadId, text });
      p.ok("init", "KNOWN_SOLUTION", "demo", "page title");
      p.ok(
        "debug",
        "record",
        "--symptom",
        "status kept naming a closed goal after amend",
        "--reproduce",
        "amend G1.C1 then status",
        "--cause",
        "the engine's goal cache is not reset by amend",
        "--where",
        "method",
        "--scope",
        "universal",
        "--fixed",
        "no",
        "--test",
        "no",
      );
      p.write("agentic/tasks/demo/state.json", toJson({ ...(p.state() as object), state }));
      assert.strictEqual(p.git("checkout", "-q", "main").code, 0);
      const n = Number(p.ok("issue", "draft").match(/#(\d+) \[method record\]/u)?.[1]);
      const f = {
        transferable: true,
        judgment: "any project that amends a criterion meets it",
        title: "status names a goal amend closed",
        goal: "status lists the goals due after an amend",
        evidence: [n],
        sequence: [
          {
            action: "amend a criterion, then run status",
            expected: "the amended goal is due",
            observed: "the old goal stays listed",
          },
        ],
        cause: {
          supported: "amend does not reset the goal cache",
          evidence: [n],
          uncertainty: "whether recipe changes share it",
        },
        remedy: {
          change: "rerun status after a fresh run",
          proof: "the list matched after the rerun",
        },
        condition: "any amend of a criterion with a recipe",
        regression: {
          check: "amend then status lists the amended goal",
          before: "the old goal",
          after: "the amended goal",
        },
        attribution: {
          owner: "asked for the report",
          agents: "recorded the failure during the work",
        },
      };

      p.write("temporary/demo/finding.json", toJson(f));
      p.ok("issue", "draft", "--file", "temporary/demo/finding.json");
      const sink = "temporary/issue-sink.mjs";
      NodeFS.copyFileSync(
        issueSink ?? NodePath.join(PACKAGE_ROOT, "test/fixtures/issue-sink.mjs"),
        NodePath.join(p.root, sink),
      );
      const issues = NodePath.join(p.root, "sink-out/issues");
      const list = () => (NodeFS.existsSync(issues) ? NodeFS.readdirSync(issues) : []);
      p.ok("issue", "preview");
      assert.deepStrictEqual(list(), []);
      p.write(
        ".bridgecode/report-sink.json",
        toJson({
          command: [
            "node",
            sink,
            "submit",
            "--sink",
            "sink-out",
            "--consent",
            "temporary/report-consent.json",
          ],
          preview: ["node", sink, "preview"],
        }),
      );
      p.ok("issue", "preview");
      assert.strictEqual(p.engine(["turn"], "unsigned").code, 0);
      for (const action of ["consent", "decline"])
        p.refused(/not signed/, "issue", action, "--quote", "unsigned");
      assert.isNotNull(yield* sign("yes"));
      assert.isNotNull(yield* sign("decline"));
      p.refused(/latest turn/, "issue", "consent", "--quote", "yes");
      p.ok("issue", "decline", "--quote", "decline");
      assert.deepStrictEqual(list(), []);
      yield* sign("preview again");
      p.ok("issue", "preview", "--request", "preview again");
      const file = field(field(p.state(), "issue"), "file");
      const bytes = NodeFS.readFileSync(NodePath.join(p.root, String(file)));
      const digest = yield* sign("yes, send it");
      assert.isTrue(
        NodeFS.existsSync(NodePath.join(p.root, "temporary/demo/receipts", digest + ".json")),
      );
      p.ok("issue", "consent", "--quote", "yes, send it");
      p.ok("issue", "submit");
      p.refused(/already submitted/, "issue", "submit");
      assert.deepStrictEqual(list(), ["001.json", "001.md"]);
      assert.deepStrictEqual(NodeFS.readFileSync(NodePath.join(issues, "001.md")), bytes);
    }),
  );
});
