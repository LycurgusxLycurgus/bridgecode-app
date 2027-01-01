// G26.C3: a copy of an earlier app's database opened by the new app, then the way back in
// docs/user/going-back.md followed and the earlier app opened again. Fields go to <out>/home.txt.
// Usage: node t3-update-home.mjs <earlier app folder> <new app folder> <database> <out>
// The database is only read. Its copy gets empty project folders, so no app reaches a real project.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

const [earlier, updated, source, out] = process.argv.slice(2).map((path) => NodePath.resolve(path));
// Once the new app is installed here it is no longer the earlier one, and the way back would look broken.
const code = (app) => NodeFS.readFileSync(NodePath.join(app, "resources/server.asar"));
if (code(earlier).equals(code(updated))) {
  console.log(
    `NOT OK: ${earlier} holds the new app. Unpack the earlier installer and name its folder.`,
  );
  process.exit(1);
}
const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bridgecode-home-"));
const data = NodePath.join(home, "userdata");
const database = NodePath.join(data, "statev2.sqlite");
const report = [];
let failed = false;
const say = (ok, text) => {
  failed ||= !ok;
  report.push(`${ok ? "ok" : "NOT OK"}: ${text}`);
  console.log(report.at(-1));
};

/** The database's version, and a digest of what a user sees in it. */
function contents(file) {
  const db = new NodeSqlite.DatabaseSync(file);
  try {
    const rows = (sql) => db.prepare(sql).all();
    const seen = {
      projects: rows("select project_id, title from projection_projects order by 1"),
      threads: rows("select thread_id, title from orchestration_v2_projection_threads order by 1"),
      messages: rows(
        "select message_id, json_extract(payload_json, '$.text') text from orchestration_v2_projection_messages order by 1",
      ),
    };
    const version = rows("select max(migration_id) version from effect_sql_migrations")[0].version;
    const counts = Object.entries(seen).map(([name, list]) => `${list.length} ${name}`);
    const digest = NodeCrypto.createHash("sha256").update(JSON.stringify(seen)).digest("hex");
    return { version, text: `${counts.join(", ")}, digest ${digest.slice(0, 12)}` };
  } finally {
    db.close();
  }
}

const freePort = () =>
  new Promise((resolve) => {
    const server = NodeNet.createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

/** Both apps log this line at their normal level once their threads are loaded. */
const LOADED = "V2 orchestration recovery completed";

/**
 * Starts the server as the desktop does and waits for recovery or the compaction marker.
 * Returns "started", "exited" or "silent". Only an exit is a refusal.
 */
async function open(app, name, marker) {
  const port = await freePort();
  const exe = NodeFS.readdirSync(app).find((file) => /^(?!uninstall).*\.exe$/iu.test(file));
  const entry = NodePath.join(app, "resources/server.asar/apps/server/dist/bin.mjs");
  const env = {
    ...process.env,
    T3CODE_HOME: home,
    ELECTRON_RUN_AS_NODE: "1",
    T3CODE_TELEMETRY_ENABLED: "false",
  };
  delete env.BRIDGECODE_PACKAGE_ROOT;
  const child = NodeChildProcess.spawn(NodePath.join(app, exe), [entry, "--bootstrap-fd", "3"], {
    cwd: home,
    env,
    stdio: ["ignore", "pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  child.stdio[3].end(
    JSON.stringify({
      mode: "desktop",
      noBrowser: true,
      port,
      t3Home: home,
      host: "127.0.0.1",
      desktopBootstrapToken: NodeCrypto.randomUUID(),
      tailscaleServeEnabled: false,
      tailscaleServePort: 443,
    }),
  );
  let log = "";
  const ready = await new Promise((resolve) => {
    const timer = setTimeout(() => end("silent"), 240_000);
    const poll = marker
      ? setInterval(() => {
          if (NodeFS.existsSync(marker)) end("started");
        }, 250)
      : undefined;
    const end = (value) => {
      clearTimeout(timer);
      clearInterval(poll);
      resolve(value);
    };
    for (const stream of [child.stdout, child.stderr])
      stream.on("data", (chunk) => {
        log += chunk;
        if (!marker && log.includes(LOADED)) end("started");
      });
    child.once("exit", () => end("exited"));
  });
  if (child.exitCode === null && child.signalCode === null) {
    child.kill();
    await new Promise((resolve) => child.once("exit", resolve));
  }
  NodeFS.writeFileSync(NodePath.join(out, `home-${name}.log`), log);
  return ready;
}

try {
  NodeFS.mkdirSync(out, { recursive: true });
  NodeFS.mkdirSync(data, { recursive: true });
  for (const end of ["", "-wal"])
    if (NodeFS.existsSync(source + end)) NodeFS.copyFileSync(source + end, database + end);
  NodeFS.writeFileSync(
    NodePath.join(data, "settings.json"),
    JSON.stringify({
      installBridgecodeAutomatically: false,
      continueThreadsAfterServerUpdate: false,
      enableProviderUpdateChecks: false,
    }),
  );
  const db = new NodeSqlite.DatabaseSync(database);
  const projects = db.prepare("select project_id from projection_projects").all();
  const move = db.prepare("update projection_projects set workspace_root = ? where project_id = ?");
  projects.forEach(({ project_id }, i) => {
    const folder = NodePath.join(home, "projects", String(i));
    NodeFS.mkdirSync(folder, { recursive: true });
    move.run(folder, project_id);
  });
  db.exec("pragma wal_checkpoint(truncate)");
  db.close();

  const before = contents(database);
  say(true, `earlier database: version ${before.version}, ${before.text}`);
  // The new app shortens its history a minute after it starts; what a user sees must survive that too.
  const start = await open(updated, "updated", NodePath.join(data, "compacted-at-v2"));
  say(start === "started", `the new app on it: ${start}, waited for compaction`);
  const after = contents(database);
  say(after.version > before.version, `the new app brought it to version ${after.version}`);
  say(after.text === before.text, `after the update: ${after.text}`);

  const copy = NodePath.join(data, "before-update", `statev2-${before.version}.sqlite`);
  say(NodeFS.existsSync(copy), `the copy exists: before-update/${NodePath.basename(copy)}`);
  // Not a condition: it says what the way back must warn about.
  say(true, `the earlier app on the updated database: ${await open(earlier, "on-updated")}`);

  const aside = NodePath.join(home, "aside");
  NodeFS.mkdirSync(aside);
  for (const end of ["", "-wal", "-shm"])
    if (NodeFS.existsSync(database + end))
      NodeFS.renameSync(database + end, NodePath.join(aside, `statev2.sqlite${end}`));
  NodeFS.copyFileSync(copy, database);
  const again = await open(earlier, "earlier");
  say(again === "started", `the earlier app on the copy: ${again}`);
  const back = contents(database);
  say(
    back.version === before.version && back.text === before.text,
    `back on version ${back.version}: ${back.text}`,
  );
} catch (error) {
  say(false, String(error?.stack ?? error));
} finally {
  NodeFS.writeFileSync(NodePath.join(out, "home.txt"), `${report.join("\n")}\n`);
  NodeFS.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
}
process.exitCode = failed ? 1 : 0;
