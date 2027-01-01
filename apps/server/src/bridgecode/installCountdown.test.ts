// oxlint-disable effecttsgo/node-builtin-import -- The fixtures are real folders and repositories on disk.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Logger from "effect/Logger";
import { declineProject, installProject, openProject } from "./BridgecodeSpine.ts";

// G9.C1: the countdown's server half. The server's own records of the offer shown and of the install
// start are at least 5 s apart on its clock; a cancel leaves the folder byte-identical and silences
// the countdown, across restarts, until an install from the Engine section; and the engine's task
// flow works in a folder installed below a repository's root.
const temp = (prefix: string) =>
  NodeFS.realpathSync.native(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix)));
const GIT_ID = ["-c", "user.name=t", "-c", "user.email=t@localhost", "-c", "core.autocrlf=false"];
const sh = (cwd: string, file: string, args: ReadonlyArray<string>) => {
  const r = NodeChildProcess.spawnSync(file, [...args], {
    cwd,
    encoding: "utf8",
    windowsHide: true,
  });
  return { code: r.status, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
};
const git = (cwd: string, ...args: string[]) => {
  const r = sh(cwd, "git", [...GIT_ID, ...args]);
  assert.strictEqual(r.code, 0, `git ${args.join(" ")}: ${r.out}`);
  return r.out;
};
const repo = (root: string) => {
  NodeFS.mkdirSync(root, { recursive: true });
  git(root, "init", "-q", "-b", "main");
  git(root, "commit", "-q", "--allow-empty", "-m", "base");
};

/** Every path under `dir` with its exact bytes: hidden, ignored and Git files included. */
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

const captured = () => {
  const logs: Array<{ readonly message: string; readonly at: number }> = [];
  const logger = Logger.make(({ message, date }) => {
    logs.push({
      message: ([] as unknown[]).concat(message).map(String).join(" "),
      at: date.getTime(),
    });
  });
  return { logs, layer: Logger.layer([logger], { mergeWithExisting: false }) };
};

it.live(
  "G9.C1 the server starts an offered install no sooner than 5 s after the offer, on its clock",
  () => {
    const { logs, layer } = captured();
    return Effect.gen(function* () {
      const stateDir = temp("bc-state-");
      const projectRoot = temp("bc-offer-");
      repo(projectRoot);
      const offer = yield* openProject({ stateDir, projectRoot, autoInstall: true });
      assert.strictEqual(offer.state, "offer", offer.notice);
      // A client that skips its countdown asks for the install at once.
      const installed = yield* installProject({ stateDir, projectRoot });
      assert.strictEqual(installed.state, "ready", installed.notice);
      const shown = logs.find((log) => log.message.includes("Bridgecode install offer shown"));
      const started = logs.find((log) => log.message.includes("Bridgecode install started"));
      assert.isDefined(shown);
      assert.isDefined(started);
      assert.isAtLeast(started!.at - shown!.at, 5000);
    }).pipe(Effect.provide(layer));
  },
);

const FOLDERS = [
  { name: "a new empty folder", context: "none", make: (root: string) => root },
  {
    name: "a repository with its own agent instruction files",
    context: "root",
    make: (root: string) => {
      repo(root);
      NodeFS.writeFileSync(NodePath.join(root, "CLAUDE.md"), "My own Claude instructions.\n");
      NodeFS.writeFileSync(NodePath.join(root, "AGENTS.md"), "My own agent instructions.\n");
      NodeFS.writeFileSync(NodePath.join(root, ".gitignore"), "ignored.txt\n");
      NodeFS.writeFileSync(NodePath.join(root, "ignored.txt"), "ignored\n");
      git(root, "add", "-A");
      git(root, "commit", "-q", "-m", "instructions");
      return root;
    },
  },
  {
    name: "a folder whose repository is in a subfolder",
    context: "none",
    make: (root: string) => {
      repo(NodePath.join(root, "service"));
      return root;
    },
  },
  {
    name: "a folder inside a repository below its root",
    context: "inside",
    make: (root: string) => {
      repo(root);
      const inner = NodePath.join(root, "packages", "app");
      NodeFS.mkdirSync(inner, { recursive: true });
      NodeFS.writeFileSync(NodePath.join(inner, "index.js"), "export {};\n");
      git(root, "add", "-A");
      git(root, "commit", "-q", "-m", "app");
      return inner;
    },
  },
] as const;

it.effect.each(FOLDERS)(
  "G9.C1 cancelling on $name leaves it byte-identical and offers no countdown again until installed",
  ({ context, make }) =>
    Effect.gen(function* () {
      const stateDir = temp("bc-state-");
      const projectRoot = make(temp("bc-cancel-"));
      const before = tree(projectRoot);
      const offer = yield* openProject({ stateDir, projectRoot, autoInstall: true });
      assert.strictEqual(offer.state, "offer", offer.notice);
      assert.strictEqual("gitContext" in offer ? offer.gitContext : undefined, context);
      yield* declineProject({ stateDir, projectRoot });
      assert.deepStrictEqual(tree(projectRoot), before);
      // An app restart reads the same state folder: still no countdown, and still nothing written.
      const reopened = yield* openProject({ stateDir, projectRoot, autoInstall: true });
      assert.notStrictEqual(reopened.state, "offer", reopened.notice);
      assert.deepStrictEqual(tree(projectRoot), before);
      // The Engine section's install still targets the opened folder.
      const installed = yield* installProject({ stateDir, projectRoot });
      assert.strictEqual(installed.state, "ready", installed.notice);
      assert.isTrue(
        NodeFS.existsSync(NodePath.join(projectRoot, ".bridgecode", "engine", "engine.mjs")),
      );
    }),
);

it.effect("G9.C1 a goal starts in a folder below a repository's root", () =>
  Effect.gen(function* () {
    const outer = temp("bc-outer-");
    repo(outer);
    const root = NodePath.join(outer, "packages", "app");
    NodeFS.mkdirSync(root, { recursive: true });
    const installed = yield* installProject({ stateDir: temp("bc-state-"), projectRoot: root });
    assert.strictEqual(installed.state, "ready", installed.notice);
    const started = sh(root, process.execPath, [
      NodePath.join(root, ".bridgecode", "engine", "engine.mjs"),
      "start",
      "demo",
      "two numbers added",
    ]);
    assert.strictEqual(started.code, 0, started.out);
    assert.include(
      NodeFS.readFileSync(NodePath.join(root, "agentic", "goals.md"), "utf8"),
      "## Goal: demo",
    );
  }),
);
