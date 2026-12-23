// G26.C5: which T3 tests fail only in the app; a stopped run continues when repeated.
//   node scripts/contracts/t3-update-tests.mjs <unmodified T3 checkout, installed> <results folder>
// What fails beside other runs (TEST_LANES at a time) runs alone, on T3 first and here if T3 passes it.
// Six rounds before blaming the app: a test that fails half the time once failed three rounds only here.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

const [plain, out] = process.argv.slice(2).map((path) => NodePath.resolve(path));
const ours = process.cwd();
const LANES = Number(process.env.TEST_LANES ?? 4);
const SERVER_PARTS = 8;
const ROUNDS = 6;
NodeFS.mkdirSync(out, { recursive: true });
const read = (file) => JSON.parse(NodeFS.readFileSync(file, "utf8"));
const saved = (name) => NodePath.join(out, `${name.replaceAll(/[^\w.-]+/gu, "-")}.json`);

/** Runs one folder's tests; resolves to the failing test names of each file, and how many passed. */
function vitest(root, folder, args) {
  const scratch = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-tests-"));
  const report = NodePath.join(scratch, "report.json");
  const cwd = NodePath.join(root, folder);
  const vp = NodePath.join(cwd, "node_modules/vite-plus/bin/vp");
  const all = [vp, "test", "run", "--reporter=json", `--outputFile=${report}`, ...args];
  if (folder === "apps/web")
    all.push("--project", args.some((arg) => arg.includes(".browser.")) ? "browser" : "unit");
  const env = {
    ...process.env,
    BRIDGECODE_PACKAGE_ROOT: NodePath.join(root, "apps/desktop/resources/bridgecode"),
  };
  return new Promise((resolve) => {
    // Without a shell, because Windows limits its command lines to 8,191 characters.
    const child = NodeChildProcess.spawn(process.execPath, all, { cwd, env, stdio: "ignore" });
    child.on("close", () => {
      const result = { passed: 0, failing: {} };
      if (!NodeFS.existsSync(report)) result.failing[folder] = ["no report"];
      else
        for (const file of read(report).testResults) {
          const path = NodePath.relative(root, file.name).replaceAll("\\", "/");
          const named = (status) => file.assertionResults.filter((test) => test.status === status);
          const bad = named("failed").map((test) => test.fullName);
          result.passed += named("passed").length;
          if (bad.length) result.failing[path] = bad;
          else if (file.status === "failed") result.failing[path] = ["the file did not load"];
        }
      NodeFS.rmSync(scratch, { recursive: true, force: true, maxRetries: 5 });
      resolve(result);
    });
  });
}

/** Runs `jobs` a few at a time; a job already saved is not run again. */
async function pool(jobs, lanes) {
  const results = new Map();
  const queue = [...jobs];
  const lane = async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const file = saved(job.name);
      const started = Date.now();
      if (!NodeFS.existsSync(file)) {
        NodeFS.writeFileSync(file, JSON.stringify(await job.run(), null, 2));
        const failing = Object.keys(read(file).failing).length;
        const minutes = ((Date.now() - started) / 60_000).toFixed(1);
        console.log(`${job.name}: ${minutes} min, ${failing} file(s) failing`);
      }
      results.set(job, read(file));
    }
  };
  await Promise.all(Array.from({ length: lanes }, lane));
  return results;
}

const packages = NodeFS.readdirSync("packages").map((name) => `packages/${name}`);
const folders = ["apps/web", "apps/desktop", ...packages].filter((folder) =>
  NodeFS.existsSync(NodePath.join(folder, "src")),
);
// Folders beside src that have tests, such as replays. The method in resources has its own test command.
const beside = (folder) => {
  const found = NodeFS.readdirSync(folder, { withFileTypes: true })
    .filter(
      (entry) => entry.isDirectory() && !/^(?:src|resources|node_modules|dist)$/u.test(entry.name),
    )
    .filter(({ name }) =>
      NodeFS.readdirSync(NodePath.join(folder, name), { recursive: true }).some((file) =>
        /\.test\.[cm]?[jt]sx?$/u.test(file),
      ),
    );
  return found.map(({ name }) => `${name}/`);
};
const parts = Array.from({ length: SERVER_PARTS }, (_, i) => `${i + 1}/${SERVER_PARTS}`);
const first = await pool(
  [
    ...parts.map((shard) => ({
      name: `all apps/server ${shard}`,
      run: () => vitest(ours, "apps/server", ["src", `--shard=${shard}`]),
    })),
    ...folders.map((folder) => ({
      name: `all ${folder}`,
      run: () => vitest(ours, folder, ["src", "--maxWorkers=2"]),
    })),
    ...["apps/server", ...folders]
      .filter((folder) => beside(folder).length > 0)
      .map((folder) => ({
        name: `all ${folder} beside src`,
        run: () => vitest(ours, folder, [...beside(folder), "--maxWorkers=2"]),
      })),
    {
      name: "all apps/web in a browser",
      run: () => vitest(ours, "apps/web", [".browser.test.", "--maxWorkers=2"]),
    },
  ],
  LANES,
);

const literal = (text) => text.replaceAll(/[\\^$.*+?()[\]{}|]/gu, "\\$&");
const again = (root, path, tests) => {
  const folder = path.split("/").slice(0, 2).join("/");
  const names = tests.some((test) => /^(?:the file did not load|no report)$/u.test(test))
    ? []
    : ["-t", `^(?:${tests.map(literal).join("|")})$`];
  return vitest(root, folder, [path.slice(folder.length + 1) || "src", ...names]);
};
// A run without a report names the folder instead of a file.
const noFile = (path) => !/\.\w+$/u.test(path);
const rows = [];
// Alone, so nothing here fails because of another run.
for (const [path, tests] of [...first.values()].flatMap((r) => Object.entries(r.failing))) {
  const count = Object.fromEntries(tests.map((test) => [test, { ours: 0, theirs: 0, rounds: 0 }]));
  const stillFailing = async (side, root, round, open) => {
    if (!open.length) return [];
    const job = { name: `${side} ${round} ${path}`, run: () => again(root, path, open) };
    const bad = (await pool([job], 1)).get(job).failing;
    const failed = open.filter(
      (test) => bad[path]?.includes(test) || Object.keys(bad).some(noFile),
    );
    for (const test of failed) count[test][side]++;
    return failed;
  };
  let open = tests;
  for (let round = 1; round <= ROUNDS && open.length; round++) {
    for (const test of open) count[test].rounds = round;
    const theirs = await stillFailing("theirs", plain, round, open);
    // What T3 fails too, or what passes alone, is settled; only a difference needs more runs.
    const rest = open.filter((test) => !theirs.includes(test));
    open = await stillFailing("ours", ours, round, rest);
  }
  for (const test of tests) rows.push({ path, test, ...count[test] });
}

const verdict = ({ ours: mine, theirs, rounds }) => {
  if (theirs > 0) return "fails on unmodified T3 too";
  if (mine === 0) return "passes alone";
  return mine === rounds ? "ONLY OURS FAILS" : "UNRELIABLE HERE";
};
// Where T3 failed at once, the test never ran alone here, so "0 here" would mislead.
const counts = ({ ours: mine, theirs, rounds }) =>
  theirs === rounds
    ? ""
    : ` (alone: failed ${mine} here and ${theirs} on T3, in ${rounds} round(s))`;
const lines = rows.map((row) => `${verdict(row)}: ${row.path} :: ${row.test}${counts(row)}`);
const passed = [...first.values()].reduce((sum, result) => sum + result.passed, 0);
const only = lines.filter((line) => line.startsWith("ONLY"));
const unreliable = lines.filter((line) => line.startsWith("UNRELIABLE"));
const summary = `${passed} tests passed; ${rows.length} failed beside other runs; ${only.length} fail only in the app`;
NodeFS.writeFileSync(
  NodePath.join(out, "tests.txt"),
  `${[summary, ...lines.toSorted()].join("\n")}\n`,
);
console.log([summary, ...only, ...unreliable].join("\n"));
process.exit(only.length ? 1 : 0);
