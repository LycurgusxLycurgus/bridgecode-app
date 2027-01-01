// Formats and then lints the staged files, for the commit hook; in that order, so lint reads the formatted
// file. A file identical to the base's (scripts/t3-base.json) was checked there, and an update stages
// thousands of those.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import { vitePlusCommand } from "./check-changed-command.ts";

const git = (args) =>
  NodeChildProcess.execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const nul = (text) => text.split("\0").filter(Boolean);
const staged = nul(git(["diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z"])).filter(
  (path) => !/^(?:\.repos|native)\//u.test(path),
);
const { commit } = JSON.parse(
  NodeFS.readFileSync(new URL("./t3-base.json", import.meta.url), "utf8"),
);
const base = NodeChildProcess.spawnSync("git", ["cat-file", "-e", `${commit}^{commit}`], {
  stdio: "ignore",
});
if (base.error) throw base.error;

let files = staged;
if (staged.length && base.status === 0) {
  const blobs = new Map();
  for (const entry of nul(git(["ls-tree", "-rz", commit]))) {
    const tab = entry.indexOf("\t");
    const [, type, id] = entry.slice(0, tab).split(" ");
    if (type === "blob") blobs.set(entry.slice(tab + 1), id);
  }
  const identical = new Set();
  for (const entry of nul(git(["ls-files", "--stage", "-z"]))) {
    const tab = entry.indexOf("\t");
    const [, id, stage] = entry.slice(0, tab).split(" ");
    const path = entry.slice(tab + 1);
    if (stage === "0" && blobs.get(path) === id) identical.add(path);
  }
  files = staged.filter((path) => !identical.has(path));
}
console.log(
  `Checking ${files.length} staged files, skipping ${staged.length - files.length} identical to the base.`,
);

function run(command, args) {
  const result = NodeChildProcess.spawnSync(command, args, { stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function check(paths) {
  run(...vitePlusCommand(["fmt", "--no-error-on-unmatched-pattern", ...paths]));
  run(process.execPath, ["scripts/lint-staged.ts", ...paths]);
}

let batch = [];
let length = 0;
for (const path of files) {
  // Keep leading dashes from being read as options, and allow for quoting.
  const arg = path.startsWith("-") ? `./${path}` : path;
  const size = JSON.stringify(arg).length + 1;
  if (length + size > 24_000 && batch.length) {
    check(batch);
    batch = [];
    length = 0;
  }
  batch.push(arg);
  length += size;
}
if (batch.length) check(batch);
