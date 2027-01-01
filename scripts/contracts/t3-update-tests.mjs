// G26.C5: which T3 tests fail only in the app; a stopped run continues when repeated.
//   node scripts/contracts/t3-update-tests.mjs <unmodified T3 checkout, installed> <results folder> [folder ...]
// What fails here runs on T3 beside other runs too (TEST_LANES at a time); what T3 passes runs alone on both.
// Six rounds before blaming the app: a test that fails half the time once failed three rounds only here.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

const [checkout, results, ...requested] = process.argv.slice(2);
const plain = NodePath.resolve(checkout);
const out = NodePath.resolve(results);
const ours = process.cwd();
const LANES = Number(process.env.TEST_LANES ?? 4);
const SERVER_PARTS = 8;
const ROUNDS = 6;
const read = (file) => JSON.parse(NodeFS.readFileSync(file, "utf8"));
const saved = (name) => NodePath.join(out, `${name.replaceAll(/[^\w.-]+/gu, "-")}.json`);

/** Runs one folder's tests; resolves to each file's failing and passing test names, and how many passed. */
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
      const result = { passed: 0, failing: {}, passing: {} };
      if (!NodeFS.existsSync(report)) result.failing[folder] = ["no report"];
      else
        for (const file of read(report).testResults) {
          const path = NodePath.relative(root, file.name).replaceAll("\\", "/");
          const named = (status) =>
            file.assertionResults
              .filter((test) => test.status === status)
              .map((test) => test.fullName);
          const bad = named("failed");
          result.passing[path] = named("passed");
          result.passed += result.passing[path].length;
          if (bad.length) result.failing[path] = bad;
          else if (file.status === "failed") result.failing[path] = ["the file did not load"];
        }
      NodeFS.rmSync(scratch, { recursive: true, force: true, maxRetries: 5 });
      resolve(result);
    });
  });
}

// A run without a report names the folder instead of a file.
const noReport = ({ failing }) => Object.keys(failing).some((path) => !/\.\w+$/u.test(path));

/** Runs `jobs` a few at a time; a job already saved is not run again. */
async function pool(jobs, lanes) {
  const results = new Map();
  const queue = [...jobs];
  const lane = async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const file = saved(job.name);
      const started = Date.now();
      const done = NodeFS.existsSync(file);
      const result = done ? read(file) : await job.run();
      results.set(job, result);
      if (!done) {
        // Without a report nothing is known, so repeating the command runs it again.
        if (!noReport(result)) NodeFS.writeFileSync(file, JSON.stringify(result, null, 2));
        const failing = Object.keys(result.failing).length;
        const minutes = ((Date.now() - started) / 60_000).toFixed(1);
        console.log(`${job.name}: ${minutes} min, ${failing} file(s) failing`);
      }
    }
  };
  await Promise.all(Array.from({ length: lanes }, lane));
  return results;
}

const tested = (folder) =>
  NodeFS.existsSync(folder) &&
  NodeFS.readdirSync(folder, { recursive: true }).some((file) =>
    /\.test\.[cm]?[jt]sx?$/u.test(file),
  );
const packages = NodeFS.readdirSync("packages").map((name) => `packages/${name}`);
const folders = ["apps/web", "apps/desktop", ...packages].filter((folder) =>
  tested(NodePath.join(folder, "src")),
);
const known = new Set(["apps/server", "apps/web", ...folders]);
for (const folder of requested) {
  if (!known.has(folder)) throw new Error(`Unknown test folder: ${folder}`);
}
const selected = (folder) => requested.length === 0 || requested.includes(folder);
NodeFS.mkdirSync(out, { recursive: true });
// Folders beside src that have tests, such as replays. The method in resources has its own test command.
const beside = (folder) => {
  const found = NodeFS.readdirSync(folder, { withFileTypes: true })
    .filter(
      (entry) => entry.isDirectory() && !/^(?:src|resources|node_modules|dist)$/u.test(entry.name),
    )
    .filter(({ name }) => tested(NodePath.join(folder, name)));
  return found.map(({ name }) => `${name}/`);
};
const parts = selected("apps/server")
  ? Array.from({ length: SERVER_PARTS }, (_, i) => `${i + 1}/${SERVER_PARTS}`)
  : [];
const first = await pool(
  [
    ...parts.map((shard) => ({
      name: `all apps/server ${shard}`,
      run: () => vitest(ours, "apps/server", ["src", `--shard=${shard}`]),
    })),
    ...folders.filter(selected).map((folder) => ({
      name: `all ${folder}`,
      run: () => vitest(ours, folder, ["src", "--maxWorkers=2"]),
    })),
    ...["apps/server", ...folders]
      .filter((folder) => selected(folder) && beside(folder).length > 0)
      .map((folder) => ({
        name: `all ${folder} beside src`,
        run: () => vitest(ours, folder, [...beside(folder), "--maxWorkers=2"]),
      })),
    ...(selected("apps/web")
      ? [
          {
            name: "all apps/web in a browser",
            run: () => vitest(ours, "apps/web", [".browser.test.", "--maxWorkers=2"]),
          },
        ]
      : []),
  ],
  LANES,
);

// The report joins a test's groups and title with a space; the search joins them with " > ".
const literal = (text) =>
  text.replaceAll(/[\\^$.*+?()[\]{}|]/gu, "\\$&").replaceAll(" ", "(?: > | )");
const wholeFile = (test) => /^(?:the file did not load|no report)$/u.test(test);
const again = (root, path, tests) => {
  const folder = path.split("/").slice(0, 2).join("/");
  const names = tests.some(wholeFile) ? [] : ["-t", `^(?:${tests.map(literal).join("|")})$`];
  return vitest(root, folder, [path.slice(folder.length + 1) || "src", ...names]);
};
const rows = [];
const failing = [...first.values()].flatMap((result) => Object.entries(result.failing));
const rerun = (side, round, path, tests) => ({
  name: `${side} ${round} ${path}`,
  run: () => again(side === "ours" ? ours : plain, path, tests),
});
// Most of these fail on T3 too, and some only after minutes of waiting, so T3's first round shares the lanes.
await pool(
  failing.map(([path, tests]) => rerun("theirs", 1, path, tests)),
  LANES,
);
// Alone from here, so nothing fails because of another run.
for (const [path, tests] of failing) {
  const count = Object.fromEntries(
    tests.map((test) => [test, { ours: 0, theirs: 0, rounds: 0, ran: 0, unknown: 0 }]),
  );
  const stillFailing = async (side, round, open) => {
    if (!open.length) return [];
    const job = rerun(side, round, path, open);
    const result = (await pool([job], 1)).get(job);
    const { failing: bad, passing } = result;
    // Nothing is known of T3 without its report, so it excuses nothing.
    if (side === "theirs" && noReport(result)) for (const test of open) count[test].unknown++;
    // A file that did not load is settled by any of its tests.
    const among = (found, test) =>
      wholeFile(test)
        ? Object.entries(found).some(([file, names]) => file.startsWith(path) && names.length)
        : found[path]?.includes(test);
    const failed = open.filter((test) => among(bad, test) || (side === "ours" && noReport(result)));
    for (const test of failed) count[test][side]++;
    if (side === "ours")
      for (const test of open) if (failed.includes(test) || among(passing, test)) count[test].ran++;
    return failed;
  };
  let open = tests;
  for (let round = 1; round <= ROUNDS && open.length; round++) {
    for (const test of open) count[test].rounds = round;
    const theirs = await stillFailing("theirs", round, open);
    // What T3 fails too, or what passes alone, is settled; only a difference needs more runs.
    const rest = open.filter((test) => !theirs.includes(test));
    open = await stillFailing("ours", round, rest);
  }
  for (const test of tests) rows.push({ path, test, ...count[test] });
}

const verdict = ({ ours: mine, theirs, rounds, ran, unknown }) => {
  if (theirs > 0) return "fails on unmodified T3 too";
  // Nothing failed because nothing ran, so this says nothing about the test.
  if (ran < rounds || unknown > 0) return "DID NOT RUN ALONE";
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
const unrun = lines.filter((line) => line.startsWith("DID NOT RUN"));
const summary = `${passed} tests passed; ${rows.length} failed beside other runs; ${only.length} fail only in the app; ${unrun.length} did not run alone`;
NodeFS.writeFileSync(
  NodePath.join(out, "tests.txt"),
  `${[summary, ...lines.toSorted()].join("\n")}\n`,
);
console.log([summary, ...only, ...unrun, ...unreliable].join("\n"));
process.exit(only.length + unrun.length ? 1 : 0);
