// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/process-env-in-effect -- The fixtures are real folders and repositories on disk, under a Git config of the test's choosing.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { installProject } from "./BridgecodeSpine.ts";

// G17.C1: installing into a folder in no Git repository first gives it a local one (a .gitignore when
// it has none, and its files as they were as the first commit), so the engine can start a goal there.
const temp = (prefix: string) =>
  NodeFS.realpathSync.native(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix)));
const sh = (cwd: string, file: string, args: ReadonlyArray<string>) => {
  const r = NodeChildProcess.spawnSync(file, [...args], {
    cwd,
    encoding: "utf8",
    windowsHide: true,
  });
  return { code: r.status, out: `${r.stdout ?? ""}${r.stderr ?? ""}`.trim() };
};
const git = (cwd: string, ...args: string[]) => sh(cwd, "git", args);
const write = (root: string, path: string, text: string) => {
  NodeFS.mkdirSync(NodePath.dirname(NodePath.join(root, path)), { recursive: true });
  NodeFS.writeFileSync(NodePath.join(root, path), text);
};

/** Runs with a global Git config of the test's choosing: with an identity, or with none. */
const withGitConfig = <A, E, R>(identity: boolean, body: Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const dir = temp("bc-gitconfig-");
      const file = NodePath.join(dir, "gitconfig");
      NodeFS.writeFileSync(
        file,
        identity ? "[user]\n\tname = Ada Example\n\temail = ada@example.com\n" : "",
      );
      const saved = {
        global: process.env.GIT_CONFIG_GLOBAL,
        nosystem: process.env.GIT_CONFIG_NOSYSTEM,
      };
      process.env.GIT_CONFIG_GLOBAL = file;
      process.env.GIT_CONFIG_NOSYSTEM = "1";
      return saved;
    }),
    () => body,
    (saved) =>
      Effect.sync(() => {
        for (const [key, value] of [
          ["GIT_CONFIG_GLOBAL", saved.global],
          ["GIT_CONFIG_NOSYSTEM", saved.nosystem],
        ] as const)
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
      }),
  );

const installAndInit = (root: string) =>
  Effect.gen(function* () {
    assert.notStrictEqual(git(root, "rev-parse", "--show-toplevel").code, 0, "starts outside Git");
    const installed = yield* installProject({ stateDir: temp("bc-state-"), projectRoot: root });
    assert.strictEqual(installed.state, "ready", installed.notice);
    assert.strictEqual(
      NodeFS.realpathSync.native(git(root, "rev-parse", "--show-toplevel").out),
      root,
      "the repository is the folder's own",
    );
    assert.strictEqual(git(root, "remote").out, "", "no remote is added");
    const first = git(root, "rev-list", "--max-parents=0", "HEAD").out.split("\n");
    assert.strictEqual(first.length, 1);
    const committed = git(root, "ls-tree", "-r", "--name-only", first[0]!).out;
    const init = sh(root, process.execPath, [
      NodePath.join(root, ".bridgecode", "engine", "engine.mjs"),
      "start",
      "probe",
      "a first goal",
    ]);
    assert.strictEqual(init.code, 0, init.out);
    assert.include(
      NodeFS.readFileSync(NodePath.join(root, "agentic", "goals.md"), "utf8"),
      "## Goal: probe",
    );
    return {
      committed: committed ? committed.split("\n") : [],
      author: git(root, "log", "-1", "--format=%an <%ae>", first[0]!).out,
    };
  });

it.effect(
  "G17.C1 a folder with files and no Git identity: its files are the first commit, dependencies and secrets stay out, and a goal can start",
  () =>
    withGitConfig(
      false,
      Effect.gen(function* () {
        const root = temp("bc-nogit-");
        write(root, "dist/index.html", "<p>the product</p>\n");
        write(root, "Quest-Theory.md", "# Theory\n");
        write(root, "node_modules/lib/index.js", "module.exports = 1;\n");
        write(root, ".env", "TOKEN=secret\n");
        const { committed, author } = yield* installAndInit(root);
        assert.sameMembers(committed, [".gitignore", "Quest-Theory.md", "dist/index.html"]);
        assert.strictEqual(author, "Bridgecode <bridgecode@localhost>");
        const ignore = NodeFS.readFileSync(NodePath.join(root, ".gitignore"), "utf8");
        assert.include(ignore, "node_modules/");
        assert.include(ignore, ".env");
        assert.notInclude(ignore, "dist");
      }),
    ),
);

it.effect("G17.C1 an empty folder gets an empty first commit, and a goal can start", () =>
  withGitConfig(
    true,
    Effect.gen(function* () {
      const root = temp("bc-empty-");
      const { committed, author } = yield* installAndInit(root);
      assert.sameMembers(committed, [".gitignore"]);
      assert.strictEqual(author, "Ada Example <ada@example.com>");
    }),
  ),
);

it.effect("G17.C1 a folder's own .gitignore is kept as it is, under the user's identity", () =>
  withGitConfig(
    true,
    Effect.gen(function* () {
      const root = temp("bc-ownignore-");
      write(root, ".gitignore", "build/\n");
      write(root, "app.js", "console.log(1);\n");
      write(root, "build/out.js", "1\n");
      const { committed, author } = yield* installAndInit(root);
      assert.strictEqual(
        NodeFS.readFileSync(NodePath.join(root, ".gitignore"), "utf8"),
        "build/\n",
      );
      assert.sameMembers(committed, [".gitignore", "app.js"]);
      assert.strictEqual(author, "Ada Example <ada@example.com>");
    }),
  ),
);
