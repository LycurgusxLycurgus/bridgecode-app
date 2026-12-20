// Runs the tests named by criterion IDs once and prints PASS/FAIL per ID.
// Usage: node engine-467-ids.mjs <package dir> <ID,ID,...> <test file>...
// An ID passes when at least one test whose name carries it ran and none of them failed.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

const [dir, idList, ...files] = process.argv.slice(2);
const ids = idList.split(",");
const out = NodePath.join(
  NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "engine-467-ids-")),
  "report.json",
);
const pattern = ids.map((id) => `${id.replace(".", "\\.")} `).join("|");
NodeChildProcess.spawnSync(
  "npx",
  ["vp", "test", "run", "--reporter=json", `--outputFile=${out}`, "-t", `"${pattern}"`, ...files],
  {
    cwd: NodePath.resolve(dir),
    stdio: "inherit",
    shell: true,
  },
);
let report;
try {
  report = JSON.parse(NodeFS.readFileSync(out, "utf8"));
} catch {
  for (const id of ids) console.log(`FAIL ${id} (no test report)`);
  process.exit(1);
}
const seen = Object.fromEntries(ids.map((id) => [id, { passed: 0, failed: 0 }]));
for (const file of report.testResults ?? [])
  for (const test of file.assertionResults ?? []) {
    if (test.status === "skipped" || test.status === "pending" || test.status === "todo") continue;
    for (const id of ids)
      if (
        new RegExp(`(^|[\\s>])${id.replace(".", "\\.")}(?![0-9])`).test(test.fullName ?? test.title)
      )
        seen[id][test.status === "passed" ? "passed" : "failed"]++;
  }
let ok = true;
for (const id of ids) {
  const { passed, failed } = seen[id];
  const pass = passed > 0 && failed === 0;
  ok &&= pass;
  console.log(`${pass ? "PASS" : "FAIL"} ${id} (${passed} passed, ${failed} failed)`);
}
process.exit(ok ? 0 : 1);
