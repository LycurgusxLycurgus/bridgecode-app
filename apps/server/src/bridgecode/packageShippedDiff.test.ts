// oxlint-disable effecttsgo/node-builtin-import -- compare the package's actual bytes on disk.
import * as NodeFS from "node:fs";
import * as NodeCrypto from "node:crypto";
import * as NodeChildProcess from "node:child_process";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { assert, it } from "@effect/vitest";
import { buildAppPackageSync, enginePatches } from "./appPackage.ts";

const pinned = process.env.BRIDGECODE_PACKAGE_ROOT ?? "";

it.skipIf(!pinned)("G2.C1 the pinned tree matches its recorded content hash", () => {
  const files: Array<{ path: string; hash: string }> = [];
  const walk = (dir: string, prefix = ""): void => {
    for (const entry of NodeFS.readdirSync(dir, { withFileTypes: true })) {
      const relative = `${prefix}${entry.name}`;
      const path = NodePath.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== ".git" && entry.name !== "node_modules") walk(path, `${relative}/`);
      } else if (entry.isFile()) {
        files.push({
          path: `./${relative}`,
          hash: NodeCrypto.createHash("sha256").update(NodeFS.readFileSync(path)).digest("hex"),
        });
      }
    }
  };
  walk(pinned);
  files.sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)));
  const list = files.map(({ path, hash }) => `${hash} *${path}\n`).join("");
  // the pin's recorded hash is architecture Harness's, the one record of the shipped package
  const harness = NodeFS.readFileSync(
    NodePath.resolve(import.meta.dirname, "../../../../agentic/architecture.md"),
    "utf8",
  );
  const recorded = /SHA-256 of its sorted file hash list[^\n]*? is `([0-9a-f]{64})`/u.exec(
    harness,
  )?.[1];
  assert.isDefined(recorded, "architecture Harness records the package's content hash");
  assert.strictEqual(NodeCrypto.createHash("sha256").update(list).digest("hex"), recorded);
});

const expectedEngineLabels = [
  "identity: app record first",
  "identity: identity.json",
  "identity: session log name",
  "identity: held",
  "answer: signed only",
  "issue: signed reply",
  "answer: once",
  "git paths relative to the folder",
  "packet: one-block, vetoes, reply format",
  "call: request key",
  "call: app launch",
];

function containsHunk(text: string, part: string, start: number, count: number): boolean {
  if (!part) return count === 0;
  let offset = text.indexOf(part);
  while (offset !== -1) {
    const first = text.slice(0, offset).split("\n").length;
    const last = text.slice(0, offset + part.length - 1).split("\n").length;
    if (
      count === 0
        ? start >= first - 1 && start <= last
        : start >= first && start + count - 1 <= last
    )
      return true;
    offset = text.indexOf(part, offset + 1);
  }
  return false;
}

it.skipIf(!pinned)("G2.C1 engine diff is bounded by labelled replacements", () => {
  const temp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "patch-check-"));
  try {
    const output = NodePath.join(temp, "shipped");
    buildAppPackageSync({ packageRoot: pinned, outDir: output });
    const before = NodePath.join(pinned, "engine/engine.mjs");
    const after = NodePath.join(output, "engine/engine.mjs");
    const source = NodeFS.readFileSync(before, "utf8");
    const result = NodeFS.readFileSync(after, "utf8");
    const patches = enginePatches(source);
    assert.deepStrictEqual(
      patches.map((patch) => patch.label).sort(),
      [...expectedEngineLabels].sort(),
    );
    assert.isTrue(patches.every((patch) => /^G\d+\.C\d+$/u.test(patch.criterion)));
    const diff = NodeChildProcess.spawnSync(
      "git",
      ["diff", "--no-index", "--no-ext-diff", "--unified=0", "--", before, after],
      { encoding: "utf8" },
    );
    assert.strictEqual(diff.status, 1, diff.stderr);
    const hunks = [...diff.stdout.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gmu)];
    assert.isAbove(hunks.length, 0);
    for (const hunk of hunks) {
      const oldStart = Number(hunk[1]),
        oldCount = Number(hunk[2] ?? 1);
      const newStart = Number(hunk[3]),
        newCount = Number(hunk[4] ?? 1);
      const oldCovered =
        oldCount === 0
          ? patches.some(({ from }) => containsHunk(source, from, oldStart, 0))
          : Array.from({ length: oldCount }, (_, index) => oldStart + index).every((line) =>
              patches.some(({ from }) => containsHunk(source, from, line, 1)),
            );
      const newCovered =
        newCount === 0
          ? patches.some(({ to }) => containsHunk(result, to, newStart, 0))
          : Array.from({ length: newCount }, (_, index) => newStart + index).every((line) =>
              patches.some(({ to }) => containsHunk(result, to, line, 1)),
            );
      assert.isTrue(oldCovered && newCovered, `unlabelled engine diff: ${hunk[0]}`);
    }
  } finally {
    NodeFS.rmSync(temp, { recursive: true, force: true });
  }
});

// These paths come from the shipped entries and the named substitutions, not the diff.
const shipped = [
  "package.json",
  "LICENSE",
  "README.md",
  "CHANGELOG.md",
  "bin",
  "src",
  "bridgecode",
  "engine",
  "roles",
  "editions",
  "hooks",
  "legacy",
];
const substitutions = new Set([
  "src/extensions.mjs",
  "src/hooks.mjs",
  "src/install.mjs",
  "src/verification.mjs",
  "package.json",
  ...(["fusion", "claude", "codex"] as const).flatMap((edition) => [
    `editions/${edition}/${edition === "codex" ? "AGENTS.md" : "CLAUDE.md"}`,
    `editions/${edition}/README_HUMAN.txt`,
  ]),
  ...["cheapgpt-cheap", "cheapgpt-cheap-100", "cloop-town", "cloop-high"].map(
    (id) => `roles/${id}.json`,
  ),
]);

function files(root: string, relative: string): string[] {
  const path = NodePath.join(root, ...relative.split("/"));
  if (!NodeFS.existsSync(path)) return [];
  if (!NodeFS.statSync(path).isDirectory()) return [relative];
  return NodeFS.readdirSync(path).flatMap((name) => files(root, `${relative}/${name}`));
}

it.skipIf(!pinned || !NodeFS.existsSync(pinned))(
  "G2.C1 the shipped package differs only at the named substitution paths",
  () => {
    const temp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bridgecode-diff-"));
    try {
      const output = NodePath.join(temp, "shipped");
      buildAppPackageSync({ packageRoot: pinned, outDir: output });
      const paths = new Set(
        shipped.flatMap((entry) => [...files(pinned, entry), ...files(output, entry)]),
      );
      const changed = [...paths]
        .filter((path) => {
          const before = NodePath.join(pinned, ...path.split("/"));
          const after = NodePath.join(output, ...path.split("/"));
          return (
            !NodeFS.existsSync(before) ||
            !NodeFS.existsSync(after) ||
            !NodeFS.readFileSync(before).equals(NodeFS.readFileSync(after))
          );
        })
        .sort();
      assert.include(changed, "README.md");
      assert.isTrue(NodeFS.existsSync(NodePath.join(pinned, "README.md")));
      assert.isFalse(NodeFS.existsSync(NodePath.join(output, "README.md")));
      assert.deepStrictEqual(
        changed.filter(
          (path) =>
            path !== "engine/engine.mjs" && path !== "README.md" && !substitutions.has(path),
        ),
        [],
      );
    } finally {
      NodeFS.rmSync(temp, { recursive: true, force: true });
    }
  },
);
