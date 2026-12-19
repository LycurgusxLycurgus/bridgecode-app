// @effect-diagnostics nodeBuiltinImport:off - fixtures exercise the real earlier app and CLI.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeCrypto from "node:crypto";
import * as NodeChildProcess from "node:child_process";
import * as NodeURL from "node:url";
import * as NodeModule from "node:module";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { APP_PACKAGE_VERSION, PINNED_VERSION, buildAppPackageSync } from "./appPackage.ts";
import { makeInstaller, receiptKeys } from "./BridgecodeSpine.ts";

const pinned = NodePath.resolve("../desktop/resources/bridgecode");
const sha = (bytes: string | Buffer) => NodeCrypto.createHash("sha256").update(bytes).digest("hex");
const snapshot = (root: string): Record<string, string> => {
  const result: Record<string, string> = {};
  const walk = (dir: string, prefix = "") => {
    for (const entry of NodeFS.readdirSync(dir, { withFileTypes: true })) {
      const name = prefix + entry.name;
      if (entry.isDirectory()) walk(NodePath.join(dir, entry.name), `${name}/`);
      else result[name] = NodeFS.readFileSync(NodePath.join(dir, entry.name)).toString("base64");
    }
  };
  walk(root);
  return result;
};

/** The last app build that shipped Bridgecode 4.6.0, before the app moved to the package's CLI. */
const EARLIER_APP = "36fb4d898a76653fa2f380eca6c2743bfd87ea28";

async function earlierApp(temp: string, root: string) {
  // the earlier app: BridgecodeSpine.ts installerFor builds its payload from the bundled package.
  const archive = NodeChildProcess.execFileSync(
    "git",
    ["archive", EARLIER_APP, "apps/desktop/resources/bridgecode"],
    { cwd: NodePath.resolve("../.."), maxBuffer: 1 << 30 },
  );
  NodeChildProcess.execFileSync("tar", ["-xf", "-"], { input: archive, cwd: temp });
  const packageRoot = NodePath.join(temp, "apps/desktop/resources/bridgecode");
  // the earlier app: enginePatch.ts buildPayloadSync applies the original engine, policy and roles patches.
  const source = NodeChildProcess.execFileSync(
    "git",
    ["show", `${EARLIER_APP}:apps/server/src/bridgecode/enginePatch.ts`],
    { encoding: "utf8" },
  );
  const bundled = NodePath.join(temp, "earlier-patcher.ts");
  const schema = NodeURL.pathToFileURL(
    NodeModule.createRequire(import.meta.url).resolve("effect/Schema"),
  ).href;
  NodeFS.writeFileSync(bundled, source.replace('"effect/Schema"', JSON.stringify(schema)));
  const patcher = (await import(NodeURL.pathToFileURL(bundled).href)) as {
    buildPayloadSync: (input: { packageRoot: string; outDir: string }) => {
      dir: string;
      digest: string;
      files: Record<string, string>;
    };
    installTarget: (p: string) => string;
  };
  const payload = patcher.buildPayloadSync({ packageRoot, outDir: NodePath.join(temp, "payload") });
  const publicKeyPem = NodeCrypto.generateKeyPairSync("ed25519").publicKey.export({
    type: "spki",
    format: "pem",
  });
  const files = Object.fromEntries(
    Object.entries(payload.files).map(([p, hash]) => [patcher.installTarget(p), hash]),
  );
  files[".bridgecode/receipt-key.pem"] = sha(publicKeyPem);
  // the earlier app: makeInstaller.install writes each installTarget and the public receipt key.
  for (const p of Object.keys(payload.files)) {
    const target = NodePath.join(root, patcher.installTarget(p));
    NodeFS.mkdirSync(NodePath.dirname(target), { recursive: true });
    NodeFS.writeFileSync(target, NodeFS.readFileSync(NodePath.join(payload.dir, p)));
  }
  NodeFS.writeFileSync(NodePath.join(root, ".bridgecode/receipt-key.pem"), publicKeyPem);
  // the earlier app: makeInstaller.install writes enabled metadata after its doctor passes.
  NodeFS.writeFileSync(
    NodePath.join(root, ".bridgecode/app-installation.json"),
    `${JSON.stringify({ app: "t3code", version: "4.6.0", digest: payload.digest, enabled: true, files }, null, 2)}\n`,
  );
  const doctor = NodeChildProcess.execFileSync(
    process.execPath,
    [NodePath.join(root, ".bridgecode/src/app-doctor.mjs"), root],
    { encoding: "utf8" },
  );
  assert.isTrue((JSON.parse(doctor) as { ok: boolean }).ok);
}

it.effect("updates a genuine earlier app installation without losing open tasks or memory", () =>
  Effect.gen(function* () {
    const temp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bridge-earlier-"));
    const root = NodePath.join(temp, "project");
    NodeFS.mkdirSync(root);
    const git = (...args: string[]) =>
      NodeChildProcess.execFileSync(
        "git",
        ["-c", "user.name=test", "-c", "user.email=test@localhost", ...args],
        { cwd: root },
      );
    git("init", "-q", "-b", "main");
    git("commit", "-q", "--allow-empty", "-m", "base");
    yield* Effect.promise(() => earlierApp(temp, root));
    NodeFS.mkdirSync(NodePath.join(root, "agentic"), { recursive: true });
    NodeFS.writeFileSync(NodePath.join(root, "agentic/memory.md"), "memory survives\n");
    NodeChildProcess.execFileSync(
      process.execPath,
      [
        NodePath.join(root, ".bridgecode/engine/engine.mjs"),
        "init",
        "FULL",
        "old-task",
        "fixture task",
      ],
      { cwd: root },
    );
    const before = snapshot(root);
    const state = NodePath.join(temp, "state");
    const pkg = buildAppPackageSync({
      packageRoot: pinned,
      outDir: NodePath.join(state, "package"),
    });
    const installer = yield* makeInstaller({
      package: pkg,
      publicKeyPem: receiptKeys(state).publicKeyPem,
    });
    const held = yield* installer.open({ projectRoot: root, autoInstall: true });
    assert.strictEqual(held.state, "update-held", held.notice);
    assert.include(held.notice, "old-task");
    assert.deepStrictEqual(snapshot(root), before);
    const record = NodeFS.readFileSync(NodePath.join(root, "agentic/tasks/old-task/state.json"));
    const updated = yield* installer.confirmUpdate({
      projectRoot: root,
      fates: [{ slug: "old-task", fate: "later" }],
    });
    assert.strictEqual(updated.state, "ready", updated.notice);
    const after = snapshot(root);
    assert.isTrue(
      Object.entries(after).some(
        ([name, bytes]) => name.includes("archive") && bytes === record.toString("base64"),
      ),
    );
    const report = yield* installer.engineReport({ projectRoot: root });
    assert.strictEqual(report.installedVersion, pkg.version);
  }),
);

/** The last app build that shipped Bridgecode 4.6.1, installing through the package's own CLI. */
const APP_461 = "e8548b922046e725d667cf6c15e12ac7a99de8ce";

type Edition = "exp" | "claude" | "codex";

/** The 4.6.1 app's install: its app package built by its own appPackage.ts, then that package's CLI. */
async function app461(temp: string, root: string, edition: Edition, revision = APP_461) {
  const archive = NodeChildProcess.execFileSync(
    "git",
    ["archive", "--prefix=app461/", revision, "apps/desktop/resources/bridgecode"],
    { cwd: NodePath.resolve("../.."), maxBuffer: 1 << 30 },
  );
  NodeChildProcess.execFileSync("tar", ["-xf", "-"], { input: archive, cwd: temp });
  const source = NodeChildProcess.execFileSync(
    "git",
    ["show", `${revision}:apps/server/src/bridgecode/appPackage.ts`],
    { encoding: "utf8" },
  );
  const bundled = NodePath.join(temp, "app461-package.ts");
  const schema = NodeURL.pathToFileURL(
    NodeModule.createRequire(import.meta.url).resolve("effect/Schema"),
  ).href;
  NodeFS.writeFileSync(bundled, source.replace('"effect/Schema"', JSON.stringify(schema)));
  const earlier = (await import(NodeURL.pathToFileURL(bundled).href)) as {
    buildAppPackageSync: (input: { packageRoot: string; outDir: string }) => { cli: string };
    APP_PACKAGE_VERSION: string;
  };
  const pkg = earlier.buildAppPackageSync({
    packageRoot: NodePath.join(temp, "app461/apps/desktop/resources/bridgecode"),
    outDir: NodePath.join(temp, "app461-package"),
  });
  // the 4.6.1 app: makeInstaller.install runs the package CLI's install with the chosen edition.
  NodeChildProcess.execFileSync(
    process.execPath,
    [
      pkg.cli,
      "install",
      "--edition",
      edition,
      "--extension",
      "cheapgpt:cheap",
      "--no-hooks",
    ].concat(["--project", root, "--json"]),
    { cwd: root, encoding: "utf8" },
  );
  return earlier.APP_PACKAGE_VERSION;
}

/** G12.C1: the project is on the shipped 4.6.7 method of its edition, debug off, doctor passing. */
function assertShipped(root: string, input: Edition | "fusion", cli: string) {
  const edition = input === "exp" ? "fusion" : input;
  const installation = JSON.parse(
    NodeFS.readFileSync(NodePath.join(root, ".bridgecode/installation.json"), "utf8"),
  ) as { version: string; edition: string };
  assert.strictEqual(PINNED_VERSION, "4.6.7");
  assert.strictEqual(installation.version, APP_PACKAGE_VERSION);
  assert.strictEqual(installation.edition, edition);
  const managed = (name: string) => {
    const file = NodePath.join(root, name);
    if (!NodeFS.existsSync(file)) return null;
    const text = NodeFS.readFileSync(file, "utf8");
    const start = text.indexOf("bridgecode:managed:start");
    const end = text.indexOf("bridgecode:managed:end");
    return start >= 0 && end > start ? text.slice(start, end) : null;
  };
  const [policy, other] =
    edition === "codex" ? ["AGENTS.md", "CLAUDE.md"] : ["CLAUDE.md", "AGENTS.md"];
  const block = managed(policy);
  assert.isNotNull(block, `${policy} holds the managed policy`);
  assert.include(block, `version="${APP_PACKAGE_VERSION}"`);
  assert.match(block ?? "", /^version: 4\.6\.7$/mu);
  assert.include(block, `Edition: **${edition}**`);
  assert.isNull(managed(other), `${other} holds no Bridgecode policy`);
  assert.isFalse(NodeFS.existsSync(NodePath.join(root, ".bridgecode/debug")), "debug is off");
  const doctor = NodeChildProcess.execFileSync(
    process.execPath,
    [cli, "doctor", "--project", root, "--json"],
    { encoding: "utf8" },
  );
  assert.isTrue((JSON.parse(doctor) as { ok: boolean }).ok, doctor);
}

const fixture = (prefix: string) => {
  const temp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));
  const root = NodePath.join(temp, "project");
  NodeFS.mkdirSync(root);
  NodeChildProcess.execFileSync("git", ["init", "-q", "-b", "main", root]);
  NodeChildProcess.execFileSync(
    "git",
    ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "base"],
    { cwd: root },
  );
  return { temp, root };
};

const shippedInstaller = (temp: string) =>
  Effect.gen(function* () {
    const state = NodePath.join(temp, "state");
    const pkg = buildAppPackageSync({
      packageRoot: pinned,
      outDir: NodePath.join(state, "package"),
    });
    const installer = yield* makeInstaller({
      package: pkg,
      publicKeyPem: receiptKeys(state).publicKeyPem,
    });
    return { pkg, installer };
  });

it.effect.each(["fusion", "claude", "codex"] as const)(
  "G12.C1 a new %s install is on the shipped 4.6.7 method of its edition",
  (edition) =>
    Effect.gen(function* () {
      const { temp, root } = fixture("bridge-new-");
      const { pkg, installer } = yield* shippedInstaller(temp);
      const result = yield* installer.install({ projectRoot: root, edition });
      assert.strictEqual(result.state, "ready", result.notice);
      assertShipped(root, edition, pkg.cli);
    }),
);

it.effect.each(["exp", "claude", "codex"] as const)(
  "RT1 G12.C1 the 4.6.1 app's %s install updates to the shipped 4.6.7 method of its edition",
  (edition) =>
    Effect.gen(function* () {
      const { temp, root } = fixture("bridge-461-");
      const earlierVersion = yield* Effect.promise(() => app461(temp, root, edition));
      assert.match(earlierVersion, /^4\.6\.1-app\./u);
      const { pkg, installer } = yield* shippedInstaller(temp);
      const result = yield* installer.open({ projectRoot: root, autoInstall: true });
      assert.strictEqual(result.state, "ready", result.notice);
      assertShipped(root, edition, pkg.cli);
    }),
);

it.effect("G12.C1 the 4.6.0 app's install updates to the shipped 4.6.7 method", () =>
  Effect.gen(function* () {
    const { temp, root } = fixture("bridge-460-");
    yield* Effect.promise(() => earlierApp(temp, root));
    const { pkg, installer } = yield* shippedInstaller(temp);
    const result = yield* installer.open({ projectRoot: root, autoInstall: true });
    assert.strictEqual(result.state, "ready", result.notice);
    assertShipped(root, "exp", pkg.cli);
  }),
);

it.effect("updates an earlier app installation once and preserves all agentic bytes", () =>
  Effect.gen(function* () {
    const temp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bridge-earlier-"));
    const root = NodePath.join(temp, "project");
    NodeFS.mkdirSync(root);
    NodeChildProcess.execFileSync("git", ["init", "-q", root]);
    yield* Effect.promise(() => earlierApp(temp, root));
    NodeFS.mkdirSync(NodePath.join(root, "agentic/nested"), { recursive: true });
    NodeFS.writeFileSync(
      NodePath.join(root, "agentic/nested/memory.bin"),
      Buffer.from([0, 255, 42]),
    );
    const memory = snapshot(NodePath.join(root, "agentic"));
    const state = NodePath.join(temp, "state");
    const pkg = buildAppPackageSync({
      packageRoot: pinned,
      outDir: NodePath.join(state, "package"),
    });
    const installer = yield* makeInstaller({
      package: pkg,
      publicKeyPem: receiptKeys(state).publicKeyPem,
    });
    const first = yield* installer.open({ projectRoot: root, autoInstall: true });
    assert.strictEqual(first.state, "ready", first.notice);
    assert.strictEqual(first.wrote, 1);
    assert.deepStrictEqual(snapshot(NodePath.join(root, "agentic")), memory);
    const before = snapshot(root);
    const second = yield* installer.open({ projectRoot: root, autoInstall: true });
    assert.strictEqual(second.state, "ready", second.notice);
    assert.strictEqual(second.wrote, 0);
    assert.deepStrictEqual(snapshot(root), before);
    const doctor = NodeChildProcess.execFileSync(
      process.execPath,
      [pkg.cli, "doctor", "--project", root, "--json"],
      { encoding: "utf8" },
    );
    assert.isTrue((JSON.parse(doctor) as { ok: boolean }).ok);
  }),
);

const history467 = [
  "186ad37ddb",
  "993b6b5ac3",
  "7f36d4f004",
  "2d4585f571",
  "7d1c00b5e3",
  "b3e1ff815d",
  "3edfcf0dca",
  "d05fe25fd2",
  "6db090f107",
  "61cc73157f",
  "78d653718a",
];
const cases467 = [
  ...history467.map((revision, index) => ({
    revision,
    build: index + 1,
    edition: "fusion" as const,
    extensions: ["cheapgpt:cheap"],
  })),
  ...(["fusion", "codex", "claude"] as const).flatMap((edition) =>
    ["", "cheapgpt:cheap", "cheapgpt:cheap-100"].flatMap((cheap) =>
      ["", "cloop:town", "cloop:high"].map((council) => ({
        edition,
        extensions: [cheap, council].filter(Boolean),
        revision: "",
        build: 0,
      })),
    ),
  ),
];
it.effect.each(cases467)(
  "G12.C1 preserves project bytes %j",
  ({ edition, revision, build, extensions }) =>
    Effect.gen(function* () {
      const { temp, root } = fixture("bc467-");
      try {
        if (revision) {
          const old = yield* Effect.promise(() => app461(temp, root, "exp", revision));
          assert.strictEqual(old, "4.6.4-exp-app." + build);
        }
        const memory = NodePath.join(root, "agentic");
        const override = NodePath.join(root, ".bridgecode", "roles.override.json");
        NodeFS.mkdirSync(memory, { recursive: true });
        NodeFS.mkdirSync(NodePath.dirname(override), { recursive: true });
        NodeFS.writeFileSync(NodePath.join(memory, "memory.bin"), Buffer.from([0, 255, 1]));
        NodeFS.writeFileSync(override, '{ "planner": {"effort":"medium"} }\r\n');
        const before = snapshot(memory),
          bytes = NodeFS.readFileSync(override);
        const { installer, pkg } = yield* shippedInstaller(temp);
        const result = yield* revision
          ? installer.open({ projectRoot: root, autoInstall: true })
          : installer.install({ projectRoot: root, edition, extensions });
        assert.strictEqual(result.state, "ready", result.notice);
        assertShipped(root, edition, pkg.cli);
        assert.strictEqual(pkg.version, "4.6.7-app.12");
        const metadata = JSON.parse(
          NodeFS.readFileSync(NodePath.join(root, ".bridgecode/installation.json"), "utf8"),
        );
        assert.deepStrictEqual(
          metadata.extensions.map((x: { id: string }) => x.id).sort(),
          extensions.map((x) => x.replace(":", "-")).sort(),
        );
        assert.deepStrictEqual(NodeFS.readFileSync(override), bytes);
        assert.deepStrictEqual(snapshot(memory), before);
      } finally {
        NodeFS.rmSync(temp, { recursive: true, force: true });
      }
    }),
);
