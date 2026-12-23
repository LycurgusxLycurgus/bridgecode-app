// oxlint-disable effecttsgo/node-builtin-import -- the fixtures are real files and processes on disk.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { buildAppPackageSync } from "./appPackage.ts";
import { makeInstaller, receiptKeys } from "./BridgecodeSpine.ts";

const pinned = process.env.BRIDGECODE_PACKAGE_ROOT!;
const prohibited = /\bcodex\s+exec\b|\bclaude\s+(?:-p\b|--print\b)|Bash\((?:codex|claude)\b/iu;
const files = (root: string): string[] =>
  NodeFS.readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const path = NodePath.join(root, entry.name);
    return entry.isDirectory() ? files(path) : [path];
  });

it("refuses an unpatched launch or permission in the active payload", () => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bc-refuse-shell-"));
  const copy = NodePath.join(dir, "pinned");
  NodeFS.cpSync(pinned, copy, { recursive: true });
  const card = NodePath.join(copy, "engine", "cards", "judge.md");
  const original = NodeFS.readFileSync(card, "utf8");
  for (const forbidden of [
    "codex exec",
    "claude -p",
    "claude --print",
    "Bash(codex:*)",
    "Bash(claude:*)",
  ]) {
    NodeFS.writeFileSync(card, `${original}\n${forbidden}\n`);
    assert.throws(
      () => buildAppPackageSync({ packageRoot: copy, outDir: NodePath.join(dir, "out") }),
      /shell agent launch or permission survives/u,
    );
  }
});

it.effect("G3.C6 active package and every installed profile have no shell agent launch", () =>
  Effect.gen(function* () {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bc-no-shell-"));
    const state = NodePath.join(dir, "state");
    const pkg = buildAppPackageSync({
      packageRoot: pinned,
      outDir: NodePath.join(state, "package"),
    });
    for (const file of files(pkg.dir)) {
      const relative = NodePath.relative(pkg.dir, file).replaceAll("\\", "/");
      // Historical snapshots are inert upgrade-verification data, never installed as instructions.
      if (relative.startsWith("legacy/")) continue;
      let content = NodeFS.readFileSync(file, "utf8");
      if (relative === "src/extensions.mjs")
        content = content.replace(/^export const CODEX_EXEC_PERMISSION = .*$/mu, "");
      assert.notMatch(content, prohibited, relative);
    }
    const installer = yield* makeInstaller({
      package: pkg,
      publicKeyPem: receiptKeys(state).publicKeyPem,
    });
    for (const edition of ["fusion", "claude"] as const)
      for (const cheap of ["", "cheapgpt:cheap", "cheapgpt:cheap-100"])
        for (const council of ["", "cloop:town", "cloop:high"]) {
          const root = NodePath.join(dir, `${edition}-${cheap}-${council}`.replaceAll(":", "-"));
          NodeFS.mkdirSync(root);
          const result = yield* installer.install({
            projectRoot: root,
            edition,
            extensions: [cheap, council].filter(Boolean),
          });
          assert.strictEqual(result.state, "ready", result.notice);
          for (const file of files(root))
            assert.notMatch(
              NodeFS.readFileSync(file, "utf8"),
              prohibited,
              NodePath.relative(root, file),
            );
        }
  }),
);
