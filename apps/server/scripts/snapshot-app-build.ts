// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- a release script over git history and files.
/**
 * Writes the trusted migration snapshot of an earlier app build into the bundled package's legacy/
 * folder, so projects that build installed update through the package CLI (G12.C1). The snapshot is
 * the package's own format 3, built from that commit's vendored package and its own app overlay.
 *
 *   node apps/server/scripts/snapshot-app-build.ts <commit>...
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const repo = NodePath.resolve(import.meta.dirname, "../../..");
const legacy = NodePath.join(repo, "apps/desktop/resources/bridgecode/legacy");
const sha256 = (bytes: string | Buffer) =>
  NodeCrypto.createHash("sha256").update(bytes).digest("hex");
const schema = NodeURL.pathToFileURL(
  NodeModule.createRequire(import.meta.url).resolve("effect/Schema"),
).href;

async function snapshot(commit: string) {
  const temp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bridgecode-app-build-"));
  try {
    const archive = NodeChildProcess.execFileSync(
      "git",
      ["archive", commit, "apps/desktop/resources/bridgecode"],
      { cwd: repo, maxBuffer: 1 << 30 },
    );
    NodeChildProcess.execFileSync("tar", ["-xf", "-"], { input: archive, cwd: temp });
    const overlay = NodePath.join(temp, "appPackage.ts");
    NodeFS.writeFileSync(
      overlay,
      NodeChildProcess.execFileSync(
        "git",
        ["show", `${commit}:apps/server/src/bridgecode/appPackage.ts`],
        { cwd: repo, encoding: "utf8" },
      ).replace('"effect/Schema"', JSON.stringify(schema)),
    );
    const app = (await import(NodeURL.pathToFileURL(overlay).href)) as {
      buildAppPackageSync: (input: { packageRoot: string; outDir: string }) => {
        dir: string;
        version: string;
      };
    };
    const pkg = app.buildAppPackageSync({
      packageRoot: NodePath.join(temp, "apps/desktop/resources/bridgecode"),
      outDir: NodePath.join(temp, "out"),
    });
    // That build's own payload paths and install maps, not today's.
    const manifest = (await import(
      NodeURL.pathToFileURL(NodePath.join(pkg.dir, "src/manifest.mjs")).href
    )) as {
      PAYLOAD_PATHS: string[];
      EDITIONS: Record<string, unknown>;
      payloadMap: (edition: string) => Record<string, string>;
    };
    const read = (p: string) => NodeFS.readFileSync(NodePath.join(pkg.dir, p), "utf8");
    const hook = read("hooks/bridgecode-turn.mjs");
    const files = Object.fromEntries(manifest.PAYLOAD_PATHS.map((p) => [p, read(p)]));
    return {
      version: pkg.version,
      format: 3,
      payload: Object.fromEntries(
        Object.keys(manifest.EDITIONS).map((e) => [e, manifest.payloadMap(e)]),
      ),
      files,
      hookHash: sha256(hook),
      hook,
    };
  } finally {
    NodeFS.rmSync(temp, { recursive: true, force: true });
  }
}

for (const commit of process.argv.slice(2)) {
  const snap = await snapshot(commit);
  const target = NodePath.join(legacy, `${snap.version}.json`);
  const text = JSON.stringify(snap);
  if (NodeFS.existsSync(target) && NodeFS.readFileSync(target, "utf8") !== text)
    throw new Error(`${target} exists with other bytes: one version, two payloads`);
  NodeFS.writeFileSync(target, text);
  console.log(`${snap.version} ${sha256(text).slice(0, 12)} from ${commit}`);
}
