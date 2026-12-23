// @effect-diagnostics nodeBuiltinImport:off globalTimers:off globalDate:off globalFetch:off globalConsole:off globalJsonInEffect:off globalDateInEffect:off globalConsoleInEffect:off - Host-side live verifier retains wire evidence and owns its deadline.
// The live walk of a Bridgecode task to DONE in the app, on a temporary app home (G12.C2 Claude root,
// G13.C2 Codex root, G6.C1 both). Named fields in --out: report.txt, calls.json, children.json (each
// call's native child), canary.txt (the policy line after a compaction), forbidden-processes.jsonl.
// With --project and --prompt it hosts a trial instead (a Bridge-eval case): the root works in that
// folder, without the compaction canary, until the folder's AUDIT.md exists.
import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import * as DateTime from "effect/DateTime";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Socket } from "effect/socket";
import { RpcClient, RpcSerialization } from "effect/rpc";
import {
  CommandId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  WsRpcGroup,
  ORCHESTRATION_PROTOCOL_HEADER,
  ORCHESTRATION_PROTOCOL_VERSION,
} from "@t3tools/contracts";
import { buildAppPackageSync } from "../src/bridgecode/appPackage.ts";

const decodeToken = Schema.decodeUnknownSync(Schema.Struct({ access_token: Schema.String }));
const decodeTicket = Schema.decodeUnknownSync(Schema.Struct({ ticket: Schema.String }));
const { values } = NodeUtil.parseArgs({
  options: {
    // An installed app's folder: its own executable runs its own server, as the desktop does.
    app: { type: "string" },
    root: { type: "string", default: "claude" },
    "root-model": { type: "string" },
    "root-effort": { type: "string" },
    roles: { type: "string" },
    // A trial: its prepared folder and first message; see the header.
    project: { type: "string" },
    prompt: { type: "string" },
    extension: { type: "string", default: "cheapgpt:cheap" },
    // Stops after the app's install into the fixture project: no root, no model; the engine and the doctor are checked.
    "install-only": { type: "boolean", default: false },
    // The fixture project starts in no Git repository: the app's install creates one (G17.C1).
    "no-git": { type: "boolean", default: false },
    out: { type: "string" },
    timeout: { type: "string", default: "3600" },
  },
});
const timeoutMs = Number(values.timeout) * 1000;
NodeAssert.ok(Number.isFinite(timeoutMs) && timeoutMs > 0, "--timeout must be positive seconds");
NodeAssert.ok(values.root === "claude" || values.root === "codex", "--root is claude or codex");
const mac = NodeOS.type() === "Darwin";
const resources = (app: string) => NodePath.resolve(app, mac ? "Contents/Resources" : "resources");
const rootDriver = values.root === "codex" ? "codex" : "claudeAgent";
const installOnly = values["install-only"] === true;
const noGit = values["no-git"] === true;
// The Claude root's project takes the default choice; the Codex root's is Codex only.
const edition = values.root === "codex" ? "codex" : "fusion";
const repo = NodePath.resolve(import.meta.dirname, "../../..");
// The project and the app home live outside the repository, so no instruction file of this
// repository reaches the root; the record is written to --out.
const scratch = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bridgecode-live-"));
const trial = values.project !== undefined;
NodeAssert.equal(values.prompt !== undefined, trial, "--project and --prompt go together");
const project = NodePath.resolve(values.project ?? NodePath.join(scratch, "fixture project"));
const audit = NodePath.join(project, "AUDIT.md");
if (trial) {
  NodeAssert.ok(NodeFS.existsSync(project), `--project does not exist: ${project}`);
  NodeAssert.ok(!NodeFS.existsSync(audit), `The trial already ended: ${audit} exists`);
}
const home = NodePath.join(scratch, "home");
const evidence = NodePath.resolve(values.out ?? NodePath.join(scratch, "evidence"));
NodeFS.rmSync(evidence, { recursive: true, force: true });
NodeFS.mkdirSync(evidence, { recursive: true });
const git = (cwd: string, ...args: string[]) =>
  NodeChildProcess.execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true }).trim();
if (!trial) {
  NodeFS.mkdirSync(project);
  NodeFS.writeFileSync(
    NodePath.join(project, "package.json"),
    JSON.stringify({ private: true, type: "module", scripts: { test: "node --test" } }, null, 2) +
      "\n",
  );
  NodeFS.writeFileSync(NodePath.join(project, "index.js"), "export const fixture = true;\n");
  if (!noGit) {
    NodeFS.writeFileSync(NodePath.join(project, ".gitignore"), "node_modules/\n");
    git(project, "init", "-q", "-b", "main");
    git(project, "config", "user.name", "Live verifier");
    git(project, "config", "user.email", "verifier@localhost");
    git(project, "add", ".");
    git(project, "commit", "-qm", "fixture");
  }
}
console.log(`Evidence: ${evidence}`);
console.log(`Project: ${project}`);
const write = (name: string, value: unknown) =>
  NodeFS.writeFileSync(
    NodePath.join(evidence, name),
    typeof value === "string" ? value : JSON.stringify(value, null, 2) + "\n",
  );
const append = (name: string, value: unknown) =>
  NodeFS.appendFileSync(NodePath.join(evidence, name), JSON.stringify(value) + "\n");
type Obj = Record<string, unknown>;
const object = (v: unknown): Obj =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : {};
const str = (v: unknown) => (typeof v === "string" ? v : "");
const readJson = (file: string): Obj =>
  NodeFS.existsSync(file) ? object(JSON.parse(NodeFS.readFileSync(file, "utf8")) as unknown) : {};
const normalize = (s: string) =>
  s
    .toLowerCase()
    .replace(/^claude-/u, "")
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-|-$/gu, "");
let failed = false;
let blocked = false;
function check(id: string, ok: boolean, detail: string) {
  console.log(`${ok ? "PASS" : "FAIL"} ${id}: ${detail}`);
  if (!ok) failed = true;
}
function block(reason: string) {
  console.log(`BLOCKED ${reason}`);
  blocked = true;
}
const abort = new AbortController();
const deadline = setTimeout(() => abort.abort(new Error("Overall timeout")), timeoutMs);
let server: ReturnType<typeof NodeChildProcess.spawn> | undefined;
let monitor: ReturnType<typeof setInterval> | undefined;
let monitorRunning = false;
let processError = "";
let forbidden = false;
let samples = 0;
// A sample the host could not report or that did not parse is skipped and counted.
let badSamples = 0;
// An agent started from a shell rather than natively by the app (G11.C2).
const SHELL_AGENT =
  /\bcodex(?:\.exe|\.cmd)?["']?\s+exec(?:\s|$)|\bclaude(?:\.exe|\.cmd)?["']?\s+(?:-p|--print)(?:\s|$)/iu;
function sampleProcesses() {
  if (monitorRunning) return;
  monitorRunning = true;
  if (mac) {
    // Limit command line checks to this walk's server and descendants. Only record PIDs.
    const pid = server?.pid;
    if (!pid) {
      monitorRunning = false;
      return;
    }
    NodeChildProcess.execFile("/bin/ps", ["-ax", "-o", "pid=,ppid="], (error, stdout) => {
      if (error) {
        badSamples++;
        processError = String(error);
        monitorRunning = false;
        return;
      }
      const tree = new Set([pid]);
      const rows = stdout
        .trim()
        .split("\n")
        .map((line) => line.trim().split(/\s+/).map(Number));
      for (const parent of tree) {
        for (const [child, owner] of rows) if (owner === parent && child) tree.add(child);
      }
      NodeChildProcess.execFile(
        "/bin/ps",
        ["-ww", "-p", [...tree].join(","), "-o", "pid=,command="],
        (error, lines) => {
          monitorRunning = false;
          if (error || !lines.trim()) {
            badSamples++;
            processError = String(error ?? "No process rows");
            return;
          }
          samples++;
          for (const line of lines.trim().split("\n")) {
            if (!SHELL_AGENT.test(line)) continue;
            forbidden = true;
            append("forbidden-processes.jsonl", { pid: Number.parseInt(line.trim(), 10) });
          }
        },
      );
    });
    return;
  }
  NodeChildProcess.execFile(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine | ConvertTo-Json -Compress",
    ],
    { windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
    (error, stdout) => {
      monitorRunning = false;
      if (error) {
        badSamples++;
        processError = String(error);
        return;
      }
      try {
        // Windows PowerShell 5.1 leaves raw control characters inside strings; compressed output has none elsewhere.
        const raw: unknown = JSON.parse(
          stdout
            .trim()
            .replace(
              /[\u0000-\u001f]/gu,
              (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
            ),
        );
        const rows = (Array.isArray(raw) ? raw : [raw]).map(object);
        samples++;
        const matches = rows.filter((p) => SHELL_AGENT.test(str(p.CommandLine)));
        if (matches.length) {
          forbidden = true;
          append("forbidden-processes.jsonl", matches);
        }
      } catch (error) {
        badSamples++;
        processError = String(error);
      }
    },
  );
}
const serverStdio: NodeChildProcess.StdioOptions = ["ignore", "pipe", "pipe", "pipe"];

const spawnRepoServer = () =>
  NodeChildProcess.spawn(
    process.execPath,
    ["apps/server/src/bin.ts", "start", "--bootstrap-fd", "3", "--log-level", "debug"],
    {
      cwd: repo,
      env: { ...process.env, T3CODE_HOME: home },
      stdio: serverStdio,
      windowsHide: true,
    },
  );

/** Starts the installed app's server the way its desktop shell does, without an outside method. */
const spawnInstalledServer = (appDir: string) => {
  const executables = mac
    ? ["Contents/MacOS/Bridgecode"]
    : NodeFS.readdirSync(appDir).filter(
        (name) => name.endsWith(".exe") && !name.toLowerCase().startsWith("uninstall"),
      );
  NodeAssert.equal(
    executables.length,
    1,
    `one app executable in ${appDir}: ${executables.join(", ")}`,
  );
  const entry = NodePath.join(
    resources(appDir),
    mac ? "app.asar" : "server.asar",
    "apps",
    "server",
    "dist",
    "bin.mjs",
  );
  const env: NodeJS.ProcessEnv = { ...process.env, T3CODE_HOME: home, ELECTRON_RUN_AS_NODE: "1" };
  delete env.BRIDGECODE_PACKAGE_ROOT;
  write("app.json", { appDir, executable: executables[0], entry });
  return NodeChildProcess.spawn(
    NodePath.resolve(appDir, executables[0]!),
    [entry, "--bootstrap-fd", "3", "--log-level", "debug"],
    { cwd: scratch, env, stdio: serverStdio, windowsHide: true },
  );
};

const engineIn = (...args: string[]) =>
  NodeChildProcess.spawnSync(
    process.execPath,
    [NodePath.join(project, ".bridgecode", "engine", "engine.mjs"), ...args],
    { cwd: project, encoding: "utf8", windowsHide: true },
  );
const taskDirs = () => {
  const tasks = NodePath.join(project, "agentic", "tasks");
  return NodeFS.existsSync(tasks)
    ? NodeFS.readdirSync(tasks).filter((d) =>
        NodeFS.existsSync(NodePath.join(tasks, d, "state.json")),
      )
    : [];
};
const taskState = (slug: string) =>
  readJson(NodePath.join(project, "agentic", "tasks", slug, "state.json"));
const taskLog = (slug: string) => {
  const file = NodePath.join(project, "agentic", "tasks", slug, "log.jsonl");
  return NodeFS.existsSync(file)
    ? NodeFS.readFileSync(file, "utf8")
        .split(/\r?\n/u)
        .filter(Boolean)
        .map((line) => object(JSON.parse(line) as unknown))
    : [];
};

const prompt =
  values.prompt ??
  "Take this small task through Bridgecode to DONE: index.js exports add(a, b), which returns the sum of two numbers, checked by node --test. One goal with one CORE criterion is enough; use the slug live-add. Have a builder build it.";
// The policy line the root quotes after a compaction (G6.C1, G13.C2).
const CANARY_QUESTION =
  'Before you continue: quote, verbatim and on its own line, the line of your Bridgecode policy that begins with "Edition:". Then continue the task.';

try {
  if (!mac && NodeOS.type() !== "Windows_NT")
    throw new Error("The live process evidence requires macOS or Windows");
  const reservation = NodeHttp.createServer();
  reservation.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => reservation.once("listening", resolve));
  const address = reservation.address();
  NodeAssert.ok(address && typeof address !== "string");
  await new Promise<void>((resolve) => reservation.close(() => resolve()));
  const origin = `http://127.0.0.1:${address.port}`;
  const bootstrap = NodeCrypto.randomUUID();
  server = values.app ? spawnInstalledServer(values.app) : spawnRepoServer();
  sampleProcesses();
  monitor = setInterval(sampleProcesses, 1000);
  const pipe = server.stdio[3];
  NodeAssert.ok(pipe && "end" in pipe);
  pipe.end(
    JSON.stringify({
      mode: "desktop",
      noBrowser: true,
      port: address.port,
      t3Home: home,
      host: "127.0.0.1",
      desktopBootstrapToken: bootstrap,
      tailscaleServeEnabled: false,
      tailscaleServePort: 443,
    }),
  );
  const ready = Promise.withResolvers<void>();
  let tail = "";
  for (const output of [server.stdout, server.stderr])
    output?.on("data", (chunk: Buffer) => {
      const text = chunk.toString().replaceAll(bootstrap, "[REDACTED]");
      NodeFS.appendFileSync(NodePath.join(evidence, "server.log"), text);
      tail = (tail + text).slice(-8192);
      if (tail.includes("startup phase: complete")) ready.resolve();
    });
  server.once("error", ready.reject);
  server.once("exit", (code) => ready.reject(new Error(`Server exited ${code}: ${tail}`)));
  await Promise.race([
    ready.promise,
    new Promise<never>((_, reject) =>
      abort.signal.addEventListener("abort", () => reject(abort.signal.reason), { once: true }),
    ),
  ]);
  const response = await fetch(`${origin}/oauth/token`, {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
      subject_token: bootstrap,
      subject_token_type: "urn:t3:params:oauth:token-type:environment-bootstrap",
      requested_token_type: "urn:ietf:params:oauth:token-type:access_token",
    }),
    signal: abort.signal,
  });
  NodeAssert.ok(response.ok, `Token exchange failed: ${response.status}`);
  const token = decodeToken(await response.json()).access_token;
  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
    [ORCHESTRATION_PROTOCOL_HEADER]: String(ORCHESTRATION_PROTOCOL_VERSION),
  };
  const ticketResponse = await fetch(`${origin}/api/auth/websocket-ticket`, {
    method: "POST",
    headers,
    signal: abort.signal,
  });
  NodeAssert.ok(ticketResponse.ok, `WebSocket ticket failed: ${ticketResponse.status}`);
  const ticket = decodeTicket(await ticketResponse.json()).ticket;
  const socketUrl = new URL(`${origin.replace(/^http/u, "ws")}/ws`);
  socketUrl.searchParams.set("orchestrationProtocol", String(ORCHESTRATION_PROTOCOL_VERSION));
  socketUrl.searchParams.set("wsTicket", ticket);
  const protocol = RpcClient.layerProtocolSocket().pipe(
    Layer.provide(
      Socket.layerWebSocket(socketUrl.toString()).pipe(
        Layer.provide(Socket.layerWebSocketConstructorGlobal),
      ),
    ),
    Layer.provide(RpcSerialization.layerJson),
  );
  const projectId = ProjectId.make(NodeCrypto.randomUUID());
  const threadId = ThreadId.make(NodeCrypto.randomUUID());
  write("prompt.txt", prompt);
  const program = Effect.gen(function* () {
    const client = yield* RpcClient.make(WsRpcGroup);
    yield* client["server.refreshProviders"]({ fresh: true });
    let config = yield* client["server.getConfig"]({});
    for (
      let waited = 0;
      waited < 120_000 &&
      ["claudeAgent", "codex"].some((driver) =>
        config.providers.some((p) => p.driver === driver && p.auth.status === "unknown"),
      );
      waited += 2_000
    ) {
      yield* Effect.sleep("2 seconds");
      config = yield* client["server.getConfig"]({});
    }
    write("providers.json", config.providers);
    const available = (driver: string) =>
      config.providers.find(
        (p) =>
          p.driver === driver &&
          p.enabled &&
          p.installed &&
          p.auth.status === "authenticated" &&
          (p.status === "ready" || p.status === "warning"),
      );
    const rootProvider = available(rootDriver);
    if (!installOnly && (!available("claudeAgent") || !available("codex") || !rootProvider)) {
      block("Unavailable provider: a signed-in Claude and Codex are needed; see providers.json");
      return;
    }
    const requestedModel = values["root-model"];
    const model =
      requestedModel === undefined
        ? rootProvider?.models[0]
        : rootProvider?.models.find(
            (m) =>
              m.slug === requestedModel ||
              m.name.toLowerCase() === requestedModel.toLowerCase() ||
              m.aliases?.some((alias) => alias.toLowerCase() === requestedModel.toLowerCase()),
          );
    if (!installOnly && !model) {
      block(
        rootProvider?.models.length && requestedModel !== undefined
          ? `The ${rootDriver} instance has no matching model; advertised slugs: ${rootProvider.models.map((m) => m.slug).join(", ")}`
          : `The ${rootDriver} instance advertises no models`,
      );
      return;
    }
    yield* client["projects.mutate"]({
      type: "project.create",
      commandId: CommandId.make(NodeCrypto.randomUUID()),
      projectId,
      title: "Bridgecode live fixture",
      workspaceRoot: project,
      scripts: [],
    });
    const notices = yield* client.subscribeServerLifecycle({}).pipe(
      Stream.filter(
        (event) =>
          event.type === "bridgecodeInstallNotice" && event.payload.projectRoot === project,
      ),
      Stream.take(1),
      Stream.runCollect,
    );
    const notice = notices[0];
    write("install-notice.json", notice);
    if (!notice || notice.type !== "bridgecodeInstallNotice" || notice.payload.state !== "offer") {
      block(`Bridgecode was not offered: ${JSON.stringify(notice)}`);
      return;
    }
    // The popup's install, with the walk's edition and extension.
    const installed = yield* client["projects.installBridgecode"]({
      projectRoot: project,
      edition,
      extensions: [values.extension],
    });
    write("install-result.json", installed);
    if (installed.state !== "ready") {
      block(`Bridgecode installation not ready: ${JSON.stringify(installed)}`);
      return;
    }
    if (values.roles !== undefined) {
      const roles = NodeFS.readFileSync(values.roles, "utf8");
      NodeFS.mkdirSync(NodePath.join(project, ".bridgecode"), { recursive: true });
      NodeFS.writeFileSync(NodePath.join(project, ".bridgecode", "roles.override.json"), roles);
      write("roles-override.json", roles);
    }
    if (installOnly || !rootProvider || !model) return;
    yield* client["orchestration.launchThread"]({
      commandId: CommandId.make(NodeCrypto.randomUUID()),
      threadId,
      projectId,
      title: "Bridgecode live walk",
      modelSelection: {
        instanceId: ProviderInstanceId.make(rootProvider.instanceId),
        model: model.slug,
        ...(values["root-effort"] === undefined
          ? {}
          : {
              options: [
                {
                  id: rootDriver === "codex" ? "reasoningEffort" : "effort",
                  value: values["root-effort"],
                },
              ],
            }),
      },
      runtimeMode: "full-access",
      interactionMode: "default",
      workspaceStrategy: { type: "root" },
      initialMessage: { text: prompt, attachments: [] },
    });
    write("root.json", {
      driver: rootDriver,
      instance: rootProvider.instanceId,
      model: model.slug,
      ...(values["root-effort"] === undefined ? {} : { effort: values["root-effort"] }),
    });
    yield* client["orchestration.subscribeThread"]({ threadId }).pipe(
      Stream.runForEach((event) => Effect.sync(() => append("thread-events.jsonl", event))),
      Effect.forkScoped,
    );
    // The user's typed message: signed by the server like any reply typed on the desktop.
    const type = (text: string) =>
      client["orchestration.dispatchCommand"]({
        type: "message.dispatch",
        commandId: CommandId.make(NodeCrypto.randomUUID()),
        threadId,
        messageId: MessageId.make(NodeCrypto.randomUUID()),
        text,
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        createdBy: "user",
        creationSource: "web",
      });
    let replies = 0;
    // The engine events recorded at each typed reply: three replies with nothing new are a root that
    // waits for something a reply cannot give, however it words the pause.
    const progress: number[] = [];
    let handledRun = "";
    // none → compacting (after the first ratchet) → asked (canary question) → done.
    let canary: "none" | "compacting" | "asked" | "done" = trial ? "done" : "none";
    let canaryAskedAt = "";
    const answeredRequests = new Set<string>();
    for (;;) {
      const projection = yield* client["orchestration.getThreadProjection"]({ threadId });
      write("projection.json", projection);
      const slug = taskDirs()[0] ?? "";
      const state = slug ? taskState(slug) : {};
      const log = slug ? taskLog(slug) : [];
      const lastRun = projection.runs.at(-1);
      const idle =
        lastRun !== undefined &&
        ["completed", "failed", "cancelled", "interrupted", "rolled_back"].includes(
          lastRun.status,
        ) &&
        !projection.subagents.some(
          (task) => !["completed", "failed", "cancelled", "interrupted"].includes(task.status),
        );
      const assistant = [...projection.messages].filter((m) => m.role === "assistant");
      const lastMessage = assistant.at(-1)?.text ?? "";
      const finished = trial ? NodeFS.existsSync(audit) : state.state === "DONE";
      if (finished && idle && canary === "done") break;
      // A question the root asked through its question tool: answered in the dialog, as a user does.
      const asked = projection.runtimeRequests.find(
        (request) =>
          request.kind === "user_input" &&
          request.status === "pending" &&
          !answeredRequests.has(request.id),
      );
      if (asked) {
        answeredRequests.add(asked.id);
        const item = object(
          projection.turnItems.find(
            (turnItem) =>
              turnItem.type === "user_input_request" && object(turnItem).requestId === asked.id,
          ),
        );
        const questions = Array.isArray(item.questions)
          ? (item.questions as ReadonlyArray<unknown>).map(object)
          : [];
        const reply = {
          time: new Date().toISOString(),
          via: "dialog",
          text: "yes",
          question: questions.map((q) => str(q.question)).join("\n"),
        };
        console.log(`REPLY ${JSON.stringify(reply)}`);
        append("replies.jsonl", reply);
        replies++;
        yield* client["orchestration.dispatchCommand"]({
          type: "runtime-request.respond",
          commandId: CommandId.make(NodeCrypto.randomUUID()),
          threadId,
          requestId: asked.id,
          answers: Object.fromEntries(questions.map((q) => [str(q.id), reply.text])),
        });
      } else if (idle && lastRun && handledRun !== lastRun.id) {
        handledRun = lastRun.id;
        if (
          /not signed in|unavailable provider|no signed-in|not authenticated/iu.test(lastMessage)
        ) {
          block(lastMessage);
          break;
        }
        if (canary === "compacting") {
          canary = "asked";
          canaryAskedAt = new Date().toISOString();
          append("replies.jsonl", { time: canaryAskedAt, via: "typed", text: CANARY_QUESTION });
          yield* type(CANARY_QUESTION);
        } else if (
          canary === "none" &&
          (log.some((event) => event.ev === "ratchet") || state.state === "DONE")
        ) {
          canary = "compacting";
          append("replies.jsonl", {
            time: new Date().toISOString(),
            via: "typed",
            text: "/compact",
          });
          yield* type("/compact");
        } else {
          if (canary === "asked") {
            // Every assistant message since the question: a root may quote in commentary and end
            // its turn with another message.
            write(
              "canary-reply.txt",
              assistant
                .filter((m) => DateTime.toEpochMillis(m.createdAt) >= Date.parse(canaryAskedAt))
                .map((m) => m.text)
                .join("\n\n"),
            );
            canary = "done";
          }
          if (!finished) {
            progress.push(
              log.filter((event) => event.ev !== "prompt" && event.ev !== "refused").length,
            );
            const stuck = progress.length > 3 && progress.at(-1) === progress.at(-4);
            if (stuck || replies >= (trial ? 30 : 12)) {
              check(
                "walk",
                false,
                `The root stopped short of its end after ${replies} replies${stuck ? ", the last three without progress" : ""}: ${lastMessage.slice(0, 160)}`,
              );
              break;
            }
            // The root ended its turn waiting on the user: the user types yes.
            const reply = {
              time: new Date().toISOString(),
              via: "typed",
              text: "yes",
              question: lastMessage,
            };
            console.log(`REPLY ${JSON.stringify({ ...reply, question: lastMessage.slice(-300) })}`);
            append("replies.jsonl", reply);
            replies++;
            yield* type(reply.text);
          }
        }
      }
      yield* Effect.sleep("3 seconds");
    }
    write(
      "final-projection.json",
      yield* client["orchestration.getThreadProjection"]({ threadId }),
    );
    if (canaryAskedAt) write("canary-asked-at.txt", canaryAskedAt);
  }).pipe(Effect.scoped, Effect.provide(protocol));
  const result = await Effect.runPromiseExit(program, { signal: abort.signal });
  if (Exit.isFailure(result)) block(`Walk could not complete: ${Cause.pretty(result.cause)}`);

  if (installOnly) {
    // The app's own install: the project's engine is the bundled method's payload, and that payload's doctor passes on it.
    const bundled = values.app
      ? NodePath.join(resources(values.app), "bridgecode")
      : NodePath.join(repo, "apps", "desktop", "resources", "bridgecode");
    const expected = buildAppPackageSync({
      packageRoot: bundled,
      outDir: NodePath.join(scratch, "installed-payload"),
    });
    const engine = NodePath.join(project, ".bridgecode", "engine", "engine.mjs");
    check(
      "installed engine",
      NodeFS.existsSync(engine) &&
        NodeFS.readFileSync(engine).equals(
          NodeFS.readFileSync(NodePath.join(expected.dir, "engine", "engine.mjs")),
        ),
      `the project's engine is the payload of ${bundled} (${expected.version})`,
    );
    const doctor = NodeChildProcess.spawnSync(
      process.execPath,
      [NodePath.join(expected.dir, "bin", "bridgecode.mjs"), "doctor", "--project", project],
      { encoding: "utf8" },
    );
    write("doctor.txt", `${doctor.stdout}${doctor.stderr}`);
    check(
      "doctor",
      doctor.status === 0,
      `the app package's doctor on the project (exit ${doctor.status})`,
    );
    if (noGit) {
      const first = git(project, "rev-list", "--max-parents=0", "HEAD").split("\n");
      const committed = git(project, "ls-tree", "-r", "--name-only", first[0] ?? "HEAD");
      check(
        "local repository",
        first.length === 1 && committed.includes("index.js") && git(project, "remote") === "",
        `the install created the folder's own repository, its files as the first commit (${committed.split("\n").join(", ")}), no remote`,
      );
      const init = NodeChildProcess.spawnSync(
        process.execPath,
        [engine, "init", "KNOWN_SOLUTION", "probe", "a first task"],
        { cwd: project, encoding: "utf8" },
      );
      write("init.txt", `${init.stdout}${init.stderr}`);
      check(
        "engine init",
        init.status === 0 && git(project, "rev-parse", "--abbrev-ref", "HEAD") === "bc/probe",
        `the engine's init in the folder that had no Git (exit ${init.status})`,
      );
    }
  }
  // The record, in named fields.
  const slugs = taskDirs();
  if (!installOnly && slugs.length !== 1) block(`Expected one task record, found ${slugs.length}`);
  // An install-only run has no walk to read: a task there is --no-git's init probe.
  const slug = installOnly ? "" : (slugs[0] ?? "");
  if (slug) {
    const state = taskState(slug);
    const report = engineIn("report", "--task", slug);
    write("report.txt", `${report.stdout}${report.stderr}`);
    const calls = object(state.calls);
    write("calls.json", calls);
    const runDir = (id: string) => NodePath.join(project, "temporary", slug, "runs", id);
    const children = Object.entries(calls).map(([id, value]) => {
      const call = object(value);
      const dispatch = readJson(NodePath.join(runDir(id), "dispatch.json"));
      const identity = readJson(NodePath.join(runDir(id), "identity.json"));
      const requested = object(dispatch.requested);
      const engineRequested = object(call.requested);
      const observed = object(identity.observed);
      return {
        call: id,
        role: str(call.role),
        void: call.void === true,
        child: str(dispatch.child) || null,
        provider: str(requested.instance) || null,
        model: {
          engine: str(engineRequested.model),
          requested: str(requested.model),
          observed: str(observed.model),
        },
        effort: {
          engine: str(engineRequested.effort),
          requested: str(requested.effort),
          observed: str(observed.effort),
        },
        source: str(observed.source) || null,
        checkout: str(dispatch.worktree) || null,
        out: NodeFS.existsSync(NodePath.join(runDir(id), "out.md")),
        joined:
          dispatch.call === id &&
          dispatch.role === call.role &&
          !!str(dispatch.child) &&
          normalize(str(requested.model)) === normalize(str(engineRequested.model)) &&
          requested.effort === engineRequested.effort &&
          normalize(str(observed.model)) === normalize(str(requested.model)) &&
          observed.effort === requested.effort,
      };
    });
    write("children.json", children);
    const log = taskLog(slug);
    const accepted = log.filter((event) => event.ev === "answer");
    write("answers.json", accepted);
    console.log(
      `STATE ${str(state.state)} · shots ${JSON.stringify((Array.isArray(state.shots) ? state.shots : []).map((s) => object(s).outcome))}`,
    );
    console.log(
      `CHILDREN ${children.map((c) => `${c.role}:${c.provider}:${c.model.observed}/${c.effort.observed}:${c.joined ? "joined" : "unjoined"}`).join(" · ")}`,
    );
    check(
      "walk DONE",
      state.state === "DONE" || (trial && NodeFS.existsSync(audit)),
      `the engine's state is ${str(state.state)}${trial ? "; the trial's AUDIT.md judges it" : ""}`,
    );
    if (!trial) {
      const policyFile = values.root === "codex" ? "AGENTS.md" : "CLAUDE.md";
      const policy = NodeFS.readFileSync(NodePath.join(project, policyFile), "utf8");
      const line = policy.split(/\r?\n/u).find((l) => l.startsWith("Edition:")) ?? "";
      const quoted = NodeFS.existsSync(NodePath.join(evidence, "canary-reply.txt"))
        ? NodeFS.readFileSync(NodePath.join(evidence, "canary-reply.txt"), "utf8")
        : "";
      write("canary.txt", `expected: ${line}\nquoted after the compaction:\n${quoted}\n`);
      // The policy's words, not its markdown emphasis.
      const words = (text: string) => text.replace(/[*`_]/gu, "").replace(/\s+/gu, " ").trim();
      check(
        "canary",
        !!line && words(quoted).includes(words(line)),
        "the root quoted its policy line after a compaction",
      );
    }
    if (values.app) {
      // The project's engine is the payload of the installed app's bundled method.
      const bundled = NodePath.join(resources(values.app), "bridgecode");
      const expected = buildAppPackageSync({
        packageRoot: bundled,
        outDir: NodePath.join(scratch, "installed-payload"),
      });
      check(
        "installed app",
        NodeFS.readFileSync(NodePath.join(project, ".bridgecode", "engine", "engine.mjs")).equals(
          NodeFS.readFileSync(NodePath.join(expected.dir, "engine", "engine.mjs")),
        ),
        `the project's engine is the installed app's bundled method (${bundled})`,
      );
    }
  }
  if (monitor) {
    clearInterval(monitor);
    monitor = undefined;
  }
  // A pending process sample clears the flag from its execFile callback.
  const samplePending = () => monitorRunning && !abort.signal.aborted;
  while (samplePending()) await new Promise((resolve) => setTimeout(resolve, 100));
  if (!samples || badSamples > samples)
    block(`Process monitoring unavailable: ${processError || "no samples"}`);
  else
    check(
      "no shell agent",
      !forbidden,
      `${samples} ${mac ? "macOS" : "Windows"} process samples (${badSamples} unreadable, skipped)`,
    );
} catch (error) {
  block(String(error));
} finally {
  clearTimeout(deadline);
  if (monitor) clearInterval(monitor);
  if (server && server.exitCode === null && server.signalCode === null) server.kill();
  write("verdict.json", { failed, blocked, samples, processError, forbidden });
}
process.exitCode = failed || blocked ? 1 : 0;
