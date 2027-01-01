// Runs the real script in a small repository that holds each case an update meets.
import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";
import * as NodeURL from "node:url";

const { after, before, test } = NodeTest;

const SCRIPT = NodeURL.fileURLToPath(new URL("./t3-update.mjs", import.meta.url));
const manifest = (version) => `{\n  "name": "x",\n  "version": "${version}"\n}\n`;
const lines = (...text) => `${text.join("\n")}\n`;
const VERSIONED = ["apps/server", "apps/desktop", "apps/web", "packages/contracts"].map(
  (folder) => `${folder}/package.json`,
);

let repo;
const git = (...args) =>
  NodeChildProcess.execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: "pipe" }).trim();
const run = (...args) => {
  const { status, stdout, stderr } = NodeChildProcess.spawnSync("node", [SCRIPT, ...args], {
    cwd: repo,
    encoding: "utf8",
  });
  return { status, out: stdout + stderr };
};
const read = (path) => NodeFS.readFileSync(NodePath.join(repo, path), "utf8");
const write = (files) => {
  for (const [path, text] of Object.entries(files)) {
    const file = NodePath.join(repo, path);
    if (text === null) NodeFS.rmSync(file);
    else {
      NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
      NodeFS.writeFileSync(file, text);
    }
  }
};
const save = (files, message) => {
  write(files);
  git("add", "-A");
  git("commit", "-qm", message);
  return git("rev-parse", "HEAD");
};

const web = (name) => `apps/web/src/${name}`;
const catalog = (language) => web(`i18n/translations/${language}.json`);
const cli = (name) => `apps/server/src/cli/${name}`;
const help = 'help("Run T3 Code in this terminal");';
// One sentence as the catalogs hold it; a release may split its spaces and name its parts otherwise.
const use = (command, ...words) => [...words, { t: "code", i: 1, c: command }, "."];
const context = ["a", "b", "c", "d", "e"];
const code = ["```sh", "run", "```", ""];

before(() => {
  repo = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-update-test-"));
  git("init", "-qb", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  git("config", "core.autocrlf", "false");
  const migration = "apps/server/src/persistence/Migrations";
  const base = save(
    {
      ...Object.fromEntries(VERSIONED.map((path) => [path, manifest("0.1.0")])),
      [`${migration}/001_first.ts`]: "",
      [web("name.ts")]: lines('hello("T3 Code");'),
      [web("layout.ts")]: lines('hello("T3 Code", { one: 1 });'),
      [web("both.ts")]: lines(...context, "limit = 1", ...context),
      // Both sides change these too, though ours looks like only layout or only a name.
      [web("space.ts")]: lines('join("");'),
      [web("scheme.ts")]: lines('open("t3code://app");'),
      [web("scheme.test.ts")]: lines('open("t3code://app");', 'expect("t3code-dev:");', "ready();"),
      [web("command.ts")]: lines('run("t3code");'),
      "docs/apps.md": lines(...code, "| App     |", "| ------- |", "| hello   |", "| T3 Code |"),
      "docs/fence.md": lines("```", "| hello  |", "```"),
      "docs/page.html": lines("  <p>hello</p>"),
      "docs/list.md": lines("- parent", "  - hello"),
      "docs/code.md": lines("      hello"),
      "docs/span.md": lines("| App |", "| --- |", "| `a hello` |"),
      "docs/pre.html": lines("<pre>", "  <p>hello</p>", "</pre>"),
      "build.py": lines("if ready:", "    start()", "    hello()"),
      "build.yaml": lines("job:", "  steps: build", "  secrets: none"),
      [web("hook.ts")]: lines(...context, ...context),
      [web("deleted.ts")]: lines("theirs", '"https://old.example.com"', ...context),
      "apps/mobile/src/kept.ts": lines("T3 Code"),
      [cli("help.ts")]: lines(help),
      [cli("kept.ts")]: lines('help("Update T3 Code");'),
      [catalog("en")]: JSON.stringify({
        k1: "Open T3 Code",
        k2: "Close",
        k5: use("t3", "Run", " "),
      }),
      [catalog("es")]: JSON.stringify({ k1: "Abrir T3 Code", k2: "Cerrar", k5: use("t3", "Usa ") }),
    },
    "T3 one",
  );
  // T3's next release, tagged as T3 does it: its package files still carry the version before.
  git("checkout", "-qb", "t3");
  save(
    {
      ...Object.fromEntries(VERSIONED.map((path) => [path, manifest("0.1.1")])),
      [`${migration}/002_second.ts`]: "",
      [web("name.ts")]: lines('hello("T3 Code", now, "a T3 thread, by T3 Connect");'),
      [web("layout.ts")]: lines("hello(`T3 Code ${{ one: 1 }}`);"),
      [web("both.ts")]: lines(...context, "limit = 2", ...context),
      [web("space.ts")]: lines('join(";");'),
      [web("scheme.ts")]: lines('open("t3code://app/home");'),
      [web("scheme.test.ts")]: lines(
        'open("t3code://app/home");',
        'expect("t3code-dev:");',
        "loaded();",
      ),
      [web("command.ts")]: lines('run("t3");'),
      "docs/apps.md": lines(...code, "| App     |", "| ------- |", "| updated |", "| T3 Code |"),
      "docs/fence.md": lines("```", "| updated |", "```"),
      "docs/page.html": lines("  <p>updated</p>"),
      "docs/list.md": lines("- parent", "  - updated"),
      "docs/code.md": lines("      updated"),
      "docs/span.md": lines("| App |", "| --- |", "| `a updated` |"),
      "docs/pre.html": lines("<pre>", "  <p>updated</p>", "</pre>"),
      "build.py": lines("if ready:", "    start()", "    updated()"),
      "build.yaml": lines("job:", "  steps: test", "  secrets: none"),
      [web("hook.ts")]: lines("theirs", ...context, ...context),
      [web("deleted.ts")]: lines("theirs changed", '"https://old.example.com"', ...context),
      [web("added.ts")]: lines(
        'hello("T3 Code");',
        "servesT3Code();",
        '"https://new.example.com/x"',
      ),
      [cli("help.ts")]: null,
      [cli("moved.ts")]: lines(`  ${help}`, 'help("Stop T3 Code");'),
      [catalog("en")]: JSON.stringify({ k3: "Open T3 Code", k2: "Close", k4: "Save" }),
      [catalog("es")]: JSON.stringify({ k3: "Abrir T3 Code", k2: "Cerrar", k4: "Guardar" }),
    },
    "T3 two",
  );
  git("tag", "v0.1.2");
  git("checkout", "-q", "main");
  save(
    {
      "scripts/t3-base.json": JSON.stringify({ version: "0.1.0", commit: base }),
      [web("name.ts")]: lines('hello("Bridgecode");'),
      [web("layout.ts")]: lines("hello(", '  "Bridgecode",', "  { one: 1 },", ");"),
      [web("both.ts")]: lines(...context, "limit = 9", ...context),
      [web("space.ts")]: lines('join(" ");'),
      [web("scheme.ts")]: lines('open("bridgecode://app");'),
      [web("scheme.test.ts")]: lines(
        'open("bridgecode://app");',
        'expect("bridgecode-dev:");',
        "ready();",
      ),
      [web("command.ts")]: lines('run("bridgecode");'),
      "docs/apps.md": lines(
        ...code,
        "| App        |",
        "| ---------- |",
        "| hello      |",
        "| Bridgecode |",
      ),
      "docs/fence.md": lines("```", "| hello      |", "```"),
      "docs/page.html": lines("    <p>hello</p>"),
      "docs/list.md": lines("- parent", "    - hello"),
      "docs/code.md": lines("        hello"),
      "docs/span.md": lines("| App |", "| --- |", "| `a  hello` |"),
      "docs/pre.html": lines("<pre>", "    <p>hello</p>", "</pre>"),
      "build.py": lines("if ready:", "    start()", "hello()"),
      "build.yaml": lines("job:", "  steps: build", "secrets: none"),
      [web("hook.ts")]: lines(
        ...context,
        ...context,
        "BridgecodeSpine.start();",
        "if (!excluded.has(folder)) count(folder);",
      ),
      [web("deleted.ts")]: null,
      [web("ours.ts")]: lines("ours"),
    },
    "Bridgecode",
  );
  git("tag", "app-before");
});
after(() => NodeFS.rmSync(repo, { recursive: true, force: true, maxRetries: 5 }));

test("an update, from the merge to a clean check", async (t) => {
  await t.test("G25.C1 measuring changes nothing and names what needs judgment", () => {
    const { status, out } = run("measure", "v0.1.2");
    NodeAssert.equal(status, 0, out);
    NodeAssert.match(out, /Database version 1 to 2/u);
    NodeAssert.match(out, /^New web address: new\.example\.com in apps\/web\/src\/added\.ts$/mu);
    NodeAssert.doesNotMatch(out, /old\.example\.com/u);
    NodeAssert.match(out, /left to judgment 11\n/u);
    for (const name of ["both", "space", "scheme", "command"])
      NodeAssert.match(out, new RegExp(`^ {2}apps/web/src/${name}\\.ts: 1 conflicting`, "mu"));
    NodeAssert.match(out, /^ {2}build\.yaml: 1 conflicting/mu);
    NodeAssert.equal(git("status", "--porcelain"), "");
  });

  await t.test("G25.C1 a merge over someone's own edit is refused and changes nothing", () => {
    write({ [web("name.ts")]: "mine\n" });
    const { status, out } = run("merge", "v0.1.2");
    NodeAssert.equal(status, 1);
    NodeAssert.match(out, /Nothing was changed\.[\s\S]*name\.ts/u);
    NodeAssert.equal(git("status", "--porcelain"), `M ${web("name.ts")}`);
    git("checkout", "-q", "--", ".");
  });

  await t.test("G25.C1 the merge settles names and layout, and marks only real conflicts", () => {
    const { status, out } = run("merge", "v0.1.2");
    NodeAssert.equal(status, 0, out);
    NodeAssert.equal(
      read(web("name.ts")),
      lines('hello("Bridgecode", now, "a Bridgecode thread, by T3 Connect");'),
    );
    NodeAssert.equal(read(web("layout.ts")), lines("hello(`Bridgecode ${{ one: 1 }}`);"));
    NodeAssert.equal(
      read(web("hook.ts")),
      lines(
        "theirs",
        ...context,
        ...context,
        "BridgecodeSpine.start();",
        "if (!excluded.has(folder)) count(folder);",
      ),
    );
    NodeAssert.equal(
      read(web("added.ts")),
      lines('hello("Bridgecode");', "servesT3Code();", '"https://new.example.com/x"'),
    );
    NodeAssert.equal(read("apps/mobile/src/kept.ts"), lines("T3 Code"));
    // The app kept T3's name in the first line, so it stays where T3 moved it.
    NodeAssert.equal(read(cli("moved.ts")), lines(`  ${help}`, 'help("Stop Bridgecode");'));
    NodeAssert.equal(NodeFS.existsSync(NodePath.join(repo, web("deleted.ts"))), false);
    NodeAssert.match(read(web("both.ts")), /^<{7} [\s\S]*limit = 9[\s\S]*limit = 2[\s\S]*^>{7} /mu);
    NodeAssert.equal(
      read("docs/apps.md"),
      lines(...code, "| App     |", "| ------- |", "| updated |", "| Bridgecode |"),
    );
    NodeAssert.equal(read("docs/page.html"), lines("  <p>updated</p>"));
    NodeAssert.equal(
      read(web("scheme.test.ts")),
      lines('open("bridgecode://app/home");', 'expect("bridgecode-dev:");', "loaded();"),
    );
    const marked = git("grep", "-l", "^<<<<<<< ");
    const judged = ["command.ts", "scheme.ts", "space.ts"]
      .map(web)
      .concat(
        "build.yaml",
        "build.py",
        "docs/list.md",
        "docs/code.md",
        "docs/span.md",
        "docs/fence.md",
        "docs/pre.html",
      );
    NodeAssert.deepEqual(marked.split("\n").toSorted(), [web("both.ts"), ...judged].toSorted());
    write(Object.fromEntries(judged.map((path) => [path, "settled\n"])));
    NodeAssert.equal(JSON.parse(read("scripts/t3-base.json")).version, "0.1.2");
    for (const path of VERSIONED) NodeAssert.equal(JSON.parse(read(path)).version, "0.1.2");
  });

  await t.test(
    "G25.C5 translations come back under our name, and the check names a skipped step",
    () => {
      // What the generator leaves: our English under new keys, untranslated.
      const english = {
        n1: "Open Bridgecode",
        k2: "Close",
        k4: "Save",
        n5: use("bcode", "Run "),
      };
      write({ [catalog("en")]: JSON.stringify(english), [catalog("es")]: JSON.stringify(english) });
      NodeAssert.match(run("check", "app-before").out, /^4 translation\(s\) lost: .*es\.json/mu);
      const { status, out } = run("catalogs", "app-before");
      NodeAssert.equal(status, 0, out);
      NodeAssert.deepEqual(JSON.parse(read(catalog("es"))), {
        n1: "Abrir Bridgecode",
        k2: "Cerrar",
        k4: "Guardar",
        n5: use("bcode", "Usa "),
      });
    },
  );

  await t.test(
    "G25.C2 the check names a marker, a leaked name and a lost file or connection, each alone",
    () => {
      const only = (pattern) => {
        const { status, out } = run("check", "app-before");
        NodeAssert.equal(status, 1);
        NodeAssert.match(out, pattern);
        NodeAssert.equal(out.trim().split("\n").length, 1, out);
      };
      only(/^conflict markers: apps\/web\/src\/both\.ts/u);
      write({ [web("both.ts")]: lines(...context, "limit = 9", ...context) });
      // One line forgotten after the rest was settled, in any kind of text file.
      write({ "tools/leftover.py": lines("a = 1", ">>>>>>> theirs") });
      only(/^conflict markers: tools\/leftover\.py/u);
      write({ "tools/leftover.py": null });
      write({ [web("added.ts")]: lines('hello("T3 Code");') });
      only(/^T3's name: apps\/web\/src\/added\.ts/u);
      // The interface never says it, whatever the command line keeps.
      write({ [web("added.ts")]: lines(help) });
      only(/^T3's name: apps\/web\/src\/added\.ts/u);
      write({ [web("added.ts")]: lines('hello("a T3 thread");') });
      only(/^T3's name: apps\/web\/src\/added\.ts/u);
      write({ [web("added.ts")]: lines('hello("Bridgecode");') });
      // A file where the app keeps the name can still gain a line that must not say it.
      const kept = read(cli("kept.ts"));
      write({ [cli("kept.ts")]: `${kept}help("Quit T3 Code");\n` });
      only(/^T3's name: apps\/server\/src\/cli\/kept\.ts: help\("Quit T3 Code"\);/u);
      // The update's record is where a person decides that such a line stays.
      const record = "docs/internals/t3-updates/0.1.2.md";
      const decide = (path, line) =>
        write({
          [record]: lines(
            "# T3 Code 0.1.2",
            "",
            "## T3's name kept",
            "",
            "```text",
            path,
            line,
            "```",
          ),
        });
      decide(cli("kept.ts"), 'help("Quit T3 Code");');
      NodeAssert.equal(run("check", "app-before").status, 0);
      // Only that whole line, and only in that file.
      decide(cli("kept.ts"), 'help("Quit T3 Code"); // and more');
      only(/^T3's name: apps\/server\/src\/cli\/kept\.ts/u);
      decide(cli("other.ts"), 'help("Quit T3 Code");');
      only(/^T3's name: apps\/server\/src\/cli\/kept\.ts/u);
      write({ [record]: null, [cli("kept.ts")]: kept, [web("ours.ts")]: null });
      only(/^lost from app-before: apps\/web\/src\/ours\.ts/u);
      write({ [web("ours.ts")]: lines("ours"), [web("hook.ts")]: lines("theirs") });
      only(/^engine connection lost: BridgecodeSpine\.start \(1 before, 0 now\)/u);
      NodeAssert.equal(
        run("lost", "app-before").out,
        lines(
          `${web("hook.ts")}: BridgecodeSpine.start();`,
          `${web("hook.ts")}: if (!excluded.has(folder)) count(folder);`,
        ),
      );
      // Moved to where T3 now does that work, it is not lost.
      write({
        [web("added.ts")]: lines(
          "BridgecodeSpine.start();",
          "if (!excluded.has(folder))",
          "  count(folder);",
        ),
      });
      NodeAssert.equal(run("lost", "app-before").out, "");
      const clean = run("check", "app-before");
      NodeAssert.equal(clean.status, 0, clean.out);
    },
  );
});
