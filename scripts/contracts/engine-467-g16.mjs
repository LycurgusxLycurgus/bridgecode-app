import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeOS from "node:os";
import * as NodeChildProcess from "node:child_process";
import { buildAppPackageSync } from "../../apps/server/src/bridgecode/appPackage.ts";
const root = NodePath.resolve("apps/desktop/resources/bridgecode"),
  tmp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bc467-"));
const upstream =
  "C:/Users/Baham/Downloads/circuit-flow-test/opencode/bc-codex-v4-beta/codex_iteration/core/bridgecode/package";
const git = (...args) =>
  NodeChildProcess.execFileSync("git", ["-c", "safe.directory=*", "-C", upstream, ...args], {
    maxBuffer: 1 << 28,
  });
function result(id, ok) {
  console.log((ok ? "PASS " : "FAIL ") + id);
  if (!ok) process.exitCode = 1;
}
try {
  const tag = NodePath.join(tmp, "tag");
  NodeFS.mkdirSync(tag);
  if (
    git("rev-parse", "v4.6.7^{commit}").toString().trim() !==
    "ceac68d8c97920b04ed2e1115c3af3484e0f4d51"
  )
    throw Error("Unexpected tag");
  NodeChildProcess.execFileSync("tar", ["-xf", "-"], { cwd: tag, input: git("archive", "v4.6.7") });
  const files = (dir) =>
    NodeFS.readdirSync(dir, { recursive: true })
      .filter((x) => NodeFS.statSync(NodePath.join(dir, x)).isFile())
      .map((x) => x.split(NodePath.sep).join("/"));
  const read = (dir, f) =>
    NodeFS.existsSync(NodePath.join(dir, f))
      ? NodeFS.readFileSync(NodePath.join(dir, f), "latin1").replaceAll("\r\n", "\n")
      : null;
  const expected = new Set(files(tag));
  const snapshots = Array.from(
    { length: 15 },
    (_, i) => "legacy/" + (i < 4 ? "4.6.1-app." + (i + 1) : "4.6.4-exp-app." + (i - 3)) + ".json",
  );
  const diff = [...new Set([...expected, ...files(root), ...snapshots])].filter((f) =>
    snapshots.includes(f)
      ? !NodeFS.existsSync(NodePath.join(root, f))
      : read(tag, f) !== read(root, f),
  );
  for (const f of diff) console.error(f);
  result("G16.C1", !diff.length);
  const pkg = buildAppPackageSync({ packageRoot: root, outDir: NodePath.join(tmp, "out") });
  const test = (...names) =>
    NodeChildProcess.spawnSync(
      "node",
      [
        NodePath.resolve("node_modules/vite-plus/bin/vp"),
        "test",
        "run",
        ...names.map((n) => "src/bridgecode/" + n + ".test.ts"),
      ],
      {
        cwd: "apps/server",
        env: { ...process.env, BRIDGECODE_PACKAGE_ROOT: root },
        stdio: "inherit",
      },
    ).status === 0;
  result("G16.C3", pkg.version === "4.6.7-app.12" && test("packageVersion", "editionAlias"));
  result("G16.C2", test("packageShippedDiff", "packageFixtureDiff", "appPackage"));
} finally {
  NodeFS.rmSync(tmp, { recursive: true, force: true });
}
