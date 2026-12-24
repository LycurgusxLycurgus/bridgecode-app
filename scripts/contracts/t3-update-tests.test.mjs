// Runs the real test command on two small projects with real test runs: ours, and T3 without our mistakes.
import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";
import * as NodeURL from "node:url";

const SCRIPT = NodeURL.fileURLToPath(new URL("./t3-update-tests.mjs", import.meta.url));
const INSTALLED = NodePath.resolve(NodePath.dirname(SCRIPT), "../../packages/shared/node_modules");

/** A grouped test that both fail, one that only ours fails, and one whose name is new at every run. */
const tests = (ours) => `import { describe, expect, it } from "vite-plus/test";
describe("a group", () => {
  it("fails (in both)", () => expect(1).toBe(2));
  it("fails here only", () => expect(1).toBe(${ours ? 2 : 1}));
  it(\`changes its name \${Date.now()}\`, () => expect(1).toBe(2));
});
`;

NodeTest.test("a failure only here is named, and a test that did not run is no pass", () => {
  const scratch = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-update-tests-"));
  const links = [];
  const project = (name, ours, installed = true) => {
    for (const folder of ["apps/server", "packages/shared"]) {
      const root = NodePath.join(scratch, name, folder);
      NodeFS.mkdirSync(NodePath.join(root, "src"), { recursive: true });
      NodeFS.writeFileSync(NodePath.join(root, "package.json"), '{ "type": "module" }');
      if (!installed) continue;
      links.push(NodePath.join(root, "node_modules"));
      NodeFS.symlinkSync(INSTALLED, links.at(-1), "junction");
    }
    NodeFS.writeFileSync(
      NodePath.join(scratch, name, "packages/shared/src/x.test.ts"),
      tests(ours),
    );
    return NodePath.join(scratch, name);
  };
  const compare = (plain, cwd) => {
    const out = NodeFS.mkdtempSync(NodePath.join(scratch, "out-"));
    // The server and the web app have no tests here, so their parts are given as done.
    const parts = Array.from({ length: 8 }, (_, i) => `all-apps-server-${i + 1}-8.json`);
    for (const file of [...parts, "all-apps-web-in-a-browser.json"])
      NodeFS.writeFileSync(
        NodePath.join(out, file),
        JSON.stringify({ passed: 0, failing: {}, passing: {} }),
      );
    const { status } = NodeChildProcess.spawnSync(process.execPath, [SCRIPT, plain, out], { cwd });
    return { status, text: NodeFS.readFileSync(NodePath.join(out, "tests.txt"), "utf8") };
  };
  try {
    const cwd = project("ours", true);
    const { status, text } = compare(project("plain", false), cwd);
    NodeAssert.match(text, /^fails on unmodified T3 too: \S+ :: a group fails \(in both\)$/mu);
    NodeAssert.match(text, /^ONLY OURS FAILS: \S+ :: a group fails here only /mu);
    NodeAssert.match(text, /^DID NOT RUN ALONE: \S+ :: a group changes its name /mu);
    NodeAssert.doesNotMatch(text, /^passes alone/mu);
    NodeAssert.equal(status, 1);
    // A T3 checkout that was never installed runs nothing, so it excuses nothing.
    const bare = compare(project("bare", false, false), cwd);
    NodeAssert.doesNotMatch(bare.text, /^(?:fails on unmodified T3|passes alone)/mu);
    NodeAssert.match(bare.text, /^DID NOT RUN ALONE: \S+ :: a group fails here only /mu);
    NodeAssert.equal(bare.status, 1);
  } finally {
    // Each link goes first, so that nothing behind it is touched.
    for (const link of links) NodeFS.unlinkSync(link);
    NodeFS.rmSync(scratch, { recursive: true, force: true, maxRetries: 5 });
  }
});
