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
  const project = (name, ours) => {
    for (const folder of ["apps/server", "packages/shared"]) {
      const root = NodePath.join(scratch, name, folder);
      NodeFS.mkdirSync(NodePath.join(root, "src"), { recursive: true });
      NodeFS.writeFileSync(NodePath.join(root, "package.json"), '{ "type": "module" }');
      links.push(NodePath.join(root, "node_modules"));
      NodeFS.symlinkSync(INSTALLED, links.at(-1), "junction");
    }
    NodeFS.writeFileSync(
      NodePath.join(scratch, name, "packages/shared/src/x.test.ts"),
      tests(ours),
    );
    return NodePath.join(scratch, name);
  };
  try {
    const plain = project("plain", false);
    const cwd = project("ours", true);
    const out = NodePath.join(scratch, "out");
    // The server has no tests here, so its parts are given as done.
    NodeFS.mkdirSync(out);
    for (let part = 1; part <= 8; part++)
      NodeFS.writeFileSync(
        NodePath.join(out, `all-apps-server-${part}-8.json`),
        JSON.stringify({ passed: 0, failing: {}, passing: {} }),
      );
    NodeFS.writeFileSync(
      NodePath.join(out, "all-apps-web-in-a-browser.json"),
      JSON.stringify({ passed: 0, failing: {}, passing: {} }),
    );
    const { status } = NodeChildProcess.spawnSync(process.execPath, [SCRIPT, plain, out], { cwd });
    const text = NodeFS.readFileSync(NodePath.join(out, "tests.txt"), "utf8");
    NodeAssert.match(text, /^fails on unmodified T3 too: \S+ :: a group fails \(in both\)$/mu);
    NodeAssert.match(text, /^ONLY OURS FAILS: \S+ :: a group fails here only /mu);
    NodeAssert.match(text, /^DID NOT RUN ALONE: \S+ :: a group changes its name /mu);
    NodeAssert.doesNotMatch(text, /^passes alone/mu);
    NodeAssert.equal(status, 1);
  } finally {
    // Each link goes first, so that nothing behind it is touched.
    for (const link of links) NodeFS.unlinkSync(link);
    NodeFS.rmSync(scratch, { recursive: true, force: true, maxRetries: 5 });
  }
});
