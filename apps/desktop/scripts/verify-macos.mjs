#!/usr/bin/env node
// Exercise a copied .app with a blank profile. No sign-in, model call, or user checkout.
import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeEvents from "node:events";
import * as NodeTimersPromises from "node:timers/promises";
import { chromium } from "playwright-core";

const app = NodePath.resolve(process.argv[2] ?? "/Applications/Bridgecode.app");
const executable = NodePath.join(app, "Contents/MacOS/Bridgecode");
const resources = NodePath.join(app, "Contents/Resources");
// Match the desktop backend readiness budget on cold Intel launches under Rosetta.
const startupTimeout = 180_000;
const run = (file, args, options = {}) =>
  NodeChildProcess.execFileSync(file, args, {
    timeout: startupTimeout,
    encoding: "utf8",
    ...options,
  }).trim();
run("codesign", ["--verify", "--deep", "--strict", app]);
NodeAssert.equal(
  run("plutil", [
    "-extract",
    "CFBundleIdentifier",
    "raw",
    NodePath.join(app, "Contents/Info.plist"),
  ]),
  "com.bridgecode.app",
);

const home = NodeFS.realpathSync(
  NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "Bridgecode smoke ")),
);
const project = NodePath.join(home, "Test project");
const state = NodePath.join(home, "state");
const env = {
  HOME: home,
  CFFIXED_USER_HOME: home,
  T3CODE_HOME: state,
  TMPDIR: NodeOS.tmpdir(),
  PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
  SHELL: "/bin/zsh",
  LANG: "en_US.UTF-8",
  DO_NOT_TRACK: "1",
  T3CODE_TELEMETRY_ENABLED: "0",
};
NodeFS.mkdirSync(project);
const git = (...args) => run("/usr/bin/git", args, { cwd: project, env });
git("init", "-q", "-b", "main");
git(
  "-c",
  "user.name=Test",
  "-c",
  "user.email=test@localhost",
  "commit",
  "-q",
  "--allow-empty",
  "-m",
  "Fixture",
);
console.log("Testing", app, "in", home);
const child = NodeChildProcess.spawn(
  executable,
  ["--remote-debugging-address=127.0.0.1", "--remote-debugging-port=0", "--lang=en-US"],
  { env, cwd: home, stdio: ["ignore", "ignore", "pipe"] },
);
let stderr = "";
child.stderr.on("data", (chunk) => {
  stderr = (stderr + chunk).slice(-65536);
});
const exited = NodeEvents.once(child, "exit");
let browser, page;
async function waitFor(get, label) {
  const end = Date.now() + startupTimeout;
  while (Date.now() < end && child.exitCode === null && !child.signalCode) {
    const value = get();
    if (value) return value;
    await NodeTimersPromises.setTimeout(200);
  }
  throw new Error("Could not reach " + label);
}
let passed = false;
try {
  const ws = await waitFor(
    () => stderr.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/\S+)/)?.[1],
    "the debugging socket",
  );
  browser = await chromium.connectOverCDP(ws);
  page = await waitFor(
    () =>
      browser
        .contexts()
        .flatMap((c) => c.pages())
        .find((p) => p.url().startsWith("bridgecode://app/")),
    "the app window",
  );
  page.setDefaultTimeout(startupTimeout);
  const button = (name) => page.getByRole("button", { name, exact: true }).first();
  await button("Start without an agent").click();
  await button("Add project").click();
  await page.getByText("Local folder", { exact: true }).first().click();
  const field = page.locator("input").first();
  await field.fill(project + "/");
  await NodeTimersPromises.setTimeout(1000);
  await field.press("Enter");
  await button("Finish later").click();
  const record = JSON.parse(
    NodeFS.readFileSync(NodePath.join(project, ".bridgecode/installation.json"), "utf8"),
  );
  NodeAssert.equal(record.projectRoot, project);
  NodeAssert.match(record.version, /^\d+\.\d+\.\d+-app\.\d+$/);
  await page.evaluate(() => {
    location.hash = "/settings/engine";
  });
  await page.getByText(record.version, { exact: true }).first().waitFor();
  NodeAssert.equal(await page.getByText(record.version, { exact: true }).count(), 2);
  console.log("PASS project setup and Settings → Engine", record.version);
  const node = NodePath.join(state, "userdata/bridgecode/node/node");
  const opts = { cwd: project, env };
  const doctor = run(
    node,
    [
      NodePath.join(state, "userdata/bridgecode/package/bin/bridgecode.mjs"),
      "doctor",
      "--project",
      project,
      "--json",
    ],
    opts,
  );
  NodeAssert.equal(JSON.parse(doctor).ok, true);
  console.log("PASS bundled Node launcher and doctor");
  const version = run(NodePath.join(state, "bin/bcode"), ["--version"], opts);
  NodeAssert.ok(
    version.includes(
      run("plutil", [
        "-extract",
        "CFBundleShortVersionString",
        "raw",
        NodePath.join(app, "Contents/Info.plist"),
      ]),
    ),
  );
  console.log("PASS bcode", version);
  const probe = NodePath.join(home, "terminal.cjs");
  NodeFS.writeFileSync(
    probe,
    `
    const pty = require(process.argv[2]);
    const terminal = pty.spawn('/bin/sh', ['-c', 'echo bridge-terminal'], { cwd:process.cwd() });
    let text = '';
    terminal.onData(chunk => text += chunk);
    terminal.onExit(({exitCode}) => {
      process.exitCode = exitCode || (text.trim() === 'bridge-terminal' ? 0 : 1);
      console.log(text.trim());
    });
  `,
  );
  NodeAssert.equal(
    run(node, [probe, NodePath.join(resources, "app.asar/node_modules/node-pty")], opts),
    "bridge-terminal",
  );
  console.log("PASS packaged terminal");
  passed = true;
} catch (error) {
  if (page)
    await page
      .screenshot({ path: NodePath.join(home, "failure.png"), timeout: 5000 })
      .catch(() => {});
  throw error;
} finally {
  await browser?.close().catch(() => {});
  if (child.exitCode === null && !child.signalCode) child.kill();
  await Promise.race([exited, NodeTimersPromises.setTimeout(5000, undefined, { ref: false })]);
  if (child.exitCode === null && !child.signalCode) child.kill("SIGKILL");
  await exited;
  if (passed) NodeFS.rmSync(home, { recursive: true, force: true });
}
