// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-json-in-effect -- the engine, its checkouts, receipts and installs are local files and processes.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type { HookCallback } from "@anthropic-ai/claude-agent-sdk";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { type ServerProvider } from "@t3tools/contracts/server";
import type { ProviderAdapterEvent } from "@t3tools/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import {
  APP_PACKAGE_VERSION,
  APP_VERSION_PATTERN,
  PINNED_VERSION,
  buildAppPackageSync,
  type AppPackage,
} from "./appPackage.ts";
import {
  adaptMessage,
  HARNESS_NOTE,
  harnessState,
  retireHarnessNote,
  startHarnessNote,
} from "./customHarness.ts";
type BridgecodeProviderFamily = "codex" | "claudeAgent";
const providerFamilyOf = (model: string): BridgecodeProviderFamily =>
  /^gpt-/i.test(model) ? "codex" : "claudeAgent";

// ── Roles and tools ──

const ROLES = [
  "planner",
  "reviewer",
  "loop-breaker",
  "explorer",
  "builder-dynamic",
  "builder-mechanical",
] as const;
export type BridgecodeRole = (typeof ROLES)[number];
const READ_ONLY_ROLES: ReadonlySet<string> = new Set(["reviewer", "planner"]);

export const DISPATCH_TOOL = "bridgecode_dispatch";
/** T3 tools that read, wait or report and start no work: all a read-only Claude child may call. */
export const READ_ONLY_T3_TOOLS: ReadonlyArray<string> = [
  "orchestrator_capabilities",
  "list_scheduled_tasks",
  "t3_background_wait",
  "t3_thread_list",
  "t3_thread_wait",
  "t3_worktree_status",
  "t3_worktree_list",
  "t3_project_list",
  "t3_project_read",
  "t3_thread_search",
  "t3_preview_list",
  "t3_environment_read",
  "t3_environment_links",
  "t3_theme_read",
  "html_preview",
  "html_render",
  "send_to_user",
  "t3_submit_output",
];
/**
 * The only T3 tools a Bridgecode root keeps. Its calls start through `bridgecode_dispatch`, so
 * every other launcher, including any T3 adds later, is refused by default.
 */
const ROOT_T3_TOOLS: ReadonlySet<string> = new Set([
  DISPATCH_TOOL,
  "delegate_task",
  "task_status",
  "task_cancel",
  "t3_thread_read",
  "tool_search",
  "tool_call",
  ...READ_ONLY_T3_TOOLS,
]);
/**
 * The T3 tools a reviewer or planner keeps on every provider: those that start no work, and the
 * deferred-tool proxy, which checks the tool it invokes against this same set.
 */
const READ_ONLY_CHILD_T3_TOOLS: ReadonlySet<string> = new Set([
  "tool_search",
  "tool_call",
  ...READ_ONLY_T3_TOOLS,
]);
const CLAUDE_NATIVE_SUBAGENT_TOOLS: ReadonlyArray<string> = ["Agent", "Task"];
const MCP_SERVER_NAME = "t3-code";

export class BridgecodeRefusal extends Schema.TaggedError<BridgecodeRefusal>()(
  "BridgecodeRefusal",
  { reason: Schema.String },
) {
  override get message(): string {
    return this.reason;
  }
}

const refuse = (reason: string) => Effect.fail(new BridgecodeRefusal({ reason }));

// ── Files ──

const readText = (file: string): string | null => {
  try {
    return NodeFS.readFileSync(file, "utf8");
  } catch {
    return null;
  }
};

const readJson = <A>(decode: (input: unknown) => A, file: string): A | null => {
  const text = readText(file);
  if (text === null) return null;
  try {
    return decode(JSON.parse(text));
  } catch {
    return null;
  }
};

/** Whole-file replace, so a crash leaves the old or the new file, never half of one. */
const writeAtomic = (file: string, text: string) => {
  NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${NodeCrypto.randomBytes(4).toString("hex")}.tmp`;
  NodeFS.writeFileSync(temp, text);
  NodeFS.renameSync(temp, file);
};

/** Plain data the app wrote itself, so serialising it cannot fail. */
const writeJsonFile = (file: string, value: unknown) =>
  writeAtomic(file, `${JSON.stringify(value, null, 2)}\n`);

const realPath = (file: string): string | null => {
  try {
    return NodeFS.realpathSync.native(file);
  } catch {
    return null;
  }
};

const samePath = (a: string, b: string) =>
  NodePath.relative(a, b) === "" || a.toLowerCase() === b.toLowerCase();

// ── Processes ──

interface ProcessResult {
  readonly status: number;
  readonly stdout: string;
  readonly stderr: string;
}

const runProcess = (file: string, args: ReadonlyArray<string>, cwd: string, input?: string) =>
  Effect.callback<ProcessResult>((resume) => {
    const child = NodeChildProcess.execFile(
      file,
      [...args],
      {
        cwd,
        encoding: "utf8",
        windowsHide: true,
        maxBuffer: 16 * 1024 * 1024,
        // The server may run inside Electron, whose executable is not a plain Node.
        env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
      },
      (error, stdout, stderr) => {
        const code = error === null ? 0 : typeof error.code === "number" ? error.code : 1;
        // A spawn failure (no such program) has a string code; it is a failed run all the same.
        resume(Effect.succeed({ status: code, stdout, stderr }));
      },
    );
    if (input !== undefined) child.stdin?.end(input);
    return Effect.sync(() => {
      child.kill();
    });
  });

const git = (cwd: string, ...args: ReadonlyArray<string>) => runProcess("git", args, cwd);

/** Runs the project's bundled engine; its refusals come back as the engine wrote them. */
const runEngine = Effect.fn("BridgecodeSpine.runEngine")(function* (
  projectRoot: string,
  args: ReadonlyArray<string>,
) {
  return yield* runProcess(
    process.execPath,
    [NodePath.join(projectRoot, ".bridgecode", "engine", "engine.mjs"), ...args],
    projectRoot,
  );
});

// The app's installation in a project

const RECEIPT_PUBLIC_KEY = ".bridgecode/receipt-key.pem";
const installedVersion = (root: string): string | null => {
  try {
    const value: unknown = JSON.parse(
      NodeFS.readFileSync(NodePath.join(root, ".bridgecode/installation.json"), "utf8"),
    );
    return typeof value === "object" &&
      value !== null &&
      "version" in value &&
      typeof value.version === "string"
      ? value.version
      : null;
  } catch {
    return null;
  }
};

// Roots: the thread a Bridgecode task is run from

export const isBridgecodeProject = (cwd: string): boolean => installedVersion(cwd) !== null;

/** An installation in this directory, its ancestors, or the repository's main checkout. */
export function belongsToBridgecodeProject(cwd: string | null | undefined): boolean {
  if (cwd == null) return false;
  for (let dir = NodePath.resolve(cwd); ; dir = NodePath.dirname(dir)) {
    if (NodeFS.existsSync(NodePath.join(dir, ".bridgecode", "installation.json"))) return true;
    if (NodePath.dirname(dir) === dir) break;
  }
  const common = NodeChildProcess.spawnSync(
    "git",
    ["rev-parse", "--path-format=absolute", "--git-common-dir"],
    {
      cwd,
      encoding: "utf8",
      windowsHide: true,
    },
  );
  if (common.status !== 0) return false;
  const gitDir = common.stdout.trim();
  return (
    NodePath.basename(gitDir).toLowerCase() === ".git" &&
    NodeFS.existsSync(NodePath.join(NodePath.dirname(gitDir), ".bridgecode", "installation.json"))
  );
}

const roots = new Map<string, string>();
let nodeShimDir: string | undefined;
/** The app's Node launcher, last on the PATH: the machine's own Node wins wherever it exists. */
let nodeFallbackDir: string | undefined;
export function bridgecodeEnvironment(
  environment: NodeJS.ProcessEnv,
  input: Parameters<typeof bridgecodeRootFor>[0],
): NodeJS.ProcessEnv {
  if (
    nodeShimDir === undefined ||
    (bridgecodeRootFor(input) === null &&
      childRunOf(input.threadId, input.cwd) === null &&
      !(input.delegated && belongsToBridgecodeProject(input.cwd)))
  )
    return environment;
  return {
    ...environment,
    PATH: [nodeShimDir, environment.PATH ?? environment.Path ?? "", nodeFallbackDir ?? ""].join(
      NodePath.delimiter,
    ),
  };
}
/** Reviewer and planner threads, bound when their turn's policy is read from their call's journal. */
const readOnlyChildren = new Set<string>();

/** The project root of a Bridgecode root thread, recorded when its session opens. */
export const rootProject = (threadId: string): string | undefined => roots.get(threadId);

/**
 * A root is a top-level thread working in the project's own checkout of an enabled app
 * installation. Delegated threads and threads in other checkouts keep T3's tools.
 */
export function bridgecodeRootFor(input: {
  readonly threadId: string;
  readonly cwd: string | null;
  readonly delegated: boolean;
  readonly worktreePath: string | null;
}): { readonly projectRoot: string } | null {
  if (input.delegated || input.worktreePath !== null || input.cwd === null) {
    roots.delete(input.threadId);
    return null;
  }
  const version = installedVersion(input.cwd);
  if (version === null || !APP_VERSION_PATTERN.test(version)) {
    roots.delete(input.threadId);
    return null;
  }
  roots.set(input.threadId, input.cwd);
  return { projectRoot: input.cwd };
}

/**
 * Claude query options for Bridgecode sessions. A root gets the app policy and no provider-native
 * subagents (its T3 tools are narrowed by the MCP server); a child gets the guard of the sandbox
 * its turn runs under.
 */
export function claudeQueryOptions(
  input: Parameters<typeof bridgecodeRootFor>[0] & { readonly sandboxPolicy: unknown },
):
  | {
      readonly bridgecodeRoot: true;
      readonly settingSources: readonly ["user", "project"];
      readonly preToolUse: HookCallback;
      readonly disallowedTools: ReadonlyArray<string>;
    }
  | { readonly preToolUse: HookCallback; readonly settingSources: readonly ["user"] }
  | { readonly settingSources: readonly ["user"] }
  | Record<string, never> {
  const root = bridgecodeRootFor(input);
  if (root !== null)
    return {
      bridgecodeRoot: true,
      settingSources: ["user", "project"],
      preToolUse: claudeChildGuard(null, input.cwd!),
      disallowedTools: CLAUDE_NATIVE_SUBAGENT_TOOLS,
    };
  if (input.cwd === null) return {};
  if (
    input.delegated &&
    childRunOf(input.threadId, input.cwd) === null &&
    belongsToBridgecodeProject(input.cwd)
  )
    return { settingSources: ["user"], preToolUse: claudeChildGuard(null, input.cwd) };
  if (childRunOf(input.threadId, input.cwd) === null) {
    return installedVersion(input.cwd) === null
      ? {}
      : input.delegated
        ? { settingSources: ["user"], preToolUse: claudeChildGuard(null, input.cwd) }
        : { settingSources: ["user"] };
  }
  return {
    preToolUse: claudeChildGuard(appliedSandbox(input.sandboxPolicy), input.cwd),
    settingSources: ["user"],
  };
}

/**
 * Whether a T3 MCP tool is listed and callable for this thread, on any provider: a root dispatches
 * and reads, a reviewer or planner only reads, and other threads keep T3's tools.
 */
export function toolAllowed(threadId: string | undefined, tool: string): boolean {
  if (threadId !== undefined && roots.has(threadId)) return ROOT_T3_TOOLS.has(tool);
  if (threadId !== undefined && readOnlyChildren.has(threadId))
    return READ_ONLY_CHILD_T3_TOOLS.has(tool);
  return tool !== DISPATCH_TOOL;
}

// ── Profile ──

export interface CatalogModel {
  readonly id: string;
  readonly names: ReadonlyArray<string>;
  readonly effort?: {
    readonly optionId: string;
    readonly values: ReadonlyArray<string>;
    readonly defaultValue?: string | undefined;
  };
}
export interface CatalogInstance {
  readonly instanceId: string;
  readonly driver: string;
  readonly signedIn: boolean;
  readonly models: ReadonlyArray<CatalogModel>;
}

export const catalogFromProviders = (
  providers: ReadonlyArray<ServerProvider>,
): ReadonlyArray<CatalogInstance> =>
  providers.map((provider) => ({
    instanceId: provider.instanceId,
    driver: provider.driver,
    signedIn:
      provider.enabled &&
      provider.installed &&
      provider.auth.status === "authenticated" &&
      (provider.status === "ready" || provider.status === "warning"),
    models: provider.models.map((model) => {
      const descriptor = model.capabilities?.optionDescriptors?.find(
        (d) =>
          d.type === "select" &&
          (d.id === "effort" || d.id === "reasoningEffort" || d.role === "reasoning"),
      );
      return {
        id: model.slug,
        names: [
          model.slug,
          model.name,
          ...(model.shortName ? [model.shortName] : []),
          ...(model.aliases ?? []),
        ],
        ...(descriptor?.type === "select"
          ? {
              effort: {
                optionId: descriptor.id,
                values: descriptor.options.map((o) => o.id),
                defaultValue: descriptor.options.find((o) => o.isDefault)?.id,
              },
            }
          : {}),
      };
    }),
  }));

/** The engine's model normalisation: "Opus 5.5" and "claude-opus-5-5" are one model. */
const normModel = (model: string) =>
  model
    .toLowerCase()
    .replace(/^claude-/u, "")
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-|-$/gu, "");

const DRIVER_OF: Record<BridgecodeProviderFamily, string> = {
  codex: "codex",
  claudeAgent: "claudeAgent",
};

export interface RootSelection {
  readonly instanceId: string;
  readonly model: string;
  readonly effort: string | undefined;
}

const ProfileSnapshot = Schema.Struct({
  root: Schema.Struct({
    instanceId: Schema.String,
    model: Schema.String,
    effort: Schema.NullOr(Schema.String),
  }),
  instances: Schema.Record(Schema.String, Schema.String),
});
export type ProfileSnapshot = typeof ProfileSnapshot.Type;
const decodeProfileSnapshot = Schema.decodeUnknownSync(ProfileSnapshot);

/** Binds each provider family to one signed-in instance once per task; later dispatches reuse it. */
export function profileSnapshot(input: {
  readonly taskDir: string;
  readonly root: RootSelection;
  readonly catalog: ReadonlyArray<CatalogInstance>;
}): ProfileSnapshot {
  const file = NodePath.join(input.taskDir, "profile-snapshot.json");
  const existing = readJson(decodeProfileSnapshot, file);
  if (existing !== null) return existing;
  const rootDriver = input.catalog.find((i) => i.instanceId === input.root.instanceId)?.driver;
  const instances: Record<string, string> = {};
  for (const family of Object.keys(DRIVER_OF) as Array<BridgecodeProviderFamily>) {
    const driver = DRIVER_OF[family];
    const pick =
      rootDriver === driver
        ? input.root.instanceId
        : input.catalog.find((i) => i.driver === driver && i.signedIn)?.instanceId;
    if (pick !== undefined) instances[family] = pick;
  }
  const snapshot: ProfileSnapshot = {
    root: {
      instanceId: input.root.instanceId,
      model: input.root.model,
      effort: input.root.effort ?? null,
    },
    instances,
  };
  NodeFS.mkdirSync(input.taskDir, { recursive: true });
  try {
    NodeFS.writeFileSync(file, `${JSON.stringify(snapshot, null, 2)}\n`, { flag: "wx" });
    return snapshot;
  } catch {
    return readJson(decodeProfileSnapshot, file) ?? snapshot;
  }
}

export interface ResolvedTarget {
  readonly family: BridgecodeProviderFamily | "root";
  readonly instanceId: string;
  readonly driver: string;
  readonly model: string;
  readonly effort: string;
  readonly effortOptionId: string;
}

/**
 * The provider, model and effort a call runs on: the engine's row through the task's snapshot,
 * or the root's own selection for a role without a row. Only advertised values pass.
 */
export const resolveTarget = Effect.fn("BridgecodeSpine.resolveTarget")(function* (input: {
  readonly row: { readonly model: string; readonly effort: string };
  readonly snapshot: ProfileSnapshot;
  readonly catalog: ReadonlyArray<CatalogInstance>;
}) {
  const fromRoot = input.row.model === "root";
  const family = fromRoot ? "root" : providerFamilyOf(input.row.model);
  const instanceId = fromRoot ? input.snapshot.root.instanceId : input.snapshot.instances[family];
  if (instanceId === undefined)
    return yield* refuse(
      `no signed-in ${family === "codex" ? "Codex" : "Claude"} instance was bound when this task started, so ${input.row.model} cannot run; sign in to one and start a new task`,
    );
  const instance = input.catalog.find((i) => i.instanceId === instanceId);
  if (instance === undefined || !instance.signedIn)
    return yield* refuse(`the task's ${family} instance ${instanceId} is not signed in`);
  const wantedModel = fromRoot ? input.snapshot.root.model : input.row.model;
  const model = instance.models.find((m) =>
    m.names.some((name) => normModel(name) === normModel(wantedModel)),
  );
  if (model === undefined)
    return yield* refuse(
      `${instanceId} does not advertise the model ${wantedModel}; it advertises ${instance.models.map((m) => m.id).join(", ") || "no models"}`,
    );
  // A model without effort levels advertises only "no effort": the root runs it without one, and a
  // row naming an effort for it is refused like any other unadvertised effort, never dropped.
  const wantedEffort = !fromRoot
    ? input.row.effort
    : model.effort === undefined
      ? ""
      : (input.snapshot.root.effort ?? model.effort.defaultValue ?? "");
  if (!(model.effort?.values ?? [""]).includes(wantedEffort))
    return yield* refuse(
      `${model.id} on ${instanceId} does not advertise the effort ${wantedEffort || "(none)"}; it advertises ${model.effort?.values.join(", ") || "no effort levels"}`,
    );
  return {
    family,
    instanceId,
    driver: instance.driver,
    model: model.id,
    effort: wantedEffort,
    effortOptionId: model.effort?.optionId ?? "",
  } satisfies ResolvedTarget;
});

/** The T3 target a resolved call launches on: its instance, model and effort, nothing else. */
export const targetSelection = (target: ResolvedTarget) => ({
  providerInstanceId: ProviderInstanceId.make(target.instanceId),
  model: target.model,
  options: target.effortOptionId ? [{ id: target.effortOptionId, value: target.effort }] : [],
});

/** The root's own instance, model and effort, read from its T3 model selection. */
export const rootSelectionOf = (selection: {
  readonly instanceId: string;
  readonly model: string;
  readonly options?: ReadonlyArray<{ readonly id: string; readonly value: unknown }> | undefined;
}): RootSelection => {
  const effort = selection.options?.find(
    (o) => o.id === "effort" || o.id === "reasoningEffort",
  )?.value;
  return {
    instanceId: selection.instanceId,
    model: selection.model,
    effort: typeof effort === "string" ? effort : undefined,
  };
};

// ── Checkouts and role sandboxes ──

export interface Checkout {
  readonly worktree: string;
  readonly gitDir: string;
  readonly commonDir: string;
}

/**
 * The engine's checkout, at its real path, in this project's repository: the project's own checkout
 * for an ordinary call, wherever the root has taken it, or an independent call's worktree at the
 * call's commit.
 */
export const validateCheckout = Effect.fn("BridgecodeSpine.validateCheckout")(function* (input: {
  readonly worktree: string;
  readonly projectRoot: string;
  readonly commit: string;
}) {
  const worktree = realPath(input.worktree);
  if (worktree === null) return yield* refuse(`the call's checkout ${input.worktree} is missing`);
  const top = yield* git(worktree, "rev-parse", "--show-toplevel");
  const topPath = top.status === 0 ? realPath(top.stdout.trim()) : null;
  if (topPath === null || !samePath(topPath, worktree))
    return yield* refuse(`${worktree} is not the root of a Git checkout`);
  const common = yield* git(worktree, "rev-parse", "--path-format=absolute", "--git-common-dir");
  const projectCommon = yield* git(
    input.projectRoot,
    "rev-parse",
    "--path-format=absolute",
    "--git-common-dir",
  );
  const commonDir = common.status === 0 ? realPath(common.stdout.trim()) : null;
  const projectCommonDir =
    projectCommon.status === 0 ? realPath(projectCommon.stdout.trim()) : null;
  if (commonDir === null || projectCommonDir === null || !samePath(commonDir, projectCommonDir))
    return yield* refuse(`${worktree} is not a checkout of this project's repository`);
  const project = realPath(input.projectRoot);
  const head = yield* git(worktree, "rev-parse", "HEAD");
  if (project !== null && samePath(project, worktree)) {
    if (head.status !== 0) return yield* refuse(`${worktree} has no commit`);
  } else if (head.status !== 0 || head.stdout.trim() !== input.commit)
    return yield* refuse(
      `${worktree} is at ${head.stdout.trim().slice(0, 7) || "no commit"}, not the call's commit ${input.commit.slice(0, 7)}`,
    );
  const gitDirOut = yield* git(worktree, "rev-parse", "--path-format=absolute", "--git-dir");
  const gitDir = gitDirOut.status === 0 ? realPath(gitDirOut.stdout.trim()) : null;
  if (gitDir === null) return yield* refuse(`${worktree} has no Git directory`);
  return { worktree, gitDir, commonDir } satisfies Checkout;
});

const ChildSandbox = Schema.Union([
  Schema.Struct({ type: Schema.Literal("readOnly") }),
  Schema.Struct({
    type: Schema.Literal("workspaceWrite"),
    writableRoots: Schema.Array(Schema.String),
  }),
]);
export type ChildSandbox = typeof ChildSandbox.Type;

const RoleSandbox = Schema.Struct({
  interactionMode: Schema.Literals(["default", "plan"]),
  sandbox: ChildSandbox,
});
export type RoleSandbox = typeof RoleSandbox.Type;

const READ_ONLY: ChildSandbox = { type: "readOnly" };

/**
 * A reviewer judges by running probes, and the engine voids an in-place reviewer call whose
 * project checkout changed while it ran, so on Claude it keeps Claude's shell: no Plan mode (which runs no command) and
 * no T3 read-only tool list. Its file-writing tools stay refused by the guard.
 */
const keepsClaudeShell = (role: string | undefined) => role === "reviewer";

/** Reviewers and planners write nowhere; the others write only their checkout and its Git dirs. */
export const roleSandbox = Effect.fn("BridgecodeSpine.roleSandbox")(function* (input: {
  readonly role: string;
  readonly driver: string;
  readonly checkout: Checkout;
}) {
  if (READ_ONLY_ROLES.has(input.role)) {
    if (input.driver !== "codex" && input.driver !== "claudeAgent")
      return yield* refuse(
        `${input.driver} cannot enforce read-only for a ${input.role}; assign the role to Codex or Claude`,
      );
    return {
      interactionMode:
        input.driver === "claudeAgent" && keepsClaudeShell(input.role) ? "default" : "plan",
      sandbox: READ_ONLY,
    } satisfies RoleSandbox;
  }
  return {
    interactionMode: "default",
    sandbox: {
      type: "workspaceWrite",
      writableRoots: [input.checkout.worktree, input.checkout.gitDir, input.checkout.commonDir],
    },
  } satisfies RoleSandbox;
});

/** Codex asks no one to widen a child's sandbox: a command that needs more fails. */
const CODEX_NO_ESCALATION = {
  granular: {
    mcp_elicitations: true,
    request_permissions: false,
    rules: false,
    sandbox_approval: false,
    skill_approval: false,
  },
};

/**
 * The sandbox one turn of a child runs under: its role's, met with the one T3 gives the child's
 * runtime mode, which T3 keeps at or below the parent's. Approval-required writers retain their
 * roots and the parent's approval policy.
 */
export const effectiveSandbox = (role: ChildSandbox, _runtimeMode: string): ChildSandbox => role;

/** The provider policy for a sandbox: Codex's own sandbox, or the Claude kinds T3 maps to tools. */
export function providerSandboxPolicy(
  sandbox: ChildSandbox,
  driver: string | undefined,
  runtimeMode?: string,
  role?: string,
) {
  if (driver === "claudeAgent") {
    if (sandbox.type !== "readOnly") return { sandboxPolicy: sandbox };
    // T3's Claude read-only kind offers only Read, Glob and Grep; a reviewer keeps T3's tools for
    // its runtime mode, and its guard (read-only, from the missing policy) still refuses edits.
    if (keepsClaudeShell(role)) return {};
    // Reads anywhere, so the packet beside the checkout needs no approval.
    return { sandboxPolicy: { type: "readOnly", access: { type: "fullAccess" } } };
  }
  return {
    sandboxPolicy:
      sandbox.type === "readOnly"
        ? sandbox
        : {
            type: "workspaceWrite",
            writableRoots: sandbox.writableRoots,
            // Codex otherwise also lets a workspace writer write the temp directories.
            excludeTmpdirEnvVar: true,
            excludeSlashTmp: true,
          },
    ...(driver === "codex" && runtimeMode !== "approval-required"
      ? { approvalPolicy: CODEX_NO_ESCALATION }
      : {}),
  };
}

/** The sandbox a policy built by `providerSandboxPolicy` carries; anything else is read-only. */
function appliedSandbox(sandboxPolicy: unknown): ChildSandbox {
  const roots = field(sandboxPolicy, "writableRoots");
  return field(sandboxPolicy, "type") === "workspaceWrite" && Array.isArray(roots)
    ? { type: "workspaceWrite", writableRoots: roots.filter((r) => typeof r === "string") }
    : READ_ONLY;
}

/** Whether `target`, resolved from `cwd` through any links, lies inside one of `roots`. */
export function insideRoots(cwd: string, target: string, roots: ReadonlyArray<string>): boolean {
  let existing = NodePath.resolve(cwd, target);
  const rest: Array<string> = [];
  let real = realPath(existing);
  while (real === null) {
    const parent = NodePath.dirname(existing);
    if (parent === existing) return false;
    rest.unshift(NodePath.basename(existing));
    existing = parent;
    real = realPath(existing);
  }
  const resolved = NodePath.join(real, ...rest);
  return roots.some((root) => {
    const relative = NodePath.relative(realPath(root) ?? root, resolved);
    return (
      relative === "" ||
      (!NodePath.isAbsolute(relative) && relative.split(NodePath.sep)[0] !== "..")
    );
  });
}

/** A read-only child's tools: reads, a reviewer's shell, and T3 tools that start no work. */
const CLAUDE_READ_ONLY_TOOLS: ReadonlySet<string> = new Set([
  "Read",
  "Glob",
  "Grep",
  "Bash",
  ...READ_ONLY_T3_TOOLS.map((tool) => `mcp__${MCP_SERVER_NAME}__${tool}`),
]);
const CLAUDE_FILE_WRITE_TOOLS: Readonly<Record<string, string>> = {
  Write: "file_path",
  Edit: "file_path",
  MultiEdit: "file_path",
  NotebookEdit: "notebook_path",
};

/**
 * Why a Claude child may not use a tool, or null. A read-only child reads, runs shell commands
 * (T3 offers a planner none) and waits, and edits no file; a writer edits files only inside its
 * writable roots. Shell commands are not confined here: Claude Code has no OS sandbox on Windows,
 * so the engine's tree snapshot voids an in-place reviewer call that changed the project checkout.
 */
function claudeToolRefusal(input: {
  readonly sandbox: ChildSandbox;
  readonly cwd: string;
  readonly tool: string;
  readonly toolInput: unknown;
}): string | null {
  if (input.sandbox.type === "readOnly")
    return CLAUDE_READ_ONLY_TOOLS.has(input.tool)
      ? null
      : `This Bridgecode call is read-only: ${input.tool} is not available to it.`;
  const pathField = CLAUDE_FILE_WRITE_TOOLS[input.tool];
  if (pathField === undefined) return null;
  const target = str(field(input.toolInput, pathField));
  if (target !== undefined && insideRoots(input.cwd, target, input.sandbox.writableRoots))
    return null;
  return `This Bridgecode call writes only inside ${input.sandbox.writableRoots.join(", ")}; ${target ?? "this path"} is outside them.`;
}

/** Refuse shell launches while allowing ordinary commands that only mention agent names. */
export function agentShellRefusal(command: string, cwd: string): string | null {
  const launch =
    /(?:^|[;&|\n]|\s(?:\/c|-c|-command|-e)\s+)[\s"']*(?:(?:call|start-process)\s+|&\s*)?(?:"[^"\n]*[\\/]|'[^'\n]*[\\/]|[^\s"';&|]*[\\/])?(?:codex|claude)(?:\.[a-z0-9]+)?(?=\s|["';&|]|$)/i;
  const engineCall =
    /(?:^|[;&|\n])\s*(?:call\s+|&\s*)?(?:"[^"]*[\\/])?node(?:\.exe)?"?\s+["']?[^"'\n]*?\.bridgecode[\\/]engine[\\/]engine\.mjs["']?\s+(?:--[\w-]+(?:[=\s]+[^\s;&|]+)?\s+)*call(?=\s|[;&|]|$)/i;
  const packageRunner =
    /(?:^|[;&|\n]|\s(?:\/c|-c|-command|-e)\s+)[\s"']*(?:npx(?:\.cmd)?|bunx(?:\.cmd)?|npm(?:\.cmd)?\s+(?:exec|x)|pnpm(?:\.cmd)?\s+(?:dlx|exec)|yarn(?:\.cmd)?\s+dlx)(?=\s)[^;&|\n]*?(?:@openai\/codex|@anthropic-ai\/claude-code|[\s"'](?:codex|claude)(?:\.[a-z0-9]+)?)(?:@[^\s"';&|]+)?(?=\s|["';&|]|$)/i;
  const engineRun =
    /(?:^|[;&|\n])\s*node(?:\.exe)?\s+["']?\S*\.bridgecode[\\/]engine[\\/]engine\.mjs["']?\s+run\s+--e2e\s+--\s+([^\n]*)/i.exec(
      command,
    );
  let text = engineRun?.[1] === undefined ? command : command + "\n" + engineRun[1];
  const script =
    /^\s*(?:node|python(?:3)?|ruby|deno|bash|pwsh|powershell)(?:\.exe)?\s+(?:-file\s+)?(?:["']([^"']+)["']|([^\s]+))/i.exec(
      command.replace(/^(\s*)sh(?=\s)/i, "$1bash"),
    );
  const name = script?.[1] ?? script?.[2];
  const source =
    name !== undefined && !name.startsWith("-")
      ? (readText(NodePath.resolve(cwd, name)) ?? "")
      : "";
  const programText = text + "\n" + source;
  if (/^\s*(?:bash|sh|pwsh|powershell)(?:\.exe)?\s/i.test(command)) text += "\n" + source;
  const programLaunch =
    /\b(?:spawn|spawnSync|exec|execSync|execFile|execFileSync|run|Popen|system)\s*\(\s*\[?\s*["'\x60](?:[^"'\x60]*[\\/])?(?:(?:codex|claude)(?:\.exe|\.cmd|\.bat)?|npx(?:\.cmd)?\s+@(?:openai\/codex|anthropic-ai\/claude-code))(?:\s|["'\x60])/i;
  return engineCall.test(command) ||
    packageRunner.test(text) ||
    launch.test(text) ||
    programLaunch.test(programText)
    ? DELEGATION_GUIDANCE
    : null;
}

function claudeChildGuard(sandbox: ChildSandbox | null, cwd: string): HookCallback {
  return (hookInput) => {
    const reason =
      hookInput.hook_event_name === "PreToolUse"
        ? ((["Bash", "PowerShell"].includes(hookInput.tool_name)
            ? agentShellRefusal(str(field(hookInput.tool_input, "command")) ?? "", cwd)
            : null) ??
          (sandbox === null
            ? null
            : claudeToolRefusal({
                sandbox,
                cwd,
                tool: hookInput.tool_name,
                toolInput: hookInput.tool_input,
              })))
        : null;
    return Promise.resolve(
      reason === null
        ? {}
        : {
            hookSpecificOutput: {
              hookEventName: "PreToolUse" as const,
              permissionDecision: "deny" as const,
              permissionDecisionReason: reason,
            },
          },
    );
  };
}

// ── The dispatch journal ──

const Journal = Schema.Struct({
  call: Schema.String,
  role: Schema.String,
  requestKey: Schema.String,
  commit: Schema.String,
  worktree: Schema.String,
  phase: Schema.Literals(["intent", "launched", "acknowledged"]),
  requested: Schema.Struct({
    instance: Schema.String,
    model: Schema.String,
    effort: Schema.String,
  }),
  sandbox: RoleSandbox,
  child: Schema.optional(Schema.String),
  held: Schema.optional(Schema.String),
});
export type Journal = typeof Journal.Type;
const decodeJournal = Schema.decodeUnknownSync(Journal);

const journalFile = (runDir: string) => NodePath.join(runDir, "dispatch.json");
export const readJournal = (runDir: string): Journal | null =>
  readJson(decodeJournal, journalFile(runDir));
const writeJournal = (runDir: string, journal: Journal) =>
  writeAtomic(journalFile(runDir), `${JSON.stringify(journal, null, 2)}\n`);

/** Child thread → its call's run directory: set at launch and by every lookup that finds one. */
const childRuns = new Map<string, string>();
/** Threads a lookup found to be no child; cleared whenever a launch records a new child. */
const notChildren = new Set<string>();

function journalRunDirs(dir: string): ReadonlyArray<string> {
  const runs = (base: string) => {
    try {
      return NodeFS.readdirSync(base, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => NodePath.join(base, entry.name));
    } catch {
      return [];
    }
  };
  return [
    ...runs(NodePath.join(dir, "runs")),
    ...runs(NodePath.join(dir, "temporary")).flatMap((task) => runs(NodePath.join(task, "runs"))),
  ];
}

/**
 * The run directory of the call whose child is `threadId`. A call runs in the project checkout or
 * in a worktree inside it, so the journal naming this thread as its child sits under one of the
 * ancestors of the thread's working directory.
 */
export function childRunOf(threadId: string, cwd: string | null | undefined): string | null {
  const known = childRuns.get(threadId);
  if (known !== undefined && readJournal(known)?.child === threadId) return known;
  if (cwd == null || notChildren.has(threadId) || roots.has(threadId)) return null;
  for (let dir = NodePath.resolve(cwd); ; dir = NodePath.dirname(dir)) {
    for (const runDir of journalRunDirs(dir))
      if (readJournal(runDir)?.child === threadId) {
        childRuns.set(threadId, runDir);
        return runDir;
      }
    if (NodePath.dirname(dir) === dir) break;
  }
  if (notChildren.size >= 10_000) notChildren.clear();
  notChildren.add(threadId);
  return null;
}

/** Whether a call has been dispatched in the checkout at `cwd` or in a project around it. */
function hasDispatchedCall(cwd: string): boolean {
  for (let dir = NodePath.resolve(cwd); ; dir = NodePath.dirname(dir)) {
    if (journalRunDirs(dir).some((runDir) => readJournal(runDir) !== null)) return true;
    if (NodePath.dirname(dir) === dir) return false;
  }
}

function bindChild(threadId: string, runDir: string) {
  childRuns.set(threadId, runDir);
  notChildren.clear();
}

/**
 * The policy a Bridgecode child's turn runs under, from its journal (so it survives restarts):
 * its role's interaction mode unless the thread's is Plan, and the sandbox `effectiveSandbox`
 * allows, with nothing to escalate. A read-only child's thread is bound here, before its turn
 * starts, so T3's MCP server refuses it every tool that starts work (`toolAllowed`).
 */
export function childRuntimePolicy(input: {
  readonly threadId: string;
  readonly cwd: string | null | undefined;
  readonly worktreePath: string | null | undefined;
  readonly driver: string | undefined;
  readonly runtimeMode: string;
  readonly interactionMode: string;
}) {
  const runDir = childRunOf(input.threadId, input.cwd);
  const journal = runDir === null ? null : readJournal(runDir);
  if (journal?.sandbox.sandbox.type === "readOnly") readOnlyChildren.add(input.threadId);
  else readOnlyChildren.delete(input.threadId);
  if (journal === null) return null;
  return {
    interactionMode: input.interactionMode === "plan" ? "plan" : journal.sandbox.interactionMode,
    ...providerSandboxPolicy(
      effectiveSandbox(journal.sandbox.sandbox, input.runtimeMode),
      input.driver,
      input.runtimeMode,
      journal.role,
    ),
  };
}

// ── Dispatch ──

export const DispatchToolInput = Schema.Struct({
  role: Schema.String.annotate({ description: ROLES.join(" | ") }),
  criteria: Schema.Array(Schema.String).annotate({ description: "Criterion IDs in scope." }),
  assignment: Schema.String.annotate({ description: "The assignment, appended to the packet." }),
  seatKey: Schema.optional(Schema.String).annotate({
    description: "Original council key when retrying a seat with a fresh requestKey.",
  }),
  narrow: Schema.optional(Schema.String),
  requestKey: Schema.String.annotate({
    description: "Stable per launch: a retry with the same key returns the same call.",
  }),
  worktree: Schema.optional(Schema.Boolean).annotate({
    description:
      "true for an independent call: the engine creates and names a worktree for it (parallel writers, or a read-only reviewer while the root keeps editing). Omitted, the call runs in the project checkout.",
  }),
});
export type DispatchToolInput = typeof DispatchToolInput.Type;
const DISPATCH_KEYS = new Set(Object.keys(DispatchToolInput.fields));
const decodeDispatchInput = Schema.decodeUnknownEffect(DispatchToolInput);

export const DispatchToolResult = Schema.Struct({
  status: Schema.Literals(["launched", "held"]),
  call: Schema.String,
  role: Schema.String,
  childThreadId: Schema.NullOr(Schema.String),
  reason: Schema.NullOr(Schema.String),
  next: Schema.String,
});
export type DispatchToolResult = typeof DispatchToolResult.Type;

export type DispatchStep = "engine-prepared" | "intent" | "launched" | "acknowledged";

export interface LaunchRequest {
  readonly call: string;
  readonly role: string;
  /**
   * The call (task, call): the same across retries, restarts and MCP sessions, so T3's command
   * receipt returns the child the first launch started.
   */
  readonly launchKey: string;
  /** The checkout the child runs in: the project checkout, or the engine's worktree. */
  readonly worktree: string;
  /** Whether the engine made the call independent, in a worktree of its own. */
  readonly independent: boolean;
  readonly task: string;
  readonly title: string;
  readonly target: ResolvedTarget;
  readonly sandbox: RoleSandbox;
  readonly recordChild: (child: string) => Effect.Effect<void, BridgecodeRefusal>;
}

export interface RootContext {
  readonly threadId: string;
  readonly projectRoot: string;
  readonly selection: RootSelection;
}

/** How the spine reaches T3: implemented over T3's own services, replaced in tests. */
export interface DispatchPorts {
  readonly catalog: Effect.Effect<ReadonlyArray<CatalogInstance>, BridgecodeRefusal>;
  /**
   * Idempotent by `launchKey`: a repeat returns the child the first one started, and a key T3
   * accepted for another thread comes back unreconciled rather than starting a second child.
   */
  readonly launch: (
    request: LaunchRequest,
  ) => Effect.Effect<
    { readonly childThreadId: string } | { readonly unreconciled: string },
    BridgecodeRefusal
  >;
  /** A step boundary; tests stop the dispatch here to model a crash. */
  readonly step?: (step: DispatchStep, call: string) => Effect.Effect<void, BridgecodeRefusal>;
}

const EngineCall = Schema.Struct({
  call: Schema.String,
  role: Schema.String,
  packet: Schema.String,
  worktree: Schema.NullOr(Schema.String),
  return: Schema.String,
  model: Schema.String,
  effort: Schema.String,
  commit: Schema.String,
});
const decodeEngineCall = Schema.decodeUnknownOption(Schema.fromJsonString(EngineCall));
const TaskCalls = Schema.Struct({
  calls: Schema.optional(
    Schema.Record(Schema.String, Schema.Struct({ worktree: Schema.optional(Schema.String) })),
  ),
});
const decodeTaskCalls = Schema.decodeUnknownOption(Schema.fromJsonString(TaskCalls));

const engineMessage = (result: ProcessResult) =>
  (result.stderr + result.stdout).trim().replace(/^REFUSED: /u, "");

const ASSIGNMENT_HEADING = "## The assignment";

export const writerPacketInstruction = (driver: string, role: string) =>
  driver === "claudeAgent" && !READ_ONLY_ROLES.has(role)
    ? "**Write only inside your assigned checkout; if you need anything changed elsewhere, stop and report it instead of doing it.**\n\n"
    : "";

function appendAssignment(packet: string, input: DispatchToolInput, driver: string) {
  const text = readText(packet) ?? "";
  const at = text.lastIndexOf(ASSIGNMENT_HEADING);
  if (at >= 0 && text.slice(at + ASSIGNMENT_HEADING.length).trim() !== "") return;
  const scope = input.criteria.length ? `Criteria in scope: ${input.criteria.join(", ")}\n\n` : "";
  NodeFS.appendFileSync(
    packet,
    `${at >= 0 ? "" : `\n${ASSIGNMENT_HEADING}\n`}\n${writerPacketInstruction(driver, input.role)}${scope}${input.assignment.trim()}\n`,
  );
}

const result = (journal: Journal): DispatchToolResult =>
  journal.held !== undefined
    ? {
        status: "held",
        call: journal.call,
        role: journal.role,
        childThreadId: null,
        reason: journal.held,
        next: "No child was started. Fix what the reason names, then dispatch again with a new requestKey.",
      }
    : {
        status: "launched",
        call: journal.call,
        role: journal.role,
        childThreadId: journal.child ?? null,
        reason: null,
        next: "The child's reply is saved to the call's out.md when it finishes; then judge it with the engine.",
      };

/**
 * One accepted request starts exactly one native child: the engine prepares the call (idempotent
 * by request key), the journal records each step, and T3 replays a launch it already accepted.
 */
const dispatchLocks = new Map<string, Semaphore.Semaphore>();

const reclaimOrphans = Effect.fn("BridgecodeSpine.reclaimOrphans")(function* (
  root: string,
  slug: string,
) {
  const scan = yield* Effect.try({
    try: () => {
      const log = NodeFS.readFileSync(
        NodePath.join(root, "agentic", "tasks", slug, "log.jsonl"),
        "utf8",
      );
      const ids = new Set(
        log
          .split(/\r?\n/u)
          .filter(Boolean)
          .map((line) => JSON.parse(line) as { ev?: string; id?: string })
          .filter((event) => event.ev === "call")
          .map((event) => event.id),
      );
      const dir = NodePath.join(root, "temporary", slug, "wt");
      const entries = NodeFS.existsSync(dir)
        ? NodeFS.readdirSync(dir, { withFileTypes: true })
        : [];
      return entries
        .filter((entry) => entry.isDirectory() && !ids.has(entry.name))
        .map((entry) => ({ path: NodePath.join(dir, entry.name), name: entry.name }));
    },
    catch: (error) =>
      new BridgecodeRefusal({ reason: `cannot inspect call worktrees: ${String(error)}` }),
  });
  for (const orphan of scan) {
    for (const args of [
      ["worktree", "remove", "--force", orphan.path],
      ["branch", "-D", `bc/${slug}-${orphan.name}`],
    ]) {
      const removed = yield* git(root, ...args);
      if (removed.status !== 0)
        return yield* refuse(`cannot reclaim ${orphan.name}: ${engineMessage(removed)}`);
    }
  }
  const pruned = yield* git(root, "worktree", "prune");
  if (pruned.status !== 0) return yield* refuse(`cannot prune worktrees: ${engineMessage(pruned)}`);
});

export const makeDispatcher = (ports: DispatchPorts) =>
  Effect.fn("BridgecodeSpine.dispatch")(function* (root: RootContext, raw: unknown) {
    const step = (name: DispatchStep, call: string) =>
      ports.step === undefined ? Effect.void : ports.step(name, call);
    if (typeof raw !== "object" || raw === null || Array.isArray(raw))
      return yield* refuse(
        "bridgecode_dispatch takes {role, criteria, assignment, requestKey, seatKey?, narrow?, worktree?}",
      );
    const extra = Object.keys(raw).filter((key) => !DISPATCH_KEYS.has(key));
    if (extra.length > 0)
      return yield* refuse(
        `${extra.join(", ")} cannot be chosen by the root: the engine call and the task's profile decide the provider, model, effort, context and checkout`,
      );
    const input = yield* decodeDispatchInput(raw).pipe(
      Effect.tapError((error) => Effect.logDebug("bridgecode_dispatch input refused", error)),
      Effect.mapError(
        () =>
          new BridgecodeRefusal({
            reason:
              "bridgecode_dispatch takes {role, criteria, assignment, requestKey, seatKey?, narrow?, worktree?}",
          }),
      ),
    );
    if (!(ROLES as ReadonlyArray<string>).includes(input.role))
      return yield* refuse(`unknown role ${input.role}: ${ROLES.join(", ")}`);
    if (!/^[\w.:-]{1,128}$/u.test(input.requestKey))
      return yield* refuse("requestKey must be 1-128 letters, digits, '.', ':', '_' or '-'");

    const status = yield* runEngine(root.projectRoot, ["status", "--line"]);
    if (status.status !== 0) return yield* refuse(engineMessage(status));
    // the line may open with notices before the task (DEBUG, an open read-only call), each ending in " · "
    const slug = /(?:^|· )BRIDGECODE ([\w-]+)(?: \([^)\r\n]*\))?:/mu.exec(status.stdout)?.[1];
    if (!slug || !/^[a-zA-Z0-9_-]+$/u.test(slug))
      return yield* refuse("the engine did not identify the active task");
    const lockKey = `${NodePath.resolve(root.projectRoot)}\0${slug}`;
    let lock = dispatchLocks.get(lockKey);
    if (!lock) {
      lock = Semaphore.makeUnsafe(1);
      dispatchLocks.set(lockKey, lock);
    }
    return yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const independent = input.worktree === true;
        // only an independent call leaves a worktree behind when the engine stops inside it
        if (independent) yield* reclaimOrphans(root.projectRoot, slug);
        const prepared = yield* runEngine(root.projectRoot, [
          "call",
          input.role,
          "--key",
          input.seatKey ?? input.requestKey,
          "--app-request",
          input.requestKey,
          ...(input.narrow ? ["--narrow", input.narrow] : []),
          ...(input.criteria.length ? ["--ids", input.criteria.join(",")] : []),
          ...(independent ? ["--worktree"] : []),
        ]);
        if (prepared.status !== 0) return yield* refuse(engineMessage(prepared));
        const lastLine = prepared.stdout.trim().split(/\r?\n/u).at(-1) ?? "";
        const engineCall = decodeEngineCall(lastLine);
        if (engineCall._tag === "None")
          return yield* refuse(
            `the engine did not prepare an app call: ${prepared.stdout.trim().slice(0, 200)}`,
          );
        const call = engineCall.value;
        yield* step("engine-prepared", call.call);
        const runDir = NodePath.dirname(call.packet);
        const existing = readJournal(runDir);
        if (existing?.phase === "acknowledged" || existing?.held !== undefined)
          return result(existing);

        const taskDir = NodePath.dirname(NodePath.dirname(runDir));
        const catalog = yield* ports.catalog;
        const snapshot = profileSnapshot({ taskDir, root: root.selection, catalog });
        const target = yield* resolveTarget({ row: call, snapshot, catalog });
        const checkout = yield* validateCheckout({
          worktree: call.worktree ?? root.projectRoot,
          projectRoot: root.projectRoot,
          commit: call.commit,
        });
        const sandbox = yield* roleSandbox({ role: call.role, driver: target.driver, checkout });

        let journal: Journal =
          existing ??
          ({
            call: call.call,
            role: call.role,
            requestKey: input.requestKey,
            commit: call.commit,
            worktree: checkout.worktree,
            phase: "intent",
            requested: { instance: target.instanceId, model: target.model, effort: target.effort },
            sandbox,
          } satisfies Journal);
        if (existing === null) {
          appendAssignment(call.packet, input, target.driver);
          writeJournal(runDir, journal);
        }
        yield* step("intent", call.call);

        const launched = yield* ports.launch({
          call: call.call,
          role: call.role,
          launchKey: `${NodePath.basename(taskDir)}:${call.call}`,
          worktree: checkout.worktree,
          independent: call.worktree !== null,
          task: `Read ${call.packet} and follow it.`,
          title: `Bridgecode ${call.role} ${call.call}`,
          target,
          sandbox,
          recordChild: Effect.fn("BridgecodeSpine.recordChild")(function* (child: string) {
            if (journal.child !== undefined && journal.child !== child)
              return yield* refuse(
                `the journal records child ${journal.child}, Bridgecode prepared ${child}`,
              );
            journal = { ...journal, child };
            writeJournal(runDir, journal);
            bindChild(child, runDir);
          }),
        });
        const hold = (why: string) => {
          journal = {
            ...journal,
            held: `the launch of ${call.call} could not be reconciled, so it is not relaunched: ${why}`,
          };
          writeJournal(runDir, journal);
          return result(journal);
        };
        if ("unreconciled" in launched) return hold(launched.unreconciled);
        if (journal.child !== undefined && journal.child !== launched.childThreadId)
          return hold(
            `the journal records child ${journal.child}, Bridgecode returned ${launched.childThreadId}`,
          );
        journal = { ...journal, phase: "launched", child: launched.childThreadId };
        writeJournal(runDir, journal);
        bindChild(launched.childThreadId, runDir);
        yield* step("launched", call.call);
        journal = { ...journal, phase: "acknowledged" };
        writeJournal(runDir, journal);
        yield* step("acknowledged", call.call);
        return result(journal);
      }),
    );
  });

// ── The child's record: out.md, identity.json, events.jsonl ──

export interface CallEvent {
  readonly time: string;
  readonly type: string;
  readonly error?: string;
  readonly retry?: "pending" | "none";
}

function recordEvent(runDir: string, event: CallEvent) {
  NodeFS.mkdirSync(runDir, { recursive: true });
  NodeFS.appendFileSync(NodePath.join(runDir, "events.jsonl"), `${JSON.stringify(event)}\n`);
}

/**
 * The child's exact final output, written once per call. A replayed, late or duplicate
 * completion never rewrites it; an incomplete or failed run is an execution failure, not a reply.
 */
export function recordCompletion(
  runDir: string,
  completion: {
    readonly time: string;
    readonly status: "completed" | "failed" | "interrupted" | "cancelled";
    readonly text: string | null;
    readonly error?: string;
  },
): "written" | "already-consumed" | "execution-failure" | "not-dispatched" {
  const journal = readJournal(runDir);
  if (journal === null) return "not-dispatched";
  if (
    completion.status !== "completed" ||
    completion.text === null ||
    completion.text.trim() === ""
  ) {
    recordEvent(runDir, {
      time: completion.time,
      type: "execution-failure",
      error: completion.error ?? `the child's run ended ${completion.status} without a final reply`,
      retry: "none",
    });
    return "execution-failure";
  }
  try {
    NodeFS.writeFileSync(NodePath.join(runDir, "out.md"), completion.text, { flag: "wx" });
  } catch {
    recordEvent(runDir, { time: completion.time, type: "completion-replayed" });
    return "already-consumed";
  }
  recordEvent(runDir, { time: completion.time, type: "completed" });
  return "written";
}

export interface ObservedIdentity {
  readonly model: string;
  readonly effort: string;
  readonly source: string;
}

export function recordIdentity(
  runDir: string,
  identity: { readonly observed: ObservedIdentity; readonly session: string | null },
) {
  const journal = readJournal(runDir);
  if (journal === null) return;
  writeAtomic(
    NodePath.join(runDir, "identity.json"),
    `${JSON.stringify(
      {
        requested: journal.requested,
        observed: identity.observed,
        ...(identity.session === null ? {} : { session: identity.session }),
      },
      null,
      2,
    )}\n`,
  );
}

const UNATTESTED = "unattested";
const str = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() !== "" ? value : undefined;
const field = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>)[key] : undefined;

/**
 * Codex's own record of what ran: `thread/read`, `thread/settings/updated` and `model/rerouted`,
 * in arrival order. `thread/start` is not one: T3 sends the effort only with each turn, so its
 * response carries the configured default. A field none of them reported is unattested.
 */
export function codexObservedIdentity(
  records: ReadonlyArray<{ readonly method: string; readonly payload: unknown }>,
): ObservedIdentity {
  let model: string | undefined;
  let effort: string | undefined;
  for (const record of records) {
    if (record.method === "thread/read") {
      const thread = field(record.payload, "thread");
      model = str(field(thread, "model")) ?? model;
      effort = str(field(thread, "reasoningEffort")) ?? str(field(thread, "effort")) ?? effort;
    } else if (record.method === "thread/settings/updated") {
      const settings = field(record.payload, "threadSettings");
      model = str(field(settings, "model")) ?? model;
      effort = str(field(settings, "effort")) ?? effort;
    } else if (record.method === "model/rerouted") {
      model = str(field(record.payload, "toModel")) ?? model;
    }
  }
  return {
    model: model ?? UNATTESTED,
    effort: effort ?? UNATTESTED,
    source: "codex app-server record",
  };
}

const MAIN_LOOP_SOURCES = new Set(["sdk", "repl_main_thread"]);

/**
 * Claude's own record of what ran: the `params.model` and `params.output_config.effort` of its
 * main-loop `api-request` records. Tool definitions, request shapes and auxiliary requests name
 * other models without running them, so they are not identity.
 */
export function claudeObservedIdentity(lines: ReadonlyArray<unknown>): ObservedIdentity {
  const models = new Set<string>();
  const efforts = new Set<string>();
  let mainLoop = 0;
  for (const line of lines) {
    if (field(line, "type") !== "api-request") continue;
    if (!MAIN_LOOP_SOURCES.has(String(field(line, "querySource")))) continue;
    mainLoop += 1;
    const params = field(line, "params");
    const model = str(field(params, "model"));
    const effort = str(field(field(params, "output_config"), "effort"));
    models.add(model ?? UNATTESTED);
    efforts.add(effort ?? UNATTESTED);
  }
  const one = (values: Set<string>) =>
    mainLoop === 0
      ? UNATTESTED
      : values.size === 1
        ? [...values].join("")
        : `mixed: ${[...values].join(", ")}`;
  return { model: one(models), effort: one(efforts), source: "claude main-loop api-request" };
}

/** Claude Code's transcript of one session, wherever its project folder is named. */
function claudeTranscript(sessionId: string, configDir?: string): ReadonlyArray<unknown> {
  const projects = NodePath.join(
    configDir ?? NodePath.join(NodeOS.homedir(), ".claude"),
    "projects",
  );
  let dirs: Array<string> = [];
  try {
    dirs = NodeFS.readdirSync(projects);
  } catch {
    return [];
  }
  for (const dir of dirs) {
    const text = readText(NodePath.join(projects, dir, `${sessionId}.jsonl`));
    if (text === null) continue;
    return text.split(/\r?\n/u).flatMap((line) => {
      try {
        return line.trim() === "" ? [] : [JSON.parse(line) as unknown];
      } catch {
        return [];
      }
    });
  }
  return [];
}

const codexRecords = new Map<
  string,
  Array<{ readonly method: string; readonly payload: unknown }>
>();
const nativeSessions = new Map<string, string>();
/** A Codex child's app thread → Codex's thread, bound by the adapter at `thread/start`. */
const codexChildren = new Map<string, string>();

/** The provider's own session id behind a T3 provider thread: Codex's thread, Claude's session. */
function observeProviderThread(providerThreadId: string, nativeId: string | null) {
  if (nativeId !== null) nativeSessions.set(providerThreadId, nativeId);
}

/**
 * Keeps a Bridgecode child's Codex identity records until its turn ends. A thread is followed from
 * its `thread/start` when the app thread it names is a dispatched call's child or, when it names
 * none, when it starts in a checkout where a call was dispatched; other Codex threads keep nothing
 * here.
 */
export function observeCodexRecord(
  nativeThreadId: string,
  method: string,
  payload: unknown,
  cwd?: string | null,
  appThreadId?: string,
) {
  if (method === "thread/start") {
    const followed =
      appThreadId === undefined
        ? cwd != null && hasDispatchedCall(cwd)
        : childRunOf(appThreadId, cwd) !== null;
    if (!followed) return;
    if (!codexRecords.has(nativeThreadId)) codexRecords.set(nativeThreadId, []);
    if (appThreadId !== undefined) codexChildren.set(appThreadId, nativeThreadId);
    return;
  }
  if (!codexRecords.has(nativeThreadId)) return;
  const list = codexRecords.get(nativeThreadId) ?? [];
  list.push({ method, payload });
  if (list.length > 32) list.shift();
  codexRecords.set(nativeThreadId, list);
}

/** Whether a Codex thread is a followed Bridgecode child, so the adapter reads its settings. */
export const followsCodexThread = (nativeThreadId: string) => codexRecords.has(nativeThreadId);

const lastAssistantText = new Map<string, string>();
const lastActivity = new Map<string, { readonly type: string; readonly at: number }>();
/** Streaming deltas arrive many times a second; one line a minute per kind still shows liveness. */
const ACTIVITY_LINE_MS = 60_000;

/** The thread a provider event belongs to, when the event names one itself. */
export function eventThreadId(event: ProviderAdapterEvent): string | undefined {
  if (event.type === "message.updated") return event.message.threadId;
  if (event.type === "turn_item.updated") return event.turnItem.threadId;
  return undefined;
}

/**
 * Appends a Bridgecode child's provider event to its call's `events.jsonl`: every error with
 * whether a retry is pending, other activity at most once a minute per kind, and at the turn's
 * end its identity and its exact final reply.
 */
export function mirrorProviderEvent(input: {
  readonly cwd: string | null | undefined;
  readonly worktreePath: string | null | undefined;
  readonly threadId?: string | undefined;
  readonly time: string;
  readonly event: ProviderAdapterEvent;
  readonly claudeConfigDir?: string | undefined;
}): boolean {
  const event = input.event;
  const child = input.threadId;
  if (child === undefined) return false;
  const runDir = childRunOf(child, input.cwd);
  if (runDir === null) return false;
  if (event.type === "provider_thread.updated")
    observeProviderThread(child, event.providerThread.nativeThreadRef?.nativeId ?? null);
  if (event.type === "turn_item.updated" && event.turnItem.type === "error") {
    recordEvent(runDir, {
      time: input.time,
      type: "provider-error",
      error: event.turnItem.failure.message,
      retry: event.turnItem.retry === undefined ? "none" : "pending",
    });
    lastActivity.delete(child);
    return true;
  }
  if (event.type !== "turn.terminal") {
    if (
      event.type === "message.updated" &&
      event.message.role === "assistant" &&
      !event.message.streaming
    )
      lastAssistantText.set(child, event.message.text);
    const at = Date.parse(input.time);
    const last = lastActivity.get(child);
    if (last === undefined || last.type !== event.type || at - last.at >= ACTIVITY_LINE_MS) {
      recordEvent(runDir, { time: input.time, type: event.type });
      lastActivity.set(child, { type: event.type, at });
    }
    return true;
  }
  lastActivity.delete(child);
  // A replayed or late terminal after the reply was saved changes neither the reply nor the identity.
  if (NodeFS.existsSync(NodePath.join(runDir, "out.md"))) {
    recordEvent(runDir, { time: input.time, type: "completion-replayed" });
    return true;
  }
  if (event.status === "failed") {
    recordEvent(runDir, {
      time: input.time,
      type: "provider-error",
      error: event.failure.message,
      retry: event.retry === undefined ? "none" : "pending",
    });
    if (event.retry !== undefined) return true;
  }
  const session =
    (event.driver === "codex" ? codexChildren.get(child) : undefined) ??
    nativeSessions.get(child) ??
    event.providerThreadId;
  const observed =
    event.driver === "codex"
      ? codexObservedIdentity(codexRecords.get(session) ?? [])
      : claudeObservedIdentity(claudeTranscript(session, input.claudeConfigDir));
  recordIdentity(runDir, { observed, session });
  recordCompletion(runDir, {
    time: input.time,
    status: event.status,
    text: event.status === "completed" ? (lastAssistantText.get(child) ?? null) : null,
    ...(event.status === "failed" ? { error: event.failure.message } : {}),
  });
  lastAssistantText.delete(child);
  nativeSessions.delete(child);
  codexChildren.delete(child);
  codexRecords.delete(session);
  return true;
}

// ── Receipts: the user's own words, signed by the app ──

interface ReceiptKeys {
  readonly privateKey: NodeCrypto.KeyObject;
  readonly publicKeyPem: string;
}

/** The app's signing key lives in the server's data directory; projects get only its public half. */
export function receiptKeys(stateDir: string): ReceiptKeys {
  const dir = NodePath.join(stateDir, "bridgecode");
  const file = NodePath.join(dir, "receipt-signing-key.pem");
  let pem = readText(file);
  if (pem === null) {
    const pair = NodeCrypto.generateKeyPairSync("ed25519");
    NodeFS.mkdirSync(dir, { recursive: true });
    try {
      NodeFS.writeFileSync(file, pair.privateKey.export({ type: "pkcs8", format: "pem" }), {
        flag: "wx",
        mode: 0o600,
      });
    } catch {
      // Another opener wrote it first; that key wins.
    }
    pem = readText(file) ?? "";
  }
  const privateKey = NodeCrypto.createPrivateKey(pem);
  const publicKeyPem = NodeCrypto.createPublicKey(privateKey)
    .export({ type: "spki", format: "pem" })
    .toString();
  return { privateKey, publicKeyPem };
}

const TaskState = Schema.Struct({
  state: Schema.String,
  issue: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        status: Schema.String,
        previewT: Schema.optional(Schema.String),
        sha256: Schema.optional(Schema.String),
      }),
    ),
  ),
  slug: Schema.String,
  questions: Schema.Array(
    Schema.Struct({
      n: Schema.Number,
      t: Schema.String,
      answer: Schema.optional(Schema.NullOr(Schema.String)),
    }),
  ),
});
const decodeTaskState = Schema.decodeUnknownSync(TaskState);

const branchTask = Effect.fn("BridgecodeSpine.branchTask")(function* (projectRoot: string) {
  const branch = yield* git(projectRoot, "symbolic-ref", "--short", "HEAD");
  const slug = /^bc\/([\w.-]+)$/u.exec(branch.stdout.trim())?.[1];
  if (slug === undefined) return null;
  return { slug, file: NodePath.join(projectRoot, "agentic", "tasks", slug, "state.json") };
});

export const activeRootTask = Effect.fn("BridgecodeSpine.activeRootTask")(function* (
  threadId: string,
) {
  const projectRoot = rootProject(threadId);
  if (projectRoot === undefined) return null;
  const task = yield* branchTask(projectRoot);
  if (task === null) return null;
  const state = readJson((record) => field(record, "state"), task.file);
  if (typeof state !== "string" || state === "DONE" || state === "STOPPED") return null;
  return { slug: task.slug, state };
});

/** Sign the message occurrence and the questions open at dispatch, before running turn. */
function receiptBinding(state: typeof TaskState.Type, digest: string) {
  const questions = state.questions
    .filter((q) => q.answer == null)
    .map((q) => `question:${q.n}@${q.t}`);
  return {
    digest,
    questions,
    ...(state.issue?.status === "previewed"
      ? { preview: state.issue.previewT, sha256: state.issue.sha256 }
      : {}),
  };
}

export const receiptPayload = (
  task: string,
  binding: string | ReturnType<typeof receiptBinding>,
  candidate: string | null,
  text: string,
) => Buffer.from(JSON.stringify([task, binding, candidate, text]));

/**
 * A client command that carries the user's own reply: a message no other thread, link, schedule,
 * guest, completion wake or notification sent. Tool approvals and other commands never qualify.
 */
export const signsReceipt = (command: {
  readonly type: string;
  readonly senderThreadId?: unknown;
  readonly linkedSender?: unknown;
  readonly scheduledTaskId?: unknown;
  readonly guestMessageId?: unknown;
  readonly delegatedCompletion?: unknown;
  readonly notification?: unknown;
}): boolean =>
  command.type === "message.dispatch" &&
  [
    command.senderThreadId,
    command.linkedSender,
    command.scheduledTaskId,
    command.guestMessageId,
    command.delegatedCompletion,
    command.notification,
  ].every((value) => value === undefined);

const turnStatuses = new Map<
  string,
  { promise: Promise<string>; resolve: (value: string) => void }
>();
/** Reserve the status before intake can schedule the provider turn. */
export function beginTurnStatus(messageId: string): void {
  if (turnStatuses.has(messageId)) return;
  let resolve!: (value: string) => void;
  const promise = new Promise<string>((done) => {
    resolve = done;
  });
  turnStatuses.set(messageId, { promise, resolve });
}
export function finishTurnStatus(messageId: string, status = ""): void {
  turnStatuses.get(messageId)?.resolve(status);
}
export async function takeTurnStatus(messageId: string): Promise<string> {
  const pending = turnStatuses.get(messageId);
  if (pending === undefined) return "";
  const status = await pending.promise;
  turnStatuses.delete(messageId);
  return status;
}

/**
 * Signs one receipt for a reply the user typed in a root thread on this desktop. The caller passes
 * only user-created client messages; agent turns, tool approvals and other threads never get one.
 */
export const signUserReply = Effect.fn("BridgecodeSpine.signUserReply")(function* (input: {
  readonly stateDir: string;
  readonly threadId: string;
  readonly text: string;
  readonly messageId?: string;
}) {
  const projectRoot = rootProject(input.threadId);
  if (projectRoot === undefined || input.text.trim() === "") return null;
  const task = yield* branchTask(projectRoot);
  const tasks = NodePath.join(projectRoot, "agentic", "tasks");
  if (!NodeFS.existsSync(tasks)) return null;
  const targets = NodeFS.readdirSync(tasks).flatMap((slug) => {
    const state = readJson(decodeTaskState, NodePath.join(tasks, slug, "state.json"));
    if (!state || state.slug !== slug) return [];
    if (["DONE", "STOPPED"].includes(state.state)) {
      if (!["previewed", "declined"].includes(state.issue?.status ?? "")) return [];
    } else if (slug !== task?.slug) return [];
    return [state];
  });
  if (!targets.length) return null;
  const nonce = NodeCrypto.randomUUID();
  const id = NodeCrypto.createHash("sha256")
    .update(nonce)
    .update(input.text)
    .digest("hex")
    .slice(0, 16);

  const candidate = null;
  const turn = yield* runProcess(
    process.execPath,
    [NodePath.join(projectRoot, ".bridgecode", "engine", "engine.mjs"), "turn", "--nonce", nonce],
    projectRoot,
    input.text,
  );
  if (turn.status !== 0) return null;
  const keys = receiptKeys(input.stateDir);
  const text = input.text.slice(0, 20000);
  for (const state of targets) {
    if (state.issue?.status === "declined") continue;
    const slug = state.slug;
    const binding = receiptBinding(state, id);
    const sig = NodeCrypto.sign(
      null,
      receiptPayload(slug, binding, candidate, text),
      keys.privateKey,
    );
    writeJsonFile(NodePath.join(projectRoot, "temporary", slug, "receipts", `${id}.json`), {
      task: slug,
      binding,
      candidate,
      text,
      sig: sig.toString("base64"),
    });
  }
  if (input.messageId !== undefined) finishTurnStatus(input.messageId, turn.stdout.trim());
  return id;
});

// ── Installation ──

export type HeldTask = { readonly slug: string; readonly goal: string; readonly state: string };
export type TaskFate = { readonly slug: string; readonly fate: "now" | "later" | "not-needed" };
export type TaskContinuation = {
  readonly slug: string;
  readonly archivePath: string;
  readonly firstMessage: string;
};
export type InstallNotice = {
  readonly gitContext?: "root" | "inside" | "none";
  /** The user cancelled this folder's install: its notice is not published (G9.C5). */
  readonly declined?: true;
  readonly tasks?: readonly HeldTask[];
  readonly continuations?: readonly TaskContinuation[];
} & (
  | { readonly state: "ready"; readonly notice: string; readonly wrote: number }
  | {
      readonly state:
        | "offer"
        | "manual"
        | "incompatible"
        | "interrupted"
        | "failed"
        | "update-held";
      readonly notice: string;
      readonly next: string;
      readonly wrote: number;
    }
);

export type InstallChoice = {
  readonly projectRoot: string;
  readonly edition?: "exp" | "fusion" | "claude" | "codex" | "custom";
  readonly extensions?: ReadonlyArray<string>;
  /** The models the user gave to roles; every other role keeps the setup's own. Absent: leave them. */
  readonly roles?: RoleModels | undefined;
};
export type RoleModels = Readonly<
  Record<string, { readonly model: string; readonly effort: string }>
>;
export type EngineReport = {
  readonly installedVersion: string | null;
  readonly bundledVersion: string;
  readonly edition: string | null;
  /** With Custom: whether its agent finished adapting Bridgecode. */
  readonly harness: "unfinished" | "finished" | null;
  readonly extensions: readonly string[];
  readonly roles: Record<string, unknown>;
  readonly doctor: unknown;
  readonly tasks: string;
};
export interface Installer {
  readonly open: (input: {
    readonly projectRoot: string;
    readonly autoInstall: boolean;
  }) => Effect.Effect<InstallNotice>;
  readonly install: (input: InstallChoice) => Effect.Effect<InstallNotice>;
  readonly repair: (input: {
    readonly projectRoot: string;
    readonly fates?: readonly TaskFate[];
  }) => Effect.Effect<InstallNotice>;
  readonly confirmUpdate: (input: {
    readonly projectRoot: string;
    readonly fates?: readonly TaskFate[];
  }) => Effect.Effect<InstallNotice>;
  readonly engineReport: (input: { readonly projectRoot: string }) => Effect.Effect<EngineReport>;
  readonly changeChoice: (
    input: InstallChoice & {
      readonly fates?: readonly TaskFate[] | undefined;
    },
  ) => Effect.Effect<InstallNotice>;
  readonly uninstall: (input: {
    readonly projectRoot: string;
    readonly fates?: readonly TaskFate[] | undefined;
  }) => Effect.Effect<InstallNotice>;
}
const ROLE_OVERRIDES = ".bridgecode/roles.override.json";
/**
 * Saves the models the user gave to roles where the engine reads them on every call. A role that
 * did not change keeps its whole entry, which may hold more than a model and an effort.
 */
function writeRoleModels(root: string, roles: RoleModels): void {
  const file = NodePath.join(root, ROLE_OVERRIDES);
  let current: Record<string, { model?: string; effort?: string } | undefined> = {};
  try {
    current = JSON.parse(NodeFS.readFileSync(file, "utf8")) ?? {};
  } catch {
    // None yet, or one the engine cannot read either: the new one replaces it.
  }
  const entries = Object.entries(roles).map(([role, { model, effort }]) => {
    const kept = current[role];
    return [role, kept?.model === model && kept.effort === effort ? kept : { model, effort }];
  });
  if (entries.length === 0) NodeFS.rmSync(file, { force: true });
  else writeAtomic(file, `${JSON.stringify(Object.fromEntries(entries), null, 2)}\n`);
}
/** What the app added beside the engine's own files, and the folders those leave empty. */
function clearInstall(root: string): void {
  for (const file of [ROLE_OVERRIDES, RECEIPT_PUBLIC_KEY])
    NodeFS.rmSync(NodePath.join(root, file), { force: true });
  for (const dir of [".bridgecode/engine/cards", ".bridgecode/engine", ".bridgecode", "bridgecode"])
    try {
      NodeFS.rmdirSync(NodePath.join(root, dir));
    } catch {
      // Not there, or it holds something of the user's: it stays.
    }
}
const next = "Open Settings > Engine";
const failure = (notice: string): InstallNotice => ({ state: "failed", notice, next, wrote: 0 });
const BASELINE_IGNORE = [
  "# Installed dependencies and secrets stay out of Git.",
  "node_modules/",
  ".venv/",
  "venv/",
  "__pycache__/",
  ".env",
  ".env.*",
  "!.env.example",
  "*.pem",
  "*.key",
  "",
].join("\n");
/**
 * The engine keeps each task's best version as a commit, so a folder in no repository gets a local
 * one before its first install: its files as they were, as the first commit. Nothing is pushed.
 */
const ensureRepository = Effect.fn("BridgecodeSpine.ensureRepository")(function* (root: string) {
  if ((yield* git(root, "rev-parse", "--show-toplevel")).status === 0) return null;
  const step = function* (...args: ReadonlyArray<string>) {
    const r = yield* git(root, ...args);
    return r.status === 0 ? null : `git ${args.join(" ")}: ${(r.stderr || r.stdout).trim()}`;
  };
  const initError = yield* step("init", "-q");
  if (initError !== null) return initError;
  const ignore = NodePath.join(root, ".gitignore");
  if (!NodeFS.existsSync(ignore)) NodeFS.writeFileSync(ignore, BASELINE_IGNORE);
  const name = (yield* git(root, "config", "user.name")).stdout.trim();
  const email = (yield* git(root, "config", "user.email")).stdout.trim();
  // The user's identity when Git has one; otherwise a local one for this commit only.
  const identity =
    name && email ? [] : ["-c", "user.name=Bridgecode", "-c", "user.email=bridgecode@localhost"];
  const addError = yield* step("add", "-A");
  if (addError !== null) return addError;
  return yield* step(
    ...identity,
    "commit",
    "-q",
    "--allow-empty",
    "-m",
    "Baseline before Bridgecode",
  );
});
const fileSha = (file: string): string | null => {
  try {
    return NodeCrypto.createHash("sha256").update(NodeFS.readFileSync(file)).digest("hex");
  } catch {
    return null;
  }
};
const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};
const harnessNote = (root: string): string | null => {
  try {
    return NodeFS.readFileSync(NodePath.join(root, HARNESS_NOTE), "utf8");
  } catch {
    return null;
  }
};
const choiceMetadata = (
  root: string,
): { edition?: string; extensions?: Array<{ id: string }>; agents?: { path?: string } } | null => {
  try {
    return JSON.parse(
      NodeFS.readFileSync(NodePath.join(root, ".bridgecode/installation.json"), "utf8"),
    );
  } catch {
    return null;
  }
};
/**
 * Moves each managed file whose bytes differ from its install record to `<file>.backup` (a free
 * numbered name when taken), so the install that follows writes the method's file in its place.
 * Returns the backups' paths, relative to the project.
 */
const keepEditedManagedFiles = (root: string): string[] => {
  const metadata = parseJson(
    (() => {
      try {
        return NodeFS.readFileSync(NodePath.join(root, ".bridgecode/installation.json"), "utf8");
      } catch {
        return "null";
      }
    })(),
  ) as { managedFiles?: Record<string, string> } | null;
  const kept: string[] = [];
  for (const [p, hash] of Object.entries(metadata?.managedFiles ?? {})) {
    const file = NodePath.resolve(root, p);
    const relative = NodePath.relative(root, file);
    if (relative.startsWith("..") || NodePath.isAbsolute(relative)) continue;
    const actual = fileSha(file);
    if (actual === null || actual === hash) continue;
    let backup = `${p}.backup`;
    for (let n = 2; NodeFS.existsSync(NodePath.join(root, backup)); n++) backup = `${p}.backup${n}`;
    NodeFS.renameSync(file, NodePath.join(root, backup));
    kept.push(backup);
  }
  return kept;
};
const doctorOk = (text: string): boolean => {
  try {
    return (JSON.parse(text) as { ok?: boolean }).ok === true;
  } catch {
    return false;
  }
};
const migrateLegacyFiles = (root: string): string | null => {
  try {
    const meta = JSON.parse(
      NodeFS.readFileSync(NodePath.join(root, ".bridgecode/app-installation.json"), "utf8"),
    ) as { files: Record<string, string> };
    for (const [p, hash] of Object.entries(meta.files)) {
      const target = NodePath.resolve(root, p);
      if (
        NodePath.relative(root, target).startsWith("..") ||
        NodePath.isAbsolute(NodePath.relative(root, target)) ||
        p.replaceAll("\\", "/").startsWith("agentic/")
      )
        continue;
      if (fileSha(target) === hash) NodeFS.rmSync(target);
    }
    NodeFS.rmSync(NodePath.join(root, ".bridgecode/app-installation.json"), { force: true });
    NodeFS.rmSync(NodePath.join(root, ".bridgecode/app-policy.md"), { force: true });
    return null;
  } catch (cause) {
    return String(cause);
  }
};

export const makeInstaller = (input: {
  readonly package: AppPackage;
  readonly publicKeyPem: string;
}) =>
  Effect.sync(() => {
    const locks = new Map<string, Semaphore.Semaphore>();
    const locked = (
      projectRoot: string,
      action: (root: string) => Effect.Effect<InstallNotice>,
    ): Effect.Effect<InstallNotice> => {
      const root = realPath(projectRoot);
      if (root === null)
        return Effect.succeed(failure(`The project folder ${projectRoot} is missing.`));
      const key = root.toLowerCase();
      let lock = locks.get(key);
      if (!lock) {
        lock = Semaphore.makeUnsafe(1);
        locks.set(key, lock);
      }
      return lock.withPermits(1)(action(root));
    };
    const cli = (root: string, ...args: string[]) =>
      runProcess(process.execPath, [input.package.cli, ...args, "--project", root, "--json"], root);
    const doctor = Effect.fn("BridgecodeSpine.doctor")(function* (root: string, wrote = 0) {
      const r = yield* cli(root, "doctor");
      const ok = doctorOk(r.stdout);
      return r.status === 0 && ok
        ? ({ state: "ready", notice: "Bridgecode is ready.", wrote } satisfies InstallNotice)
        : ({
            state: "failed",
            notice: `Bridgecode doctor failed: ${r.stderr.trim() || r.stdout.trim() || "no report"}`,
            next,
            wrote,
          } satisfies InstallNotice);
    });
    const run = Effect.fn("BridgecodeSpine.installCli")(function* (root: string, args: string[]) {
      const r = yield* cli(root, ...args);
      if (r.status !== 0)
        return failure(r.stderr.trim() || r.stdout.trim() || "Bridgecode command failed.");
      const write = yield* Effect.try({
        try: () => writeAtomic(NodePath.join(root, RECEIPT_PUBLIC_KEY), input.publicKeyPem),
        catch: (cause) => String(cause),
      }).pipe(Effect.result);
      if (write._tag === "Failure") return failure(write.failure);
      return yield* doctor(root, 1);
    });
    /** The engine refuses every command while a role is unknown to it, so none is ever written. */
    const unknownRole = (roles: RoleModels | undefined) =>
      Object.keys(roles ?? {}).find((role) => !(ROLES as readonly string[]).includes(role));
    const saveRoles = Effect.fn("BridgecodeSpine.saveRoles")(function* (
      root: string,
      roles: RoleModels | undefined,
      result: InstallNotice,
    ) {
      if (roles === undefined || result.state !== "ready") return result;
      const saved = yield* Effect.try({
        try: () => writeRoleModels(root, roles),
        catch: (cause) => String(cause),
      }).pipe(Effect.result);
      return saved._tag === "Failure"
        ? failure(`Could not save the models by role: ${saved.failure}`)
        : result;
    });
    const finishChoice = Effect.fn("BridgecodeSpine.finishChoice")(function* (
      root: string,
      edition: InstallChoice["edition"],
      result: InstallNotice,
    ) {
      if (result.state !== "ready") return result;
      const saved = yield* Effect.try({
        try: () => {
          const note = NodePath.join(root, HARNESS_NOTE);
          const before = harnessNote(root);
          if (edition !== "custom") {
            if (before !== null && harnessState(before) !== null)
              NodeFS.writeFileSync(note, retireHarnessNote(before));
            return result;
          }
          NodeFS.mkdirSync(NodePath.dirname(note), { recursive: true });
          NodeFS.writeFileSync(note, startHarnessNote(before));
          const metadata = choiceMetadata(root);
          const path = metadata?.agents?.path;
          const instructions =
            path === "AGENTS.md" || path === "CLAUDE.md"
              ? path
              : metadata?.edition === "codex"
                ? "AGENTS.md"
                : "CLAUDE.md";
          const adaptation: TaskContinuation = {
            slug: "Adapt Bridgecode",
            archivePath: HARNESS_NOTE,
            firstMessage: adaptMessage(instructions),
          };
          return { ...result, continuations: [...(result.continuations ?? []), adaptation] };
        },
        catch: (cause) => String(cause),
      }).pipe(Effect.result);
      return saved._tag === "Failure"
        ? failure(`Could not update the harness note: ${saved.failure}`)
        : saved.success;
    });
    /** Installing where it already is changes no edition, so only asking for Custom does anything. */
    const installed = (root: string, edition: InstallChoice["edition"], result: InstallNotice) =>
      edition === "custom" ? finishChoice(root, edition, result) : Effect.succeed(result);
    // An update affects tasks of an older flow; an edition or profile change replaces the policy
    // and roles every open task runs on, so it affects them all.
    const held = Effect.fn("BridgecodeSpine.heldUpdate")(function* (root: string, allOpen = false) {
      if (!NodeFS.existsSync(NodePath.join(root, ".bridgecode/engine/engine.mjs"))) return null;
      const listing = yield* Effect.try({
        try: () => {
          const dir = NodePath.join(root, "agentic", "tasks");
          return NodeFS.existsSync(dir)
            ? NodeFS.readdirSync(dir, { withFileTypes: true })
                .filter((entry) => entry.isDirectory())
                .map((entry) => entry.name)
            : [];
        },
        catch: (cause) => String(cause),
      }).pipe(Effect.result);
      if (listing._tag === "Failure") return failure(listing.failure);
      const open = listing.success.flatMap((slug) => {
        const statePath = NodePath.join(root, "agentic", "tasks", slug, "state.json");
        let data: { state?: unknown; version?: unknown; brief?: unknown; reason?: unknown } | null =
          null;
        try {
          data = parseJson(NodeFS.readFileSync(statePath, "utf8")) as {
            state?: unknown;
            version?: unknown;
            brief?: unknown;
            reason?: unknown;
          } | null;
        } catch {
          /* Report the task even if its goal is unreadable. */
        }
        const state = typeof data?.state === "string" ? data.state : "unreadable";
        if (
          ["DONE", "STOPPED"].includes(state.toUpperCase()) ||
          (!allOpen && state !== "unreadable" && data?.version === PINNED_VERSION)
        )
          return [];
        let goal =
          typeof data?.brief === "string" && data.brief.trim()
            ? data.brief
            : typeof data?.reason === "string"
              ? data.reason
              : "";
        if (!goal) {
          try {
            for (const line of NodeFS.readFileSync(
              NodePath.join(NodePath.dirname(statePath), "log.jsonl"),
              "utf8",
            ).split(/\r?\n/u)) {
              const record = parseJson(line) as {
                ev?: unknown;
                snap?: { reason?: unknown };
              } | null;
              if (record?.ev === "init" && typeof record.snap?.reason === "string") {
                goal = record.snap.reason;
                break;
              }
            }
          } catch {
            /* The task remains held without a goal. */
          }
        }
        return [{ slug, state, goal }];
      });
      return open.length
        ? ({
            state: "update-held",
            notice: `A change would affect open tasks: ${open.map((task) => `${task.slug}: ${task.state}`).join(", ")}`,
            next,
            wrote: 0,
            tasks: open,
          } satisfies InstallNotice)
        : null;
    });
    const resolveTasks = Effect.fn("BridgecodeSpine.resolveTasks")(function* (
      root: string,
      fates?: readonly TaskFate[],
      allOpen = false,
    ) {
      const hold = yield* held(root, allOpen);
      if (hold !== null && hold.state !== "update-held")
        return { notice: hold, continuations: [] as TaskContinuation[] };
      const tasks = hold?.tasks ?? [];
      if (
        (fates?.length ?? 0) !== tasks.length ||
        tasks.some(
          (task) =>
            fates?.filter(
              (entry) =>
                entry.slug === task.slug && ["now", "later", "not-needed"].includes(entry.fate),
            ).length !== 1,
        )
      )
        return {
          notice: hold ?? failure("The selected tasks no longer match the open tasks."),
          continuations: [] as TaskContinuation[],
        };

      // Read every state and check destinations before moving any task.
      const preflight = yield* Effect.try({
        try: () => {
          return tasks.map((task) => {
            const fate = fates!.find((entry) => entry.slug === task.slug)!;
            if (
              fate.fate !== "not-needed" &&
              NodeFS.existsSync(NodePath.join(root, ".bridgecode", "archive", task.slug))
            )
              throw new Error(`Task archive already exists: ${task.slug}`);
            const state = decodeTaskCalls(
              NodeFS.readFileSync(
                NodePath.join(root, "agentic", "tasks", task.slug, "state.json"),
                "utf8",
              ),
            );
            if (state._tag === "None")
              throw new Error(`Could not read ${task.slug}: state.json is not a task state`);
            return state.value;
          });
        },
        catch: (cause) => String(cause),
      }).pipe(Effect.result);
      if (preflight._tag === "Failure")
        return { notice: failure(preflight.failure), continuations: [] as TaskContinuation[] };

      const continuations: TaskContinuation[] = [];
      const today = DateTime.formatIso(yield* DateTime.now).slice(0, 10);
      for (const [index, task] of tasks.entries()) {
        const fate = fates!.find((entry) => entry.slug === task.slug)!.fate;
        const taskDir = NodePath.join(root, "agentic", "tasks", task.slug);
        const tempDir = NodePath.join(root, "temporary", task.slug);
        const applied = yield* Effect.try({
          try: () => {
            const archivePath = `.bridgecode/archive/${task.slug}`;
            if (fate !== "not-needed") {
              const archive = NodePath.join(root, ".bridgecode", "archive", task.slug);
              NodeFS.mkdirSync(archive, { recursive: true });
              for (const name of ["runs", "out"]) {
                const source = NodePath.join(tempDir, name);
                if (NodeFS.existsSync(source))
                  NodeFS.cpSync(source, NodePath.join(archive, name), { recursive: true });
              }
              NodeFS.renameSync(taskDir, NodePath.join(archive, "task"));
              if (fate === "now")
                continuations.push({
                  slug: task.slug,
                  archivePath,
                  firstMessage: `Start a new Bridgecode task from archived task ${task.slug} at ${archivePath}.`,
                });
              else {
                // oxlint-disable-next-line effecttsgo/global-json-in-effect -- quote the recorded goal as one line.
                const line = `- ${JSON.stringify(task.goal)} (archived at ${archivePath})\n`;
                const rubric = NodePath.join(root, "agentic", "rubric.md");
                if (NodeFS.existsSync(rubric)) {
                  const content = NodeFS.readFileSync(rubric, "utf8");
                  const heading = /^## Backlog[^\S\r\n]*\r?\n/m;
                  NodeFS.writeFileSync(
                    rubric,
                    heading.test(content)
                      ? content.replace(heading, (match) => match + line)
                      : `${content.trimEnd()}\n\n## Backlog\n${line}`,
                  );
                } else {
                  NodeFS.mkdirSync(NodePath.join(root, "temporary"), { recursive: true });
                  NodeFS.appendFileSync(NodePath.join(root, "temporary", "backlog-tasks.md"), line);
                }
              }
            } else {
              NodeFS.rmSync(taskDir, { recursive: true, force: true });
              NodeFS.mkdirSync(NodePath.join(root, "temporary"), { recursive: true });
              NodeFS.appendFileSync(
                NodePath.join(root, "temporary", "discarded-tasks.md"),
                `${today} ${task.slug}: ${task.goal.replace(/\s+/g, " ")}\n`,
              );
            }
          },
          catch: (cause) => String(cause),
        }).pipe(Effect.result);
        if (applied._tag === "Failure")
          return {
            notice: failure(`Could not process ${task.slug}: ${applied.failure}`),
            continuations,
          };
        for (const [id, call] of Object.entries(preflight.success[index]!.calls ?? {})) {
          if (call.worktree && NodeFS.existsSync(call.worktree)) {
            const removed = yield* git(root, "worktree", "remove", "--force", call.worktree);
            if (removed.status !== 0)
              return {
                notice: failure(
                  `Could not remove ${call.worktree}: ${removed.stderr || removed.stdout}`,
                ),
                continuations,
              };
          }
          const branch = `bc/${task.slug}-${id}`;
          const exists = yield* git(
            root,
            "show-ref",
            "--verify",
            "--quiet",
            `refs/heads/${branch}`,
          );
          if (exists.status === 0) {
            const removed = yield* git(root, "branch", "-D", branch);
            if (removed.status !== 0)
              return {
                notice: failure(`Could not remove ${branch}: ${removed.stderr || removed.stdout}`),
                continuations,
              };
          }
        }
        const branch = `bc/${task.slug}`;
        const current = yield* git(root, "symbolic-ref", "--quiet", "--short", "HEAD");
        if (current.status === 0 && current.stdout.trim() === branch) {
          const detached = yield* git(root, "checkout", "--detach");
          if (detached.status !== 0)
            return {
              notice: failure(`Could not leave ${branch}: ${detached.stderr || detached.stdout}`),
              continuations,
            };
        }
        const exists = yield* git(root, "show-ref", "--verify", "--quiet", `refs/heads/${branch}`);
        if (exists.status === 0) {
          const changed = yield* fate === "not-needed"
            ? git(root, "branch", "-D", branch)
            : git(root, "branch", "-m", branch, `bc-archive/${task.slug}`);
          if (changed.status !== 0)
            return {
              notice: failure(
                `Could not ${fate === "not-needed" ? "remove" : "archive"} ${branch}: ${changed.stderr || changed.stdout}`,
              ),
              continuations,
            };
        }
        NodeFS.rmSync(tempDir, { recursive: true, force: true });
      }
      return { notice: null, continuations };
    });
    const check = Effect.fn("BridgecodeSpine.checkInstall")(function* (
      root: string,
      auto: boolean,
    ) {
      if (NodeFS.existsSync(NodePath.join(root, ".bridgecode/transaction.json")))
        return {
          state: "interrupted",
          notice: "A Bridgecode transaction is pending.",
          next,
          wrote: 0,
        } satisfies InstallNotice;
      const version = installedVersion(root);
      if (
        version === null &&
        NodeFS.existsSync(NodePath.join(root, ".bridgecode/installation.json"))
      )
        return {
          state: "incompatible",
          notice: "An unrecognized Bridgecode installation was found.",
          next,
          wrote: 0,
        } satisfies InstallNotice;
      if (version !== null) {
        if (!APP_VERSION_PATTERN.test(version))
          return {
            state: "incompatible",
            notice: "A terminal Bridgecode installation was found.",
            next,
            wrote: 0,
          } satisfies InstallNotice;
        if (version === APP_PACKAGE_VERSION) return yield* doctor(root);
        // A folder the user left as it is (or automatic install off) is updated only from the Engine section.
        if (!auto)
          return {
            state: "manual",
            notice: `Bridgecode in this folder is ${version}; the app's is ${APP_PACKAGE_VERSION}.`,
            next,
            wrote: 0,
          } satisfies InstallNotice;
        const hold = yield* held(root);
        if (hold !== null) return hold;
        return yield* run(root, ["update"]);
      }
      for (const name of [".cheapgpt", ".cloop"])
        if (NodeFS.existsSync(NodePath.join(root, name)))
          return {
            state: "incompatible",
            notice: `A standalone ${name} installation was found.`,
            next,
            wrote: 0,
          } satisfies InstallNotice;
      if (NodeFS.existsSync(NodePath.join(root, ".bridgecode/app-installation.json"))) {
        const hold = yield* held(root);
        if (hold !== null) return hold;
        return yield* migrate(root);
      }
      return {
        state: auto ? "offer" : "manual",
        notice: "Bridgecode is not installed in this folder.",
        next,
        wrote: 0,
      } satisfies InstallNotice;
    });
    const migrate = Effect.fn("BridgecodeSpine.migrate")(function* (root: string) {
      const error = migrateLegacyFiles(root);
      if (error !== null) return failure(`Migration failed: ${error}`);
      const repository = yield* ensureRepository(root);
      if (repository !== null)
        return failure(`Could not create the local Git repository: ${repository}`);
      return yield* run(root, [
        "install",
        "--edition",
        "fusion",
        "--extension",
        "cheapgpt:cheap",
        "--no-hooks",
      ]);
    });
    return {
      open: ({ projectRoot, autoInstall }) =>
        locked(projectRoot, (root) => check(root, autoInstall)),
      install: ({ projectRoot, edition = "fusion", extensions = [], roles }) =>
        locked(projectRoot, (root) =>
          Effect.gen(function* () {
            const unknown = unknownRole(edition === "custom" ? undefined : roles);
            if (unknown !== undefined) return failure(`The engine has no role ${unknown}.`);
            if (installedVersion(root) === APP_PACKAGE_VERSION)
              return yield* installed(root, edition, yield* doctor(root));
            const existing = yield* check(root, true);
            if (existing.state !== "offer" && existing.state !== "manual")
              return yield* installed(root, edition, existing);
            const repository = yield* ensureRepository(root);
            if (repository !== null)
              return failure(`Could not create the local Git repository: ${repository}`);
            const result = yield* run(root, [
              "install",
              "--edition",
              edition === "custom" ? "codex" : edition,
              ...(edition === "custom"
                ? ["--no-extensions"]
                : extensions.flatMap((x) => ["--extension", x])),
              "--no-hooks",
            ]);
            return yield* finishChoice(
              root,
              edition,
              edition === "custom" ? result : yield* saveRoles(root, roles, result),
            );
          }),
        ),
      repair: ({ projectRoot, fates }) =>
        locked(projectRoot, (root) =>
          Effect.gen(function* () {
            const resolution = yield* resolveTasks(root, fates);
            if (resolution.notice !== null) return resolution.notice;
            if (NodeFS.existsSync(NodePath.join(root, ".bridgecode/transaction.json"))) {
              const recovered = yield* cli(root, "recover");
              if (recovered.status !== 0)
                return failure(recovered.stderr.trim() || recovered.stdout.trim());
            }
            const kept = yield* Effect.try({
              try: () => keepEditedManagedFiles(root),
              catch: (cause) => String(cause),
            }).pipe(Effect.result);
            if (kept._tag === "Failure")
              return failure(`Could not keep your edited files: ${kept.failure}`);
            const metadata = choiceMetadata(root);
            const extensions = metadata?.extensions?.map((entry) => entry.id) ?? [];
            const repaired = yield* run(root, [
              "install",
              "--edition",
              metadata?.edition ?? "fusion",
              ...(extensions.length
                ? extensions.flatMap((x) => ["--extension", x])
                : ["--no-extensions"]),
              "--no-hooks",
            ]);
            const result =
              kept.success.length === 0
                ? repaired
                : {
                    ...repaired,
                    notice: `${repaired.notice} Your edited files were kept beside them: ${kept.success.join(", ")}.`,
                  };
            return { ...result, continuations: resolution.continuations };
          }),
        ),
      confirmUpdate: ({ projectRoot, fates }) =>
        locked(projectRoot, (root) =>
          Effect.gen(function* () {
            const resolution = yield* resolveTasks(root, fates);
            if (resolution.notice !== null) return resolution.notice;
            const result = !NodeFS.existsSync(
              NodePath.join(root, ".bridgecode/app-installation.json"),
            )
              ? yield* run(root, ["update"])
              : yield* migrate(root);
            return { ...result, continuations: resolution.continuations };
          }),
        ),
      engineReport: Effect.fn("BridgecodeSpine.engineReportInternal")(function* ({ projectRoot }) {
        const read = (file: string): unknown => {
          try {
            return JSON.parse(NodeFS.readFileSync(NodePath.join(projectRoot, file), "utf8"));
          } catch {
            return null;
          }
        };
        const metadata = read(".bridgecode/installation.json") as {
          version?: string;
          edition?: string;
          extensions?: Array<{ id: string }>;
        } | null;
        const data = read(".bridgecode/engine/roles.json") as {
          edition?: string;
          roles?: Record<string, Array<Record<string, unknown>>>;
        } | null;
        const overrides = read(ROLE_OVERRIDES) as Record<
          string,
          { model?: string; effort?: string }
        > | null;
        const roles: Record<string, unknown> = { ...data?.roles };
        for (const [role, override] of Object.entries(overrides ?? {})) {
          const rows = data?.roles?.[role]?.length
            ? data.roles[role]!
            : [
                {
                  model: "root",
                  effort: "root",
                  spawn:
                    data?.edition === "codex"
                      ? "spawn_agent"
                      : data?.edition === "claude" ||
                          data?.edition === "fusion" ||
                          data?.edition === "exp"
                        ? "Agent tool"
                        : "native",
                  context: "fresh",
                  claim: "core default",
                  source: "core",
                },
              ];
          roles[role] = rows.map((row) => ({
            ...row,
            ...(override.model ? { model: override.model } : {}),
            ...(override.effort ? { effort: override.effort } : {}),
            source: String(row.source || "core") + "+override",
          }));
        }
        if (data)
          for (const role of ROLES) {
            if (!Array.isArray(roles[role]) || (roles[role] as unknown[]).length === 0)
              roles[role] = [
                {
                  model: "root",
                  effort: "root",
                  spawn:
                    data.edition === "codex"
                      ? "spawn_agent"
                      : data.edition === "claude" ||
                          data.edition === "fusion" ||
                          data.edition === "exp"
                        ? "Agent tool"
                        : "native",
                  context: "fresh",
                  claim: "core default",
                  source: "core",
                },
              ];
          }
        const result = yield* cli(projectRoot, "doctor");
        const doctor = parseJson(result.stdout) ?? {
          ok: false,
          error: result.stderr || result.stdout,
        };
        // the engine's active task and its state, one line
        const tasks = metadata ? yield* runEngine(projectRoot, ["status", "--line"]) : null;
        const harness = metadata?.version ? harnessState(harnessNote(projectRoot)) : null;
        return {
          installedVersion: metadata?.version ?? null,
          bundledVersion: APP_PACKAGE_VERSION,
          edition:
            harness !== null
              ? "custom"
              : metadata?.edition === "exp"
                ? "fusion"
                : (metadata?.edition ?? null),
          harness,
          extensions: (metadata?.extensions ?? []).map((entry) => entry.id),
          roles,
          doctor,
          tasks: tasks?.stdout ?? "",
        };
      }),
      changeChoice: ({ projectRoot, edition = "fusion", extensions = [], roles, fates }) =>
        locked(projectRoot, (root) =>
          Effect.gen(function* () {
            const metadata = choiceMetadata(root);
            if (metadata === null)
              return failure(
                "Bridgecode is not installed or its installation record is unreadable.",
              );
            // What is installed stays as it is, its extensions and models by role included, so choosing
            // the edition again brings all of it back. The engine may also be newer than the app's.
            if (edition === "custom")
              return yield* finishChoice(root, edition, {
                state: "ready",
                notice: "Bridgecode is ready to adapt.",
                wrote: 0,
              });
            const unknown = unknownRole(roles);
            if (unknown !== undefined) return failure(`The engine has no role ${unknown}.`);
            const sameEdition =
              (metadata.edition === "exp" ? "fusion" : metadata.edition) ===
              (edition === "exp" ? "fusion" : edition);
            const current = (metadata.extensions ?? []).map((entry) => entry.id).sort();
            if (
              sameEdition &&
              current.join("\0") ===
                extensions
                  .map((x) => x.replace(":", "-"))
                  .sort()
                  .join("\0")
            )
              return yield* finishChoice(
                root,
                edition,
                yield* saveRoles(
                  root,
                  roles,
                  // Leaving Custom for what is installed changes none of it, and the app's doctor
                  // refuses an engine of another version.
                  harnessState(harnessNote(root)) === null
                    ? yield* doctor(root)
                    : { state: "ready", notice: "Bridgecode is ready.", wrote: 0 },
                ),
              );
            const resolution = yield* resolveTasks(root, fates, true);
            if (resolution.notice !== null) return resolution.notice;
            if (!sameEdition) {
              const removed = yield* cli(root, "uninstall");
              if (removed.status !== 0)
                return failure(
                  removed.stderr.trim() || removed.stdout.trim() || "Uninstall failed.",
                );
            }
            const result = yield* run(root, [
              "install",
              "--edition",
              edition,
              ...(extensions.length
                ? extensions.flatMap((x) => ["--extension", x])
                : ["--no-extensions"]),
              "--no-hooks",
            ]);
            return yield* finishChoice(root, edition, {
              ...(yield* saveRoles(root, roles, result)),
              continuations: resolution.continuations,
            });
          }),
        ),
      uninstall: ({ projectRoot, fates }) =>
        locked(projectRoot, (root) =>
          Effect.gen(function* () {
            if (choiceMetadata(root) === null) return failure("Bridgecode is not installed here.");
            const resolution = yield* resolveTasks(root, fates, true);
            if (resolution.notice !== null) return resolution.notice;
            const removed = yield* cli(root, "uninstall");
            if (removed.status !== 0)
              return failure(removed.stderr.trim() || removed.stdout.trim() || "Uninstall failed.");
            clearInstall(root);
            return yield* finishChoice(root, undefined, {
              state: "ready",
              notice: "Bridgecode was removed from this project.",
              wrote: 1,
            });
          }),
        ),
    } satisfies Installer;
  });

const bundledPackageRoot = (): string | null => {
  const configured = process.env.BRIDGECODE_PACKAGE_ROOT;
  if (configured !== undefined) return configured;
  const beside = NodePath.join(NodePath.dirname(process.execPath), "resources", "bridgecode");
  return NodeFS.existsSync(NodePath.join(beside, "engine", "engine.mjs")) ? beside : null;
};
const unavailable = (reason: string): InstallNotice =>
  failure(`This installation cannot set up Bridgecode: ${reason}`);
const DELEGATION_GUIDANCE =
  "Use the app's native delegation: bridgecode_dispatch for engine calls, delegate_task only outside an active task.";
export function writeAgentShims(dir: string): void {
  const message = DELEGATION_GUIDANCE;
  for (const name of ["codex", "claude"]) {
    NodeFS.writeFileSync(
      NodePath.join(dir, `${name}.cmd`),
      `@echo ${message} 1>&2\r\n@exit /b 1\r\n`,
    );
    NodeFS.writeFileSync(
      NodePath.join(dir, `${name}.bat`),
      `@echo ${message} 1>&2\r\n@exit /b 1\r\n`,
    );
    NodeFS.writeFileSync(
      NodePath.join(dir, name),
      `#!/bin/sh\nprintf '%s\\n' "${message}" >&2\nexit 1\n`,
      { mode: 0o755 },
    );
    NodeFS.chmodSync(NodePath.join(dir, name), 0o755);
  }
}
export function prepareBridgecodeBin(stateDir: string): void {
  nodeShimDir = NodePath.join(stateDir, "bridgecode", "bin");
  NodeFS.mkdirSync(nodeShimDir, { recursive: true });
  writeAgentShims(nodeShimDir);
  // An agent sandbox may not read the app's install folder, so the launcher never shadows a real Node.
  NodeFS.rmSync(NodePath.join(nodeShimDir, "node.cmd"), { force: true });
  nodeFallbackDir = NodePath.join(stateDir, "bridgecode", "node");
  NodeFS.mkdirSync(nodeFallbackDir, { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(nodeFallbackDir, "node.cmd"),
    `@set ELECTRON_RUN_AS_NODE=1\r\n@"${process.execPath}" %*\r\n`,
  );
}
let liveInstaller: Installer | null = null;
const installerFor = Effect.fn("BridgecodeSpine.installerFor")(function* (stateDir: string) {
  if (nodeShimDir === undefined) {
    yield* Effect.sync(() => prepareBridgecodeBin(stateDir));
  }
  if (liveInstaller !== null) return liveInstaller;
  const root = bundledPackageRoot();
  if (root === null) return unavailable("its bundled method is missing.");
  const result = yield* Effect.try({
    try: () =>
      buildAppPackageSync({
        packageRoot: root,
        outDir: NodePath.join(stateDir, "bridgecode", "package"),
      }),
    catch: (cause) => String(cause),
  }).pipe(Effect.result);
  if (result._tag === "Failure") return unavailable(result.failure);
  liveInstaller = yield* makeInstaller({
    package: result.success,
    publicKeyPem: receiptKeys(stateDir).publicKeyPem,
  });
  return liveInstaller;
});
const report = (projectRoot: string, notice: InstallNotice) =>
  notice.state === "ready"
    ? Effect.void
    : (notice.state === "failed" ? Effect.logError : Effect.logWarning)(
        `Bridgecode: ${notice.notice} ${notice.next}`,
        { projectRoot },
      );
const operation = Effect.fn("BridgecodeSpine.operation")(function* (
  stateDir: string,
  projectRoot: string,
  apply: (installer: Installer) => Effect.Effect<InstallNotice>,
) {
  const installer = yield* installerFor(stateDir);
  const notice = "open" in installer ? yield* apply(installer) : installer;
  yield* report(projectRoot, notice);
  return notice;
});
const projectMark = (stateDir: string, kind: "declined" | "offered", projectRoot: string) =>
  NodePath.join(
    stateDir,
    "bridgecode",
    kind,
    NodeCrypto.createHash("sha256")
      .update((realPath(projectRoot) ?? projectRoot).toLowerCase())
      .digest("hex"),
  );
const declinePath = (stateDir: string, projectRoot: string) =>
  projectMark(stateDir, "declined", projectRoot);
/** The countdown's length: the server starts an offered install no sooner, on its own clock (G9.C1). */
const COUNTDOWN_MS = 5_000;
export const declineProject = (input: {
  readonly stateDir: string;
  readonly projectRoot: string;
}) =>
  Effect.sync(() => {
    const file = declinePath(input.stateDir, input.projectRoot);
    NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
    NodeFS.writeFileSync(file, "declined\n");
    // A cancel ends the countdown: a later install from the Engine section starts at once.
    NodeFS.rmSync(projectMark(input.stateDir, "offered", input.projectRoot), { force: true });
  });
export const openProject = Effect.fn("BridgecodeSpine.openProject")(function* (input: {
  readonly stateDir: string;
  readonly projectRoot: string;
  readonly autoInstall: boolean;
}) {
  const declined = NodeFS.existsSync(declinePath(input.stateDir, input.projectRoot));
  const notice = yield* operation(input.stateDir, input.projectRoot, (i) =>
    i.open({ ...input, autoInstall: input.autoInstall && !declined }),
  );
  // A folder the user cancelled or left as it is shows no popup; the Engine section still reports it.
  if (declined && notice.state !== "ready") return { ...notice, declined: true as const };
  if (notice.state !== "offer") return notice;
  const repo = yield* git(input.projectRoot, "rev-parse", "--show-toplevel");
  const gitContext: "root" | "inside" | "none" =
    repo.status !== 0
      ? "none"
      : realPath(repo.stdout.trim())?.toLowerCase() === realPath(input.projectRoot)?.toLowerCase()
        ? "root"
        : "inside";
  yield* Effect.logInfo("Bridgecode install offer shown", { projectRoot: input.projectRoot });
  // The countdown runs from the offer as shown, never from before it.
  const offeredAt = yield* Clock.currentTimeMillis;
  yield* Effect.sync(() => {
    const file = projectMark(input.stateDir, "offered", input.projectRoot);
    NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
    NodeFS.writeFileSync(
      file,
      `${offeredAt}
`,
    );
  });
  return { ...notice, gitContext };
});
export const installProject = Effect.fn("BridgecodeSpine.installProject")(function* (
  input: InstallChoice & { readonly stateDir: string },
) {
  // An offered folder keeps its countdown whatever the client does: the install waits out the rest.
  const offer = projectMark(input.stateDir, "offered", input.projectRoot);
  const offeredAt = yield* Effect.sync(() => {
    try {
      return Number(NodeFS.readFileSync(offer, "utf8"));
    } catch {
      return null;
    }
  });
  if (offeredAt !== null && Number.isFinite(offeredAt)) {
    const left = offeredAt + COUNTDOWN_MS - (yield* Clock.currentTimeMillis);
    if (left > 0) yield* Effect.sleep(left);
  }
  yield* Effect.sync(() => NodeFS.rmSync(offer, { force: true }));
  yield* Effect.logInfo("Bridgecode install started", { projectRoot: input.projectRoot });
  const result = yield* operation(input.stateDir, input.projectRoot, (i) => i.install(input));
  if (result.state === "ready")
    yield* Effect.sync(() =>
      NodeFS.rmSync(declinePath(input.stateDir, input.projectRoot), { force: true }),
    );
  return result;
});
export const changeChoice = (
  input: InstallChoice & {
    readonly stateDir: string;
    readonly fates?: readonly TaskFate[] | undefined;
  },
) => operation(input.stateDir, input.projectRoot, (i) => i.changeChoice(input));
/** Removes the engine and remembers it, so opening the folder again does not offer to install it. */
export const uninstallProject = Effect.fn("BridgecodeSpine.uninstallProject")(function* (input: {
  readonly stateDir: string;
  readonly projectRoot: string;
  readonly fates?: readonly TaskFate[] | undefined;
}) {
  const result = yield* operation(input.stateDir, input.projectRoot, (i) => i.uninstall(input));
  if (result.state === "ready") yield* declineProject(input);
  return result;
});
export const engineReport = Effect.fn("BridgecodeSpine.engineReport")(function* (input: {
  readonly stateDir: string;
  readonly projectRoot: string;
}) {
  const installer = yield* installerFor(input.stateDir);
  if (!("open" in installer)) return null;
  return yield* installer.engineReport(input);
});
export const repairProject = (input: {
  readonly stateDir: string;
  readonly projectRoot: string;
  readonly fates?: readonly TaskFate[];
}) => operation(input.stateDir, input.projectRoot, (i) => i.repair(input));
export const confirmUpdate = (input: {
  readonly stateDir: string;
  readonly projectRoot: string;
  readonly confirmed: boolean;
  readonly fates?: readonly TaskFate[];
}) =>
  input.confirmed
    ? operation(input.stateDir, input.projectRoot, (i) => i.confirmUpdate(input))
    : Effect.succeed(failure("The update was not confirmed."));
