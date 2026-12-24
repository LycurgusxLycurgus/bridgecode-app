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

const CRIT =
  "- G1.C1 | CORE | tags: | add.js returns the sum for integers (G1.C1), seen in node add.js | scope: integers | unsupported: reject | evidence: hybrid, the goal run prints the sum\n";
const RUBRIC = `TOKENS_USED: ~60\n## Goals\n### G1 Add works\n${CRIT}## Drop\n## Vetoes\n## Backlog\n`;
/** The engine's step back, kept under temporary/ (a method path) so it never dirties the tree. */
const STEP = `STEP BACK · KNOWN_SOLUTION · DEFINE · CORE 0/1 · NON-CORE 0/0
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
- Next: the reviewer's call
`;
const VERDICT = JSON.stringify({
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

it.effect(
  "G9.C1 the engine's task flow runs init, a reviewer call and a judging in a folder below a repository's root",
  () =>
    Effect.gen(function* () {
      const stateDir = temp("bc-state-");
      const outer = temp("bc-outer-");
      repo(outer);
      const root = NodePath.join(outer, "packages", "app");
      NodeFS.mkdirSync(root, { recursive: true });
      const installed = yield* installProject({ stateDir, projectRoot: root });
      assert.strictEqual(installed.state, "ready", installed.notice);
      const write = (p: string, text: string) => {
        NodeFS.mkdirSync(NodePath.dirname(NodePath.join(root, p)), { recursive: true });
        NodeFS.writeFileSync(NodePath.join(root, p), text);
      };
      const commit = (message: string) => {
        git(root, "add", "-A", "--", ".");
        git(root, "commit", "-q", "--allow-empty", "-m", message);
      };
      const ok = (...args: string[]) => {
        const r = sh(root, process.execPath, [
          NodePath.join(root, ".bridgecode", "engine", "engine.mjs"),
          ...args,
        ]);
        assert.strictEqual(r.code, 0, `${args.join(" ")}:\n${r.out}`);
        return r.out;
      };
      const state = () =>
        JSON.parse(
          NodeFS.readFileSync(
            NodePath.join(root, "agentic", "tasks", "demo", "state.json"),
            "utf8",
          ),
        ) as {
          calls: Record<string, { requested: { model: string; effort: string } }>;
        };
      const reply = (id: string, text: string) => {
        const requested = state().calls[id]!.requested;
        write(`temporary/demo/runs/${id}/out.md`, text);
        write(
          `temporary/demo/runs/${id}/identity.json`,
          JSON.stringify({
            requested,
            observed: { model: requested.model, effort: requested.effort, source: "fixture" },
          }),
        );
      };
      const call = (role: string) => {
        const id = /call ([0-9a-f]+) \(/u.exec(ok("call", role))?.[1];
        assert.isDefined(id);
        return id!;
      };
      commit("install");
      ok("init", "KNOWN_SOLUTION", "demo", "add numbers");
      write("agentic/rubric.md", RUBRIC);
      write("add.js", "const [a,b]=process.argv.slice(2).map(Number);console.log(a+b)\n");
      commit("product and rubric");
      // under the header the engine prints for this task
      const header =
        ok("card", "stepback")
          .split("\n")
          .find((line) => line.startsWith("STEP BACK ·")) ?? "";
      write("temporary/stepback.md", [header, ...STEP.split("\n").slice(1)].join("\n"));
      ok("stepback", "--file", "temporary/stepback.md");
      ok("block", "the rubric: G1.C1 CORE, the sum of two integers");
      ok("draft", "sum two integers");
      ok("block", "a reviewer reads G1.C1");
      const reviewer = call("reviewer");
      // a reviewer's reply: its step back, then the verdict JSON
      reply(reviewer, `${STEP}\n\`\`\`json\n${VERDICT}\n\`\`\`\n`);
      ok("judge", "--call", reviewer);
      // The task branch is the repository's, created from the folder below its root.
      assert.strictEqual(git(outer, "rev-parse", "--abbrev-ref", "HEAD").trim(), "bc/demo");
      assert.include(
        git(outer, "log", "--name-only", "--format=", "-n", "3"),
        "packages/app/add.js",
      );
    }),
);
