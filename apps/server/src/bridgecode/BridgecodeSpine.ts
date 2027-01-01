// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-json-in-effect -- local files and processes.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as Clock from "effect/Clock";
import { isDelegatedAppThread } from "@t3tools/contracts/orchestrationV2";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import { APP_PACKAGE_VERSION, loadAppPackage, type AppPackage } from "./appPackage.ts";
import {
  adaptMessage,
  HARNESS_NOTE,
  isAdaptMessage,
  harnessState,
  retireHarnessNote,
  startHarnessNote,
} from "./customHarness.ts";

const readText = (file: string): string | null => {
  try {
    return NodeFS.readFileSync(file, "utf8");
  } catch {
    return null;
  }
};
const writeAtomic = (file: string, text: string) => {
  NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${NodeCrypto.randomBytes(4).toString("hex")}.tmp`;
  NodeFS.writeFileSync(temp, text);
  NodeFS.renameSync(temp, file);
};

const realPath = (file: string): string | null => {
  try {
    return NodeFS.realpathSync.native(file);
  } catch {
    return null;
  }
};

interface ProcessResult {
  readonly status: number;
  readonly stdout: string;
  readonly stderr: string;
}

const runProcess = (
  file: string,
  args: ReadonlyArray<string>,
  cwd: string,
  input?: { readonly text: string; readonly timeout: number },
) =>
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
        env: {
          ...process.env,
          ELECTRON_RUN_AS_NODE: "1",
          ...(input === undefined ? {} : { BRIDGECODE_PROJECT: cwd }),
        },
        timeout: input?.timeout ?? 0,
      },
      (error, stdout, stderr) => {
        const code = error === null ? 0 : typeof error.code === "number" ? error.code : 1;
        // A spawn failure (no such program) has a string code; it is a failed run all the same.
        const reason = typeof error?.code === "number" ? "" : (error?.message ?? "");
        resume(Effect.succeed({ status: code, stdout, stderr: stderr || reason }));
      },
    );
    child.stdin?.on("error", () => {});
    child.stdin?.end(input?.text);
    return Effect.sync(() => {
      child.kill();
    });
  });

const git = (cwd: string, ...args: ReadonlyArray<string>) => runProcess("git", args, cwd);
export const isBridgecodeProject = (cwd: string): boolean => installedVersion(cwd) !== null;

/** The folder with the installation: this one, an ancestor, or the repository's main checkout. */
function bridgecodeProjectOf(cwd: string | null | undefined): string | null {
  if (cwd == null) return null;
  for (let dir = NodePath.resolve(cwd); ; dir = NodePath.dirname(dir)) {
    if (NodeFS.existsSync(NodePath.join(dir, ".bridgecode", "installation.json"))) return dir;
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
  if (common.status !== 0) return null;
  const gitDir = common.stdout.trim();
  const main = NodePath.resolve(NodePath.dirname(gitDir));
  return NodePath.basename(gitDir).toLowerCase() === ".git" &&
    NodeFS.existsSync(NodePath.join(main, ".bridgecode", "installation.json"))
    ? main
    : null;
}
export const belongsToBridgecodeProject = (cwd: string | null | undefined): boolean =>
  bridgecodeProjectOf(cwd) !== null;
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
  readonly retired?: boolean;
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
};
export type EngineReport = {
  readonly installedVersion: string | null;
  readonly bundledVersion: string;
  readonly edition: string | null;
  /** With Custom: whether its agent finished adapting Bridgecode. */
  readonly harness: "unfinished" | "finished" | null;
  readonly doctor: unknown;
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
const RECEIPT_PUBLIC_KEY = ".bridgecode/receipt-key.pem";
const ROLE_OVERRIDES = ".bridgecode/roles.override.json";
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
type Installation = {
  version?: string;
  edition?: string;
  hooksEnabled?: boolean;
  explore?: string;
  extensions?: readonly unknown[];
  managedFiles?: Record<string, string>;
  agents?: { path?: string; managedHash?: string };
};

const choiceMetadata = (root: string): Installation | null =>
  parseJson(
    readText(NodePath.join(root, ".bridgecode/installation.json")) ?? "",
  ) as Installation | null;

const installedVersion = (root: string): string | null => {
  const version = choiceMetadata(root)?.version;
  return typeof version === "string" ? version : null;
};

const versionParts = (version: string) =>
  /^(\d+)\.(\d+)\.(\d+)(?:-[\w.-]+)?$/.exec(version)?.slice(1).map(Number);
const bundledParts = versionParts(APP_PACKAGE_VERSION)!;
const compareVersion = (version: string | null): number | undefined => {
  const parts = version === null ? undefined : versionParts(version);
  return parts?.reduce((order, part, i) => order || part - bundledParts[i]!, 0);
};

const legacyInstall = (root: string) =>
  NodeFS.existsSync(NodePath.join(root, ".bridgecode/app-installation.json"));
const canonicalEdition = (edition: string) => (edition === "exp" ? "fusion" : edition);
const ready = { state: "ready", notice: "", wrote: 0 } satisfies InstallNotice;
const newerFailure = (root: string) => {
  const version = installedVersion(root);
  return (compareVersion(version) ?? 0) > 0
    ? failure(
        "This project has Bridgecode " +
          version +
          ", newer than this app's " +
          APP_PACKAGE_VERSION +
          ". Update the app, or use the terminal.",
      )
    : null;
};

const HOOK_CONFIGS = [".codex/hooks.json", ".claude/settings.json"];
/** The hook configuration without Bridgecode's command, or null when nothing else is in it. */
const withoutOurHooks = (text: string): string | null => {
  type Group = { hooks?: unknown[] };
  const config = JSON.parse(text) as { hooks?: Record<string, Group[]> };
  const ours = (hook: unknown) =>
    /^node "[^"]*\/\.(codex|claude)\/hooks\/bridgecode-turn\.mjs"$/.test(
      String((hook as { command?: unknown } | null)?.command),
    );
  for (const [event, groups] of Object.entries(config.hooks ?? {})) {
    // A group may also hold commands the owner added beside ours.
    const others = groups.flatMap((group) => {
      const hooks = (group.hooks ?? []).filter((hook) => !ours(hook));
      if (hooks.length === (group.hooks ?? []).length) return [group];
      return hooks.length > 0 ? [{ ...group, hooks }] : [];
    });
    if (others.length) config.hooks![event] = others;
    else delete config.hooks![event];
  }
  if (config.hooks && Object.keys(config.hooks).length === 0) delete config.hooks;
  return Object.keys(config).length ? `${JSON.stringify(config, null, 2)}\n` : null;
};

/**
 * Takes an installation the package cannot recognize out of the way, so a fresh one can follow:
 * a file is missing, was edited, or comes from a build without a record. Answers with the files
 * somebody edited, and how to put everything back.
 */
const takeApart = (root: string) => {
  const metadata = choiceMetadata(root) ?? {};
  const instruction = metadata.agents?.path ?? "AGENTS.md";
  const before = new Map<string, string>();
  const edited: string[] = [];
  const inside = (name: string) => {
    const file = NodePath.resolve(root, name);
    const relative = NodePath.relative(root, file);
    if (!relative || relative.startsWith("..") || NodePath.isAbsolute(relative))
      throw new Error(`Invalid managed path: ${name}`);
    for (let entry = file; entry !== root; entry = NodePath.dirname(entry))
      if (NodeFS.lstatSync(entry, { throwIfNoEntry: false })?.isSymbolicLink())
        throw new Error(`Linked managed path: ${name}`);
    return file;
  };
  const keep = (name: string) => {
    const text = readText(inside(name));
    if (text !== null) before.set(name, text);
    return text;
  };
  for (const [name, hash] of Object.entries(metadata.managedFiles ?? {}))
    if (keep(name) !== null && fileSha(inside(name)) !== hash) edited.push(name);
  const text = keep(instruction) ?? "";
  const block =
    /<!-- bridgecode:managed:start [^>]*-->[\s\S]*?<!-- bridgecode:managed:end -->\r?\n?/.exec(
      text,
    );
  const blockHash = NodeCrypto.createHash("sha256")
    .update(block?.[0].trimEnd() ?? "")
    .digest("hex");
  if (block !== null && blockHash !== metadata.agents?.managedHash) edited.push(instruction);
  const configs = HOOK_CONFIGS.filter((name) => keep(name)?.includes("bridgecode-turn.mjs"));
  keep(".bridgecode/installation.json");
  return {
    edited,
    remove: () => {
      const replace = (name: string, next: string | null) =>
        next === null
          ? NodeFS.rmSync(inside(name), { force: true })
          : writeAtomic(inside(name), next);
      for (const name of configs) replace(name, withoutOurHooks(before.get(name)!));
      if (block !== null)
        replace(instruction, text.replace(block[0], "").trim() ? text.replace(block[0], "") : null);
      for (const name of Object.keys(metadata.managedFiles ?? {})) replace(name, null);
      replace(".bridgecode/installation.json", null);
    },
    putBack: () => {
      for (const [name, content] of before) writeAtomic(inside(name), content);
    },
    /** Writes each edited file beside the new one. */
    keepEdited: () =>
      edited.map((name) => {
        let backup = `${name}.backup`;
        for (let n = 2; NodeFS.existsSync(NodePath.join(root, backup)); n++)
          backup = `${name}.backup${n}`;
        writeAtomic(inside(backup), before.get(name)!);
        return backup;
      }),
  };
};
const reason = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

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

/** The app writes this message, so it reminds how to work but is not kept as the owner's words. */
const CONTINUE = "Continue what an earlier version of Bridgecode left open, one goal at a time: ";
const continueMessage = (slugs: readonly string[]) =>
  `${CONTINUE}${slugs.join(", ")}. The record of each one is in agentic/tasks/<name>, and its unfinished code is in the Git branches that start with bc/<name>, whose worktrees may hold edits without a commit. Read them, open a goal for what is still missing, remove its line under ## Later in agentic/goals.md, and go on. When it is finished, do the same with the next one.`;
const isContinueMessage = (text: string) =>
  text.startsWith(CONTINUE) &&
  text === continueMessage(text.slice(CONTINUE.length, text.indexOf(". ")).split(", "));

const noteForLater = (root: string, goal: string, kept: string) => {
  const line = `- ${JSON.stringify(goal)} (what was done is in ${kept})`;
  const goals = NodePath.join(root, "agentic", "goals.md");
  const empty = "# Goals\n\nReviewed through: 0\n\n## Always holds\n\n## Later\n";
  const lines = (readText(goals) ?? empty).trimEnd().split(/\r?\n/);
  if (lines.includes(line)) return null;
  const later = lines.findIndex((text) => text.trim() === "## Later");
  if (later < 0) lines.push("", "## Later", "", line);
  else lines.splice(later + 1, 0, "", line);
  writeAtomic(goals, lines.join("\n") + "\n");
  return null;
};

/** The unfinished code of a task the owner no longer needs: its worktrees, branches and runs. */
const discardWork = Effect.fn("BridgecodeSpine.discardWork")(function* (
  root: string,
  slug: string,
) {
  const tasks = new Set(NodeFS.readdirSync(NodePath.join(root, "agentic", "tasks")));
  // A call's branch is the task's plus a hexadecimal id; another task may begin with this one's name.
  const own = (branch: string) => {
    const name = branch.slice("bc/".length);
    if (!branch.startsWith("bc/")) return false;
    if (name === slug) return true;
    return (
      !tasks.has(name) &&
      name.startsWith(`${slug}-`) &&
      /^[0-9a-f]+$/.test(name.slice(slug.length + 1))
    );
  };
  const listed = yield* git(root, "worktree", "list", "--porcelain");
  const mine = realPath(root)?.toLowerCase();
  for (const entry of listed.stdout.split(/\r?\n\r?\n/)) {
    const path = /^worktree (.+)$/m.exec(entry)?.[1];
    const branch = /^branch refs\/heads\/(.+)$/m.exec(entry)?.[1];
    if (!path || !branch || !own(branch) || realPath(path)?.toLowerCase() === mine) continue;
    const removed = yield* git(root, "worktree", "remove", "--force", path);
    if (removed.status !== 0) return removed.stderr || removed.stdout;
  }
  const current = (yield* git(root, "symbolic-ref", "--quiet", "--short", "HEAD")).stdout.trim();
  if (own(current)) {
    const detached = yield* git(root, "checkout", "--detach");
    if (detached.status !== 0) return detached.stderr || detached.stdout;
  }
  const branches = yield* git(root, "branch", "--list", "--format=%(refname:short)", "bc/*");
  for (const branch of branches.stdout.split(/\r?\n/).filter(own)) {
    const removed = yield* git(root, "branch", "-D", branch);
    if (removed.status !== 0) return removed.stderr || removed.stdout;
  }
  const runs = yield* Effect.try({
    try: () =>
      NodeFS.rmSync(NodePath.join(root, "temporary", slug), { recursive: true, force: true }),
    catch: reason,
  }).pipe(Effect.result);
  return runs._tag === "Failure" ? runs.failure : null;
});

export const makeInstaller = (input: { readonly package: AppPackage }) =>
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
        ? ({ state: "ready", notice: "", wrote } satisfies InstallNotice)
        : ({
            state: "failed",
            notice: `Bridgecode doctor failed: ${r.stderr.trim() || r.stdout.trim() || "no report"}`,
            next,
            wrote,
          } satisfies InstallNotice);
    });
    const run = Effect.fn("BridgecodeSpine.installCli")(function* (root: string, args: string[]) {
      const overrides = parseJson(readText(NodePath.join(root, ROLE_OVERRIDES)) ?? "");
      const retired =
        Boolean(choiceMetadata(root)?.extensions?.length) ||
        (typeof overrides === "object" && overrides !== null && Object.keys(overrides).length > 0);
      const r = yield* cli(root, ...args);
      if (r.status !== 0)
        return failure(r.stderr.trim() || r.stdout.trim() || "Bridgecode command failed.");
      const cleaned = yield* Effect.try({
        try: () => {
          for (const name of [ROLE_OVERRIDES, RECEIPT_PUBLIC_KEY])
            NodeFS.rmSync(NodePath.join(root, name), { force: true });
        },
        catch: (cause) => String(cause),
      }).pipe(Effect.result);
      const result =
        cleaned._tag === "Failure"
          ? {
              ...failure("Could not remove retired Bridgecode files: " + cleaned.failure),
              wrote: 1,
            }
          : yield* doctor(root, 1);
      return retired ? { ...result, retired: true } : result;
    });
    /** Installs an edition, with what the project had chosen about hooks and exploring. */
    const install = (root: string, edition: string, had?: Installation | null) =>
      run(root, [
        "install",
        "--edition",
        edition === "custom" ? "codex" : edition,
        had?.hooksEnabled === true ? "--hooks" : "--no-hooks",
        ...(had?.explore === undefined ? [] : ["--explore", had.explore]),
      ]);
    /** Takes what is installed apart and installs again, or puts everything back. */
    const reinstall = Effect.fn("BridgecodeSpine.reinstall")(function* (
      root: string,
      had: Installation,
      edition: string,
      repair: boolean,
    ) {
      const parts = yield* Effect.try({ try: () => takeApart(root), catch: reason }).pipe(
        Effect.result,
      );
      if (parts._tag === "Failure") return failure(parts.failure);
      const { edited, remove, putBack, keepEdited } = parts.success;
      if (edited.length > 0 && !repair)
        return failure(
          `These Bridgecode files were edited in this project: ${edited.join(", ")}. Repair puts the new ones in place and keeps yours beside them.`,
        );
      const attempt = Effect.gen(function* () {
        const removed = yield* Effect.try({ try: remove, catch: reason }).pipe(Effect.result);
        return removed._tag === "Failure"
          ? failure(removed.failure)
          : yield* install(root, edition, had);
      });
      const fresh = yield* attempt.pipe(Effect.onInterrupt(() => Effect.sync(putBack)));
      if (fresh.state !== "ready") {
        yield* Effect.sync(putBack);
        return fresh;
      }
      const kept = edited.length > 0 ? keepEdited() : [];
      return {
        ...fresh,
        ...(had.extensions?.length ? { retired: true } : {}),
        ...(kept.length > 0
          ? { notice: `Your edited files are beside the new ones: ${kept.join(", ")}.` }
          : {}),
      };
    });
    const update = Effect.fn("BridgecodeSpine.update")(function* (root: string, repair = false) {
      const had = choiceMetadata(root);
      if (had?.version === undefined) return yield* install(root, "fusion");
      const updated = yield* run(root, ["update"]);
      if (updated.state === "ready") return updated;
      return yield* reinstall(root, had, canonicalEdition(had.edition ?? "codex"), repair);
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
    const held = Effect.fn("BridgecodeSpine.heldUpdate")(function* (root: string) {
      const version = installedVersion(root);
      if (version === null ? !legacyInstall(root) : (compareVersion(version) ?? 0) >= 0)
        return null;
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
        let data: { state?: unknown; brief?: unknown; reason?: unknown } | null = null;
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
        if (["DONE", "STOPPED"].includes(state.toUpperCase())) return [];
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
    /**
     * Changes the engine and then does what the owner chose for each open task: nothing of theirs
     * is touched unless the change worked.
     */
    const withTasks = Effect.fn("BridgecodeSpine.withTasks")(function* (
      root: string,
      fates: readonly TaskFate[] | undefined,
      change: Effect.Effect<InstallNotice>,
    ) {
      const hold = yield* held(root);
      if (hold !== null && hold.state !== "update-held") return hold;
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
        return hold ?? failure("The selected tasks no longer match the open tasks.");
      const result = yield* change;
      if (result.state !== "ready") return result;

      const now: string[] = [];
      const problems: string[] = [];
      for (const task of tasks) {
        const fate = fates!.find((entry) => entry.slug === task.slug)!.fate;
        // The task's folder always stays: the engine finds the owner's earlier words there.
        const kept = `agentic/tasks/${task.slug}`;
        // "now" is written down too: its conversation may fail to open.
        const problem =
          fate === "not-needed"
            ? yield* discardWork(root, task.slug)
            : yield* Effect.try({
                try: () => noteForLater(root, task.goal, kept),
                catch: reason,
              }).pipe(
                Effect.result,
                Effect.map((r) => (r._tag === "Failure" ? r.failure : null)),
              );
        if (problem !== null) problems.push(`${task.slug}: ${problem}`);
        if (fate === "now") now.push(task.slug);
      }
      // The engine keeps one goal open at a time, so one conversation takes them in order.
      const continuations: TaskContinuation[] =
        now.length === 0
          ? []
          : [
              {
                slug: now[0]!,
                archivePath: `agentic/tasks/${now[0]}`,
                firstMessage: continueMessage(now),
              },
            ];
      return {
        ...result,
        continuations,
        ...(problems.length > 0
          ? {
              notice: `Bridgecode changed, but part of these tasks stayed as it was. ${problems.join(" ")}`,
            }
          : {}),
      };
    });
    const migrate = Effect.fn("BridgecodeSpine.migrate")(function* (root: string) {
      const error = migrateLegacyFiles(root);
      if (error !== null) return failure("Migration failed: " + error);
      const repository = yield* ensureRepository(root);
      if (repository !== null)
        return failure("Could not create the local Git repository: " + repository);
      return yield* install(root, "fusion");
    });
    const check = Effect.fn("BridgecodeSpine.checkInstall")(function* (
      root: string,
      auto: boolean,
    ) {
      const version = installedVersion(root);
      const order = compareVersion(version);
      if ((order ?? 0) > 0) return ready;
      if (NodeFS.existsSync(NodePath.join(root, ".bridgecode/transaction.json")))
        return {
          state: "interrupted",
          notice: "A Bridgecode transaction is pending.",
          next,
          wrote: 0,
        } satisfies InstallNotice;
      if (
        order === undefined &&
        NodeFS.existsSync(NodePath.join(root, ".bridgecode/installation.json"))
      )
        return {
          state: "incompatible",
          notice: "An unrecognized Bridgecode installation was found.",
          next,
          wrote: 0,
        } satisfies InstallNotice;
      if (order === 0) return yield* doctor(root);
      if (version !== null || legacyInstall(root)) {
        if (!auto)
          return {
            state: "manual",
            notice:
              version === null
                ? "An earlier app installation was found."
                : "Bridgecode in this folder is " +
                  version +
                  "; the app's is " +
                  APP_PACKAGE_VERSION +
                  ".",
            next,
            wrote: 0,
          } satisfies InstallNotice;
        const hold = yield* held(root);
        if (hold !== null) return hold;
        return version === null ? yield* migrate(root) : yield* update(root);
      }
      for (const name of [".cheapgpt", ".cloop"])
        if (NodeFS.existsSync(NodePath.join(root, name)))
          return {
            state: "incompatible",
            notice: "A standalone " + name + " installation was found.",
            next,
            wrote: 0,
          } satisfies InstallNotice;
      return {
        state: auto ? "offer" : "manual",
        notice: "Bridgecode is not installed in this folder.",
        next,
        wrote: 0,
      } satisfies InstallNotice;
    });
    return {
      open: ({ projectRoot, autoInstall }) =>
        locked(projectRoot, (root) => check(root, autoInstall)),
      install: ({ projectRoot, edition = "fusion" }) =>
        locked(projectRoot, (root) =>
          Effect.gen(function* () {
            const existing = yield* check(root, true);
            if (existing.state !== "offer") return yield* installed(root, edition, existing);
            const repository = yield* ensureRepository(root);
            if (repository !== null)
              return failure("Could not create the local Git repository: " + repository);
            return yield* finishChoice(root, edition, yield* install(root, edition));
          }),
        ),
      repair: ({ projectRoot, fates }) =>
        locked(projectRoot, (root) =>
          Effect.gen(function* () {
            const newer = newerFailure(root);
            if (newer !== null) return newer;
            if (NodeFS.existsSync(NodePath.join(root, ".bridgecode/transaction.json"))) {
              const recovered = yield* cli(root, "recover");
              if (recovered.status !== 0)
                return failure(recovered.stderr.trim() || recovered.stdout.trim());
              const newer = newerFailure(root);
              if (newer !== null) return newer;
            }
            return yield* withTasks(
              root,
              fates,
              legacyInstall(root) && installedVersion(root) === null
                ? migrate(root)
                : update(root, true),
            );
          }),
        ),
      confirmUpdate: ({ projectRoot, fates }) =>
        locked(projectRoot, (root) =>
          Effect.gen(function* () {
            const newer = newerFailure(root);
            if (newer !== null) return newer;
            return yield* withTasks(
              root,
              fates,
              legacyInstall(root) && installedVersion(root) === null ? migrate(root) : update(root),
            );
          }),
        ),
      engineReport: Effect.fn("BridgecodeSpine.engineReportInternal")(function* ({ projectRoot }) {
        const metadata = choiceMetadata(projectRoot);
        const version = installedVersion(projectRoot);
        const harness = version === null ? null : harnessState(harnessNote(projectRoot));
        let doctor: unknown = { ok: true, warnings: [] };
        if ((compareVersion(version) ?? 0) <= 0) {
          const result = yield* cli(projectRoot, "doctor");
          const parsed = parseJson(result.stdout) as { warnings?: string[] } | null;
          doctor = parsed ?? { ok: false, error: result.stderr || result.stdout };
          if (harness === null && parsed?.warnings)
            doctor = {
              ...parsed,
              warnings: parsed.warnings.filter(
                (warning) => !warning.startsWith("Hooks are disabled"),
              ),
            };
        }
        return {
          installedVersion: version,
          bundledVersion: APP_PACKAGE_VERSION,
          edition:
            harness !== null
              ? "custom"
              : metadata?.edition === undefined
                ? null
                : canonicalEdition(metadata.edition),
          harness,
          doctor,
        };
      }),
      changeChoice: ({ projectRoot, edition = "fusion", fates }) =>
        locked(projectRoot, (root) =>
          Effect.gen(function* () {
            const metadata = choiceMetadata(root);
            if (metadata === null)
              return failure(
                "Bridgecode is not installed or its installation record is unreadable.",
              );
            if (edition === "custom") return yield* finishChoice(root, edition, ready);
            const sameEdition =
              canonicalEdition(metadata.edition ?? "codex") === canonicalEdition(edition);
            if (sameEdition && harnessState(harnessNote(root)) !== null)
              return yield* finishChoice(root, edition, ready);
            const newer = newerFailure(root);
            if (newer !== null) return newer;
            return yield* withTasks(
              root,
              fates,
              sameEdition
                ? compareVersion(installedVersion(root)) === 0
                  ? doctor(root)
                  : update(root)
                : reinstall(root, metadata, edition, false).pipe(
                    Effect.flatMap((result) => finishChoice(root, edition, result)),
                  ),
            );
          }),
        ),
      uninstall: ({ projectRoot, fates }) =>
        locked(projectRoot, (root) =>
          Effect.gen(function* () {
            const newer = newerFailure(root);
            if (newer !== null) return newer;
            if (choiceMetadata(root) === null) return failure("Bridgecode is not installed here.");
            const removal = Effect.gen(function* () {
              const removed = yield* cli(root, "uninstall");
              if (removed.status !== 0)
                return failure(
                  removed.stderr.trim() || removed.stdout.trim() || "Uninstall failed.",
                );
              clearInstall(root);
              return yield* finishChoice(root, undefined, {
                state: "ready",
                notice: "Bridgecode was removed from this project.",
                wrote: 1,
              });
            });
            // There is no engine left to continue a task with.
            return { ...(yield* withTasks(root, fates, removal)), continuations: [] };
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
let nodeFallbackDir: string | undefined;
export function bridgecodeEnvironment(
  environment: NodeJS.ProcessEnv,
  cwd: string | null | undefined,
): NodeJS.ProcessEnv {
  if (nodeFallbackDir === undefined || !belongsToBridgecodeProject(cwd)) return environment;
  const path = [environment.PATH ?? environment.Path, nodeFallbackDir].filter(Boolean);
  const result: NodeJS.ProcessEnv = { ...environment, PATH: path.join(NodePath.delimiter) };
  delete result.Path;
  return result;
}

/** The package's own hook script, prepared to run for any project. */
let turnHook: string | undefined;
export function prepareTurnHook(stateDir: string, pkg: AppPackage): void {
  const anchor = "path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..')";
  const script = NodeFS.readFileSync(
    NodePath.join(pkg.dir, "hooks", "bridgecode-turn.mjs"),
    "utf8",
  );
  if (script.split(anchor).length !== 2)
    throw new Error("Bridgecode turn hook must contain exactly one project path expression.");
  turnHook = NodePath.join(stateDir, "bridgecode", "hook.mjs");
  writeAtomic(turnHook, script.replace(anchor, "process.env.BRIDGECODE_PROJECT"));
}

export function prepareBridgecodeBin(stateDir: string): void {
  const dir = NodePath.join(stateDir, "bridgecode");
  const fallback = NodePath.join(dir, "node");
  if (nodeFallbackDir === fallback) return;
  for (const name of ["bin", "package"])
    NodeFS.rmSync(NodePath.join(dir, name), { force: true, recursive: true });
  NodeFS.mkdirSync(fallback, { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(fallback, "node.cmd"),
    '@set ELECTRON_RUN_AS_NODE=1\r\n@"' + process.execPath + '" %*\r\n',
  );
  nodeFallbackDir = fallback;
  const pkg = bundledPackageRoot();
  NodeFS.rmSync(NodePath.join(dir, "hook.mjs"), { force: true });
  if (pkg !== null) prepareTurnHook(stateDir, loadAppPackage(pkg));
}

const compactedThreads = new Set<string>();
export const noteCompaction = (threadId: string): void => {
  compactedThreads.add(threadId);
};

/** Codex runs a project's hook only after its user approves it, and writes the approval down. */
const codexApprovedHook = (cwd: string): boolean => {
  const home = process.env.CODEX_HOME ?? NodePath.join(NodeOS.homedir(), ".codex");
  const hook = `${NodePath.join(realPath(cwd) ?? cwd, ".codex", "hooks.json")}:user_prompt_submit:`;
  const config = (readText(NodePath.join(home, "config.toml")) ?? "").replaceAll("\\\\", "\\");
  return config.toLowerCase().includes(hook.toLowerCase());
};

/** The folder each conversation of the owner works in and its project, known once a turn starts. */
type TurnFolder = { readonly cwd: string; readonly project: string };
const turnFolders = new Map<string, TurnFolder>();
export const turnStarts = (
  thread: Parameters<typeof isDelegatedAppThread>[0] & { readonly id: string },
  cwd: string | null,
): void => {
  const project = isDelegatedAppThread(thread) ? null : bridgecodeProjectOf(cwd);
  if (cwd === null || project === null) turnFolders.delete(thread.id);
  else turnFolders.set(thread.id, { cwd: NodePath.resolve(cwd), project });
};

const reminded = new Set<string>();
/**
 * What Bridgecode adds to a message the owner wrote, and where that message is kept: for a new turn
 * and for one sent while the agent works. Empty for everybody else's messages.
 */
export const turnReminder = Effect.fn("BridgecodeSpine.turnReminder")(function* (input: {
  readonly threadId: string;
  readonly driver: string;
  readonly isNew: boolean;
  readonly message: {
    readonly messageId: string;
    readonly text: string;
    readonly createdBy: string;
    readonly senderThreadId?: unknown;
    readonly linkedSender?: unknown;
    readonly scheduledTaskId?: unknown;
    readonly delegatedCompletion?: unknown;
  };
}) {
  const { driver, message, threadId } = input;
  const folder = turnFolders.get(threadId);
  if (turnHook === undefined || folder === undefined) return [];
  if (driver !== "codex" && driver !== "claudeAgent") return [];
  const others = [
    message.senderThreadId,
    message.linkedSender,
    message.scheduledTaskId,
    message.delegatedCompletion,
  ];
  if (message.createdBy !== "user" || others.some((value) => value !== undefined)) return [];
  if (isAdaptMessage(message.text)) return [];
  // A command to the chat is not something the owner asks for.
  if (/^\s*\/(compact|clear)\b/.test(message.text)) return [];
  // A turn that is tried again carries the same message.
  if (reminded.has(message.messageId)) return [];
  reminded.add(message.messageId);
  const script = turnHook;
  const text = yield* ownerReminder({
    folder,
    threadId,
    driver,
    isNew: input.isNew,
    text: message.text,
    script,
  });
  return text === "" ? [] : [{ key: `bridgecode_turn_${message.messageId}`, text }];
});
/** True when the project's own hook runs in this agent, so the app stays out. */
const hasNativeHook = ({ cwd, project }: TurnFolder, driver: string): boolean => {
  // An agent reads the hooks of the folder it works in, not those of the main checkout.
  if (cwd !== project) return false;
  const installation = choiceMetadata(cwd);
  const edition = installation?.edition;
  return (
    installation?.hooksEnabled === true &&
    (driver === "codex"
      ? edition === "codex" && codexApprovedHook(cwd)
      : (edition === "claude" || edition === "fusion") &&
        (readText(NodePath.join(cwd, ".claude", "settings.json")) ?? "").includes(
          "bridgecode-turn.mjs",
        ))
  );
};

const runHook = Effect.fn("BridgecodeSpine.hook")(function* (
  input: { readonly folder: TurnFolder; readonly threadId: string; readonly script: string },
  event:
    | { hook_event_name: "UserPromptSubmit"; prompt: string }
    | { hook_event_name: "SessionStart"; source: "startup" | "compact" },
) {
  const { threadId } = input;
  const { cwd, project } = input.folder;
  const result = yield* runProcess(process.execPath, [input.script], project, {
    text: JSON.stringify({ ...event, cwd: project, session_id: threadId }),
    timeout: 10_000,
  });
  if (result.status !== 0) {
    yield* Effect.logWarning("Bridgecode hook failed", { threadId, detail: result.stderr });
    return "";
  }
  if (!result.stdout.trim()) return "";
  const output = parseJson(result.stdout) as {
    systemMessage?: string;
    hookSpecificOutput?: { additionalContext?: string };
  } | null;
  if (typeof output?.systemMessage === "string") {
    yield* Effect.logWarning(output.systemMessage, { threadId });
    return output.systemMessage;
  }
  const context = output?.hookSpecificOutput?.additionalContext;
  if (typeof context === "string")
    return cwd === project
      ? context
      : `Bridgecode's own files and agentic/ for this work are in ${project}.\n\n${context}`;
  yield* Effect.logWarning("Bridgecode hook returned unexpected JSON", { threadId });
  return "";
});

/** What was open, for a Claude conversation that has just been compacted, even in the middle of a turn. */
export const afterClaudeCompaction = Effect.fn("BridgecodeSpine.afterClaudeCompaction")(function* (
  threadId: string,
) {
  const folder = turnFolders.get(threadId);
  const script = turnHook;
  if (script === undefined || folder === undefined) return "";
  if (hasNativeHook(folder, "claudeAgent")) return "";
  return yield* runHook(
    { folder, threadId, script },
    { hook_event_name: "SessionStart", source: "compact" },
  );
});

const ownerReminder = Effect.fn("BridgecodeSpine.ownerReminder")(function* (input: {
  readonly folder: TurnFolder;
  readonly threadId: string;
  readonly driver: string;
  readonly isNew: boolean;
  readonly text: string;
  readonly script: string;
}) {
  const { folder, driver, threadId } = input;
  if (hasNativeHook(folder, driver)) return "";

  const compacted = compactedThreads.delete(threadId) && driver === "codex";
  const before =
    compacted || input.isNew
      ? yield* runHook(input, {
          hook_event_name: "SessionStart",
          source: compacted ? "compact" : "startup",
        })
      : "";
  if (isContinueMessage(input.text)) return before;
  const reminder = yield* runHook(input, {
    hook_event_name: "UserPromptSubmit",
    prompt: input.text,
  });
  return [before, reminder].filter(Boolean).join("\n\n");
});

let liveInstaller: Installer | null = null;
const installerFor = Effect.fn("BridgecodeSpine.installerFor")(function* () {
  if (liveInstaller !== null) return liveInstaller;
  const root = bundledPackageRoot();
  if (root === null) return unavailable("its bundled method is missing.");
  const result = yield* Effect.try({
    try: () => loadAppPackage(root),
    catch: (cause) => String(cause),
  }).pipe(Effect.result);
  if (result._tag === "Failure") return unavailable(result.failure);
  liveInstaller = yield* makeInstaller({ package: result.success });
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
  projectRoot: string,
  apply: (installer: Installer) => Effect.Effect<InstallNotice>,
) {
  const installer = yield* installerFor();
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
  const notice = yield* operation(input.projectRoot, (i) =>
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
  const result = yield* operation(input.projectRoot, (i) => i.install(input));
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
) => operation(input.projectRoot, (i) => i.changeChoice(input));
/** Removes the engine and remembers it, so opening the folder again does not offer to install it. */
export const uninstallProject = Effect.fn("BridgecodeSpine.uninstallProject")(function* (input: {
  readonly stateDir: string;
  readonly projectRoot: string;
  readonly fates?: readonly TaskFate[] | undefined;
}) {
  const result = yield* operation(input.projectRoot, (i) => i.uninstall(input));
  if (result.state === "ready") yield* declineProject(input);
  return result;
});
export const engineReport = Effect.fn("BridgecodeSpine.engineReport")(function* (input: {
  readonly stateDir: string;
  readonly projectRoot: string;
}) {
  const installer = yield* installerFor();
  if (!("open" in installer)) return null;
  return yield* installer.engineReport(input);
});
export const repairProject = (input: {
  readonly stateDir: string;
  readonly projectRoot: string;
  readonly fates?: readonly TaskFate[];
}) => operation(input.projectRoot, (i) => i.repair(input));
export const confirmUpdate = (input: {
  readonly stateDir: string;
  readonly projectRoot: string;
  readonly confirmed: boolean;
  readonly fates?: readonly TaskFate[];
}) =>
  input.confirmed
    ? operation(input.projectRoot, (i) => i.confirmUpdate(input))
    : Effect.succeed(failure("The update was not confirmed."));
