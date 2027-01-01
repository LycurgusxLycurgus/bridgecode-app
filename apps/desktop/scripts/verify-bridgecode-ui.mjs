#!/usr/bin/env node
// Check of the installed Bridgecode app for G8.C3 and G9.C4, in independent segments: each prints its
// verdict from its own evidence, so a fault in one never decides another. Frames go to --out and are
// the hybrid evidence; the restart, Engine section and incompatible/older notices are the gate's walk.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";

const { values } = NodeUtil.parseArgs({
  options: {
    app: { type: "string" },
    out: { type: "string" },
  },
});
const repoRoot = NodePath.resolve(import.meta.dirname, "..", "..", "..");
const appDir =
  values.app ?? NodePath.join(process.env.LOCALAPPDATA ?? "", "Programs", "bridgecode");
const exe = NodePath.join(appDir, "Bridgecode.exe");
const out =
  values.out ??
  NodePath.join(
    repoRoot,
    "temporary",
    "screenshots",
    `ui-walk-${new Date().toISOString().replaceAll(/[:.]/gu, "-")}`,
  );
NodeFS.mkdirSync(out, { recursive: true });
console.log(`Evidence: ${out}`);

const pnpm = NodePath.join(repoRoot, "node_modules", ".pnpm");
const packageDir = (re) => NodeFS.readdirSync(pnpm).find((name) => re.test(name));
const playwrightDir = packageDir(/^playwright@\d/u);
const asarDir = packageDir(/^@electron\+asar@4/u);
if (!playwrightDir || !asarDir || !NodeFS.existsSync(exe)) {
  console.log(
    `BLOCKED ${!NodeFS.existsSync(exe) ? `no installed app at ${exe}` : "Playwright or asar missing"}`,
  );
  console.log("× G8.C3 the installed app could not be checked");
  console.log("× G9.C4 the installed app could not be checked");
  process.exit(1);
}
const { chromium } = await import(
  NodeURL.pathToFileURL(
    NodePath.join(pnpm, playwrightDir, "node_modules", "playwright", "index.mjs"),
  ).href
);
const asar = await import(
  NodeURL.pathToFileURL(
    NodePath.join(pnpm, asarDir, "node_modules", "@electron", "asar", "lib", "asar.js"),
  ).href
);
/** Archive paths use the platform separator. */
const extract = (archive, file) => asar.extractFile(archive, file.replaceAll("/", NodePath.sep));
const appAsar = NodePath.join(appDir, "resources", "app.asar");
const serverAsar = NodePath.join(appDir, "resources", "server.asar");

const walk = { timings: [], shots: [], texts: {}, hashes: {}, checks: {}, notes: [] };
const verdicts = new Map();
const check = (id, ok, detail) => {
  const list = verdicts.get(id) ?? [];
  list.push({ ok, detail });
  verdicts.set(id, list);
  walk.checks[`${id}: ${detail}`] = ok;
  console.log(`${ok ? "  ok" : "  NO"} ${id}: ${detail}`);
};
const save = () =>
  NodeFS.writeFileSync(NodePath.join(out, "walk.json"), JSON.stringify(walk, null, 2));

// G8.C3 (a): the shipped bundles. Every readable text naming T3 is traced to the source that produced
// it; it passes only from the areas outside the window's surfaces (question 14), any other source or
// none fails. The shipped images are the repository's (whose Π hashes the identity scan pins).
/** The Backlog areas (question 14), by source path prefix. */
const backlogAreas = {
  "command-line tool": [
    "apps/server/src/cli/",
    "apps/server/src/binCli",
    "apps/server/src/serviceLauncher",
    "apps/desktop/src/app/DesktopCliCommand.ts",
    "apps/desktop/src/app/DesktopCliShim.ts",
  ],
  "T3 cloud and relay": [
    "apps/server/src/cloud/",
    "packages/client-runtime/src/relay/",
    "apps/server/src/auth/",
    "apps/server/src/peer/PeerClientPairing.ts",
    "apps/web/src/components/clerk/",
  ],
  "admin policy templates": ["apps/server/src/policy/"],
  "agent-facing text": [
    "apps/server/src/mcp/",
    "packages/shared/src/t3McpTool",
    "packages/shared/src/htmlRender.ts",
    "packages/provider-core/src/server/orchestrationInstructions.ts",
    "packages/provider-core/src/server/runtimeInstructions.ts",
    "packages/provider-core/src/server/textGenerationPrompts.ts",
    "apps/server/src/triage/",
    "apps/server/src/orchestration-v2/ContextHandoffService.ts",
    "apps/server/src/feedback/FeedbackReport.ts",
    "apps/server/src/device/AgentDeviceShim.ts",
    "apps/server/src/peer/PeerMcpClient.ts",
  ],
  "display keys shown translated": ["packages/client-runtime/src/work-log/t3ToolSentences.ts"],
  "scripts and code templates": [
    "packages/ssh/src/",
    "apps/server/src/background/KeepAwake.ts",
    "apps/server/src/device/deviceToolMaintenance.ts",
    "packages/provider-pi/src/server/mcpExtensionSource.ts",
    "apps/server/src/preview/PreviewBrowserHost.ts",
    "apps/web/src/components/workflows/WorkflowDefinitionEditor.tsx",
  ],
  "identities other services see": [
    "apps/server/src/vcs/GitVcsDriver.ts",
    "apps/server/src/provider/CodexChatGptAuth.ts",
    "apps/server/src/provider/acp/AntigravityAcpSupport.ts",
    "packages/provider-muse/src/server/sdk.ts",
    "packages/source-control-github/",
    "apps/desktop/src/app/DesktopLegacyLocalStorage.ts",
  ],
  "schema descriptions": ["packages/contracts/src/"],
};
const areaOf = (file) =>
  Object.entries(backlogAreas).find(([, prefixes]) =>
    prefixes.some((p) => file.startsWith(p)),
  )?.[0] ?? null;
/** Texts inside window-side files that are identities, agent instructions or functional names. */
const allowedTexts = [
  /^T3 Code(?: client| · | for GitHub| Test| - | )?$/u,
  /Created in \[T3 Code\]\(https:\/\/t3\.codes\)/u,
  /t3_background_wait|Look into each item|still watches stays linked/u,
  /T3\.workflow/u,
  /T3Code[\\/]+policy\.json/u,
];
const service = /\bt3 connect link\b|T3[ -]Connect|T3[ -]Chat|\bT3[ -]team(?:et|en)?\b/giu;
const literal = /(["'`])((?:(?!\1)[^\\\n]|\\.){0,400}?)\1|>([^<>{}\n]{1,200})</gu;
const namesT3 = (value) => {
  const rest = value.replace(service, "");
  return /\bT3(?:[ -]?Code)?\b/u.test(rest) && /\s/u.test(rest) && !/[=;{}]/u.test(rest);
};
const sha256 = (bytes) => NodeCrypto.createHash("sha256").update(bytes).digest("hex");

const bundles = () => {
  const hits = new Map();
  for (const archive of [appAsar, serverAsar]) {
    for (const entry of asar.listPackage(archive)) {
      if (/node_modules/u.test(entry) || !/\.(js|cjs|mjs|html|json)$/u.test(entry)) continue;
      let content;
      try {
        content = asar.extractFile(archive, entry.slice(1)).toString("utf8");
      } catch {
        continue;
      }
      for (const m of content.matchAll(literal)) {
        const value = m[2] ?? m[3] ?? "";
        if (namesT3(value) && !hits.has(value))
          hits.set(value, `${NodePath.basename(archive)}${entry}`);
      }
    }
  }
  const sources = NodeChildProcess.execFileSync(
    "git",
    [
      "ls-files",
      "--",
      "apps/*/src/**",
      "packages/*/src/**",
      "apps/web/*.html",
      "apps/web/vite.config.ts",
    ],
    { cwd: repoRoot, encoding: "utf8", maxBuffer: 64 << 20 },
  )
    .split("\n")
    .filter((f) => f && !/\.test\.|testkit|fixture|\/i18n\/translations\//u.test(f))
    .map((f) => {
      const lines = NodeFS.readFileSync(NodePath.join(repoRoot, f), "utf8").split("\n");
      const isComment = (line) => /^\s*(?:\/\/|\/?\*)/u.test(line);
      return [f, lines.filter((l) => !isComment(l)).join("\n"), lines.filter(isComment).join("\n")];
    });
  const windowSide = [];
  const backlog = {};
  for (const [value, where] of hits) {
    if (allowedTexts.some((re) => re.test(value))) continue;
    // The plain run around the name, free of escapes and interpolation, as the source writes it.
    const probe = value
      .split(/\\.|\$\{[^}]*\}?|%s|\$\{|\}/u)
      .find((part) => /\bT3/u.test(part))
      ?.trim()
      .replace(/^[\s\S]*?(?=[\s\S]{0,40}\bT3)/u, "")
      .slice(0, 80);
    // A whole short string must appear as a whole string literal, not inside a longer sentence.
    // It is matched as the source writes it: with its own spacing, between quotes or between tags.
    const needles =
      probe === value.trim() && probe.length < 40
        ? [...['"', "'", "`"].map((q) => `${q}${value}${q}`), `>${value}<`]
        : [probe];
    const found = (pick) =>
      probe
        ? sources.filter((src) => needles.some((n) => pick(src).includes(n))).map(([f]) => f)
        : [];
    const from = found(([, code]) => code);
    const inWindow = from.filter((f) => areaOf(f) === null);
    // Comments are not text the app shows: a text found only in comment lines is a code comment.
    if (from.length === 0 && found(([, , comments]) => comments).length > 0)
      backlog["code comments"] = (backlog["code comments"] ?? 0) + 1;
    else if (from.length === 0) windowSide.push(`untraced (${where}): ${value.slice(0, 120)}`);
    else if (inWindow.length > 0) windowSide.push(`${inWindow[0]}: ${value.slice(0, 120)}`);
    else backlog[areaOf(from[0])] = (backlog[areaOf(from[0])] ?? 0) + 1;
  }
  walk.bundles = { scanned: hits.size, windowSide, backlog };
  for (const line of windowSide.slice(0, 60)) console.log(`  ${line}`);
  console.log(
    `  Backlog (outside the window's surfaces): ${Object.entries(backlog)
      .map(([area, n]) => `${area} ${n}`)
      .join(", ")}`,
  );
  check(
    "G8.C3",
    windowSide.length === 0,
    `the shipped bundles name T3 only outside the window's surfaces (${hits.size} texts scanned, ${windowSide.length} on the window's side)`,
  );
  const images = [
    [serverAsar, "apps/server/dist/client/favicon.ico", "apps/web/public/favicon.ico"],
    [serverAsar, "apps/server/dist/client/favicon-16x16.png", "apps/web/public/favicon-16x16.png"],
    [serverAsar, "apps/server/dist/client/favicon-32x32.png", "apps/web/public/favicon-32x32.png"],
    [
      serverAsar,
      "apps/server/dist/client/apple-touch-icon.png",
      "apps/web/public/apple-touch-icon.png",
    ],
    [serverAsar, "apps/server/dist/client/icon-192x192.png", "apps/web/public/icon-192x192.png"],
    [serverAsar, "apps/server/dist/client/icon-512x512.png", "apps/web/public/icon-512x512.png"],
    [appAsar, "apps/desktop/prod-resources/icon.ico", "assets/prod/t3-black-windows.ico"],
  ];
  const differing = images.filter(
    ([archive, shipped, source]) =>
      sha256(extract(archive, shipped)) !==
      sha256(NodeFS.readFileSync(NodePath.join(repoRoot, source))),
  );
  check(
    "G8.C3",
    differing.length === 0,
    `the shipped marks are the repository's Π images${differing.length ? ` (not: ${differing.map((d) => d[1]).join(", ")})` : ""}`,
  );
};

// G8.C3 (b): the Windows entries, read without launching the app.
const windowsEntries = () => {
  const uninstall = NodeChildProcess.spawnSync(
    "reg",
    [
      "query",
      "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall",
      "/s",
      "/f",
      "Bridgecode",
      "/d",
    ],
    { encoding: "utf8", windowsHide: true },
  ).stdout;
  const startMenu = NodePath.join(
    process.env.APPDATA ?? "",
    "Microsoft",
    "Windows",
    "Start Menu",
    "Programs",
  );
  const shortcuts = NodeFS.existsSync(startMenu)
    ? NodeFS.readdirSync(startMenu).filter((n) => /\.lnk$/u.test(n))
    : [];
  walk.windows = { uninstall, shortcuts, installFolder: appDir };
  check(
    "G8.C3",
    /DisplayName\s+REG_SZ\s+Bridgecode/u.test(uninstall) &&
      !/\bT3\b|T3 ?Code/u.test(
        uninstall
          .split("\n")
          .filter((l) => /DisplayName|Publisher/u.test(l))
          .join("\n"),
      ) &&
      shortcuts.includes("Bridgecode.lnk") &&
      !shortcuts.some((n) => /T3/u.test(n)),
    `Windows entries: ${shortcuts.filter((n) => /bridge|t3/iu.test(n)).join(", ")}; uninstall ${(/DisplayName\s+REG_SZ\s+(.+)/u.exec(uninstall)?.[1] ?? "missing").trim()}`,
  );
};

// The app: each launch gets its own temporary T3CODE_HOME, so the user's own home is never touched.
const base = NodeFS.realpathSync.native(
  NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bc-ui-walk-")),
);
const git = (cwd, ...args) =>
  NodeChildProcess.execFileSync(
    "git",
    [
      "-c",
      "user.name=Walk",
      "-c",
      "user.email=walk@localhost",
      "-c",
      "core.autocrlf=false",
      ...args,
    ],
    { cwd, encoding: "utf8", windowsHide: true },
  );
const repo = (dir) => {
  NodeFS.mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  git(dir, "commit", "-q", "--allow-empty", "-m", "base");
};
const folder = (name) => {
  const dir = NodePath.join(base, name);
  NodeFS.mkdirSync(dir, { recursive: true });
  return dir;
};

/** Every path with its bytes; inside .git/ only the paths Bridgecode writes. */
const hashFolder = (dir) => {
  const hash = NodeCrypto.createHash("sha256");
  const visit = (abs, rel) => {
    for (const entry of NodeFS.readdirSync(abs, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      const relPath = rel ? `${rel}/${entry.name}` : entry.name;
      if (
        relPath.startsWith(".git/") &&
        !(
          relPath === ".git/info" ||
          relPath === ".git/info/exclude" ||
          relPath === ".git/config" ||
          relPath === ".git/hooks" ||
          relPath.startsWith(".git/hooks/")
        )
      )
        continue;
      const full = NodePath.join(abs, entry.name);
      hash.update(`${relPath}\0`);
      if (entry.isDirectory()) visit(full, relPath);
      else hash.update(NodeFS.readFileSync(full));
    }
  };
  visit(dir, "");
  return hash.digest("hex");
};

const freePort = () =>
  new Promise((resolve) => {
    const server = NodeNet.createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
let app = null;
const launch = async () => {
  const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bc-ui-home-"));
  const port = await freePort();
  const child = NodeChildProcess.spawn(exe, [`--remote-debugging-port=${port}`], {
    // Its own window profile too: sharing the user's changes their preferences, and while their app
    // is open this one hands over to it and closes.
    env: { ...process.env, T3CODE_HOME: home, APPDATA: NodePath.join(home, "appdata") },
    stdio: "ignore",
  });
  let browser = null;
  for (let i = 0; i < 90 && !browser; i++) {
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null);
    if (!browser) await new Promise((r) => setTimeout(r, 1000));
  }
  if (!browser) throw new Error("the installed app exposed no debugging port");
  let page = null;
  for (let i = 0; i < 120 && !page; i++) {
    page =
      browser
        .contexts()
        .flatMap((c) => c.pages())
        .find((p) => p.url().startsWith("bridgecode://app")) ?? null;
    if (!page) await new Promise((r) => setTimeout(r, 500));
  }
  if (!page) throw new Error("the installed app opened no window");
  await page.waitForLoadState("domcontentloaded");
  app = { child, browser, page };
  await instrument();
  return app;
};
const close = async () => {
  if (!app) return;
  await app.browser.close().catch(() => {});
  app.child.kill();
  await new Promise((r) => setTimeout(r, 3000));
  app = null;
};

/** The page's own clock: every input, every painted frame after a DOM change, the popup's first frame. */
const instrument = () =>
  app.page.evaluate(() => {
    if (window.__bc) return;
    const bc = { inputs: [], frames: [], popupAt: null };
    window.__bc = bc;
    const input = () => bc.inputs.push(performance.now());
    document.addEventListener("pointerdown", input, true);
    document.addEventListener("keydown", input, true);
    let pending = false;
    new MutationObserver(() => {
      if (bc.popupAt === null && /installs in/u.test(document.body.innerText)) {
        requestAnimationFrame(() => (bc.popupAt ??= performance.now()));
      }
      if (pending) return;
      pending = true;
      requestAnimationFrame(() => {
        bc.frames.push(performance.now());
        pending = false;
      });
    }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
  });
const now = () => app.page.evaluate(() => performance.now());

/** A user action and its response: from the input to the first frame painted after a DOM change. */
/** `flow` marks the Bridgecode popup's actions (G9.C4); others are recorded only. */
const act = async (label, run, flow = true) => {
  const before = await app.page.evaluate(() => window.__bc.inputs.length);
  await run();
  await app.page.waitForTimeout(400);
  const ms = await app.page.evaluate((n) => {
    const at = window.__bc.inputs[n];
    if (at === undefined) return null;
    const frame = window.__bc.frames.find((f) => f >= at);
    return frame === undefined ? null : frame - at;
  }, before);
  walk.timings.push({ label, flow, ms: ms === null ? null : Math.round(ms) });
  console.log(`  ${label}: ${ms === null ? "no response" : `${Math.round(ms)} ms`}`);
  return ms;
};

let shotCount = 0;
const T3 = /\bT3\b|T3 ?Code|t3code/u;
const t3Seen = [];
const shot = async (name) => {
  const file = NodePath.join(out, `${String(++shotCount).padStart(2, "0")}-${name}.png`);
  await app.page.screenshot({ path: file });
  const content = await app.page.locator("body").innerText();
  walk.shots.push(file);
  walk.texts[name] = content;
  if (T3.test(content)) t3Seen.push(name);
  console.log(`  frame ${NodePath.basename(file)}`);
  return content;
};
const text = () => app.page.locator("body").innerText();
const waitText = async (re, ms = 60_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (re.test(await text())) return true;
    await app.page.waitForTimeout(100);
  }
  return false;
};
const dialog = () => app.page.locator("[role=dialog]");
const welcome = async () => {
  const ready = await waitText(
    /Claude\s*Ready[\s\S]*Codex\s*Ready|Codex\s*Ready[\s\S]*Claude\s*Ready/u,
    120_000,
  );
  if (!ready) walk.notes.push("Claude and Codex were not both Ready on the welcome screen");
  return ready;
};
const start = async () => {
  await act(
    "welcome: Start",
    () => app.page.getByRole("button", { name: /^Start$/u }).click(),
    false,
  );
  await app.page.waitForTimeout(2000);
};
const scheme = async (mode) => {
  await app.page.emulateMedia({ colorScheme: mode });
  await app.page.waitForTimeout(500);
};

const addFolder = async (label, dir) => {
  await app.page.evaluate(() => (window.__bc.popupAt = null));
  // With no project the home shows an "Add project" button; afterwards it sits in the sidebar's projects menu.
  const hero = app.page.getByRole("button", { name: /^Add project$/u }).first();
  if (await hero.isVisible().catch(() => false)) {
    await act(`${label}: open Add project`, () => hero.click(), false);
  } else {
    await act(
      `${label}: open the projects menu`,
      () => app.page.locator('[aria-label="Projects"]').first().click(),
      false,
    );
    await act(
      `${label}: open Add project`,
      () =>
        app.page
          .getByRole("option", { name: /Add project/u })
          .first()
          .click(),
      false,
    );
  }
  await act(`${label}: Local folder`, () => app.page.getByText("Local folder").click(), false);
  await app.page.waitForTimeout(400);
  await app.page
    .locator("input")
    .first()
    .fill(`${dir.replaceAll("\\", "/")}/`);
  await app.page.waitForTimeout(800);
  // The folder picker is outside the Bridgecode popup (G9.C4, question 10): its wait is recorded only.
  await act(`${label}: add the folder`, () => app.page.keyboard.press("Enter"), false);
};
const countdownNumber = async () => {
  const m = /In (\d) s, Bridgecode installs/u.exec(await text());
  return m ? Number(m[1]) : null;
};
/** Frames of the countdown at the given numbers, as they appear. */
const countdownFrames = async (label, numbers) => {
  const seen = [];
  const end = Date.now() + 8000;
  while (Date.now() < end && seen.length < numbers.length) {
    const n = await countdownNumber();
    if (n !== null && numbers.includes(n) && !seen.includes(n)) {
      seen.push(n);
      await shot(`${label}-countdown-${n}`);
    }
    await app.page.waitForTimeout(40);
  }
  return seen;
};
const cancelAt = async (label, offsetMs) => {
  if (!(await waitText(/installs in/u, 15_000))) return null;
  let popupAt = null;
  for (let i = 0; i < 50 && popupAt === null; i++) {
    popupAt = await app.page.evaluate(() => window.__bc.popupAt);
    if (popupAt === null) await app.page.waitForTimeout(10);
  }
  if (popupAt === null) return null;
  const wait = popupAt + offsetMs - (await now());
  if (wait > 0) await app.page.waitForTimeout(wait);
  const before = await app.page.evaluate(() => window.__bc.inputs.length);
  await act(`${label}: cancel`, () =>
    app.page.getByRole("button", { name: "Cancel: write nothing" }).click(),
  );
  const at = await app.page.evaluate((n) => window.__bc.inputs[n] ?? null, before);
  return at === null ? null : at - popupAt;
};

// G9.C4: the Bridgecode popup on a fresh launch: cancels, the default flow, one changed choice.
const popup = async () => {
  const empty = folder("empty-default");
  const changed = folder("empty-changed");
  const withRepo = folder("repository-with-instructions");
  repo(withRepo);
  NodeFS.writeFileSync(NodePath.join(withRepo, "CLAUDE.md"), "My own Claude instructions.\n");
  NodeFS.writeFileSync(NodePath.join(withRepo, "AGENTS.md"), "My own agent instructions.\n");
  git(withRepo, "add", "-A");
  git(withRepo, "commit", "-q", "-m", "instructions");
  const repoInSub = folder("repository-in-subfolder");
  repo(NodePath.join(repoInSub, "service"));

  await launch();
  await welcome();
  await shot("welcome");
  await start();

  // Cancel at 0.1 s in a repository with its own instruction files.
  const h1 = hashFolder(withRepo);
  await addFolder("repository", withRepo);
  const early = await cancelAt("repository at 0.1 s", 100);
  await app.page.waitForTimeout(600);
  await shot("repository-after-cancel");
  walk.hashes.repository = { before: h1, after: hashFolder(withRepo), cancelAfterMs: early };
  check(
    "G9.C1",
    early !== null && early < 1000 && h1 === walk.hashes.repository.after,
    `cancel ${early === null ? "missed" : `${Math.round(early)} ms`} after the popup leaves the repository byte-identical`,
  );

  // Countdown frames, then cancel at 4.9 s, in a folder whose repository is in a subfolder.
  const h2 = hashFolder(repoInSub);
  await addFolder("subfolder repository", repoInSub);
  await waitText(/installs in/u, 15_000);
  const popupText = await shot("subfolder-popup");
  const frames = await countdownFrames("subfolder", [5, 3, 1]);
  const late = await cancelAt("subfolder repository at 4.9 s", 4900);
  await app.page.waitForTimeout(600);
  await shot("subfolder-after-cancel");
  walk.hashes.subfolder = { before: h2, after: hashFolder(repoInSub), cancelAfterMs: late, frames };
  check(
    "G9.C1",
    late !== null && late >= 4500 && late < 5000 && h2 === walk.hashes.subfolder.after,
    `cancel ${late === null ? "missed" : `${Math.round(late)} ms`} after the popup leaves the folder byte-identical`,
  );
  check(
    "G9.C1",
    /No Git repository here/u.test(popupText),
    "a folder without its own repository is told so",
  );

  // The default flow on an empty folder.
  await addFolder("empty", empty);
  const shown = await countdownFrames("empty", [5, 3, 1]);
  const zero = await waitText(/Installing/u, 8000);
  if (zero) await shot("empty-installing");
  check(
    "G9.C1",
    shown.length === 3 && zero,
    `countdown frames ${shown.join(", ")} and the install at 0`,
  );
  const choice = await waitText(/Choose who leads/u, 120_000);
  check("G9.C2", choice, "the install reported its outcome and moved on to the setup choice");
  await app.page.waitForTimeout(800);
  await shot("empty-choice");
  // One question per step, so each step's options are read as the walk reaches it.
  const readStep = (group) =>
    dialog()
      .locator("[role=radio]")
      .evaluateAll(
        (els, group) =>
          els.map((e) => ({
            group,
            label: document.getElementById(e.getAttribute("aria-labelledby"))?.innerText.trim(),
            checked: e.getAttribute("aria-checked") === "true",
            disabled: e.hasAttribute("data-disabled"),
          })),
        group,
      );
  const next = (label) =>
    act(label, () =>
      dialog()
        .getByRole("button", { name: /^Continue$/u })
        .click(),
    );
  const state = await readStep("edition");
  await next("empty: Continue to Cheap");
  await shot("empty-cheap");
  state.push(...(await readStep("cheap")));
  await next("empty: Continue to the council");
  walk.choice = state;
  const picked = (group) => state.find((r) => r.group === group && r.checked)?.label;
  const codexOnly = state.find((r) => /Codex only/u.test(r.label));
  check(
    "G9.C3",
    // This machine's accounts run every row, so every edition is offered and none is disabled.
    picked("edition") === "Fusion" && picked("cheap") === "Off" && codexOnly?.disabled === false,
    `preselected ${picked("edition")} with Cheap ${picked("cheap")}; Codex only ${codexOnly ? (codexOnly.disabled ? "disabled" : "offered") : "missing"}`,
  );
  await shot("empty-council");
  const canContinue = await dialog()
    .getByRole("button", { name: /^Continue$/u })
    .isEnabled()
    .catch(() => false);
  check("G9.C3", canContinue, "Continue is enabled for the signed-in accounts");
  if (!canContinue) {
    check("G9.C4", false, "the flow cannot reach its confirmation: Continue is disabled");
    return;
  }
  await act("empty: Continue", () =>
    dialog()
      .getByRole("button", { name: /^Continue$/u })
      .click(),
  );
  const done = await waitText(/Bridgecoded\./u, 60_000);
  const doneText = await shot("empty-confirmation");
  await act("empty: Accept", () =>
    dialog()
      .getByRole("button", { name: /^Accept$/u })
      .click(),
  );
  await app.page.waitForTimeout(500);
  await shot("empty-conversation");
  const composerFocused = await app.page.evaluate(
    () => (document.activeElement?.closest?.('[data-composer-rich-text="true"]') ?? null) !== null,
  );
  const dialogGone = (await dialog().count()) === 0;
  const installation = JSON.parse(
    NodeFS.readFileSync(NodePath.join(empty, ".bridgecode", "installation.json"), "utf8"),
  );
  const extensions = (installation.extensions ?? []).map((e) => e.id ?? e).sort();
  check(
    "G9.C3",
    ["exp", "fusion"].includes(installation.edition) && extensions.length === 0,
    `the engine holds edition ${installation.edition} with ${extensions.join(", ") || "no extension"}`,
  );
  check(
    "G9.C4",
    done && /CLAUDE\.md/u.test(doneText) && /bridgecoded/iu.test(doneText),
    "the confirmation names CLAUDE.md and says the project is bridgecoded",
  );
  check(
    "G9.C4",
    dialogGone && composerFocused,
    "Accept closes onto the conversation, its composer focused",
  );

  // One changed choice.
  await addFolder("changed", changed);
  await waitText(/Choose who leads/u, 120_000);
  await app.page.waitForTimeout(800);
  await next("changed: Continue to Cheap");
  await act("changed: Cheap on", () =>
    dialog().getByRole("radio", { name: "cheap", exact: true }).click(),
  );
  await shot("changed-choice");
  await next("changed: Continue to the council");
  await act("changed: Continue", () =>
    dialog()
      .getByRole("button", { name: /^Continue$/u })
      .click(),
  );
  await waitText(/Bridgecoded\./u, 60_000);
  await shot("changed-confirmation");
  await act("changed: Accept", () =>
    dialog()
      .getByRole("button", { name: /^Accept$/u })
      .click(),
  );
  const changedInstall = JSON.parse(
    NodeFS.readFileSync(NodePath.join(changed, ".bridgecode", "installation.json"), "utf8"),
  );
  const changedExtensions = (changedInstall.extensions ?? []).map((e) => e.id ?? e);
  check(
    "G9.C3",
    ["exp", "fusion"].includes(changedInstall.edition) &&
      changedExtensions.join(",") === "cheapgpt-cheap",
    `a changed choice leaves edition ${changedInstall.edition} with ${changedExtensions.join(", ") || "no extension"}`,
  );
  const slow = walk.timings.filter((t) => t.flow && (t.ms === null || t.ms > 100));
  check(
    "G9.C4",
    slow.length === 0,
    `every action answered within 100 ms${slow.length ? ` (not: ${slow.map((t) => `${t.label} ${t.ms ?? "none"}`).join("; ")})` : ""}`,
  );
};

// G8.C3 (c, d): a fresh launch's surfaces in light and dark, and the mark at 16 px.
const surfaces = async () => {
  await launch();
  await welcome();
  for (const mode of ["light", "dark"]) {
    await scheme(mode);
    await shot(`onboarding-${mode}`);
  }
  await scheme("light");
  await start();
  // The window's own mark as it renders in each theme, taken on the home screen where the sidebar shows it.
  const dataUrl = (bytes, type) => `data:${type};base64,${bytes.toString("base64")}`;
  const inApp = {};
  for (const mode of ["light", "dark"]) {
    await scheme(mode);
    await shot(`home-${mode}`);
    const mark = app.page.locator("span:has(> span:text-is('Bridgecode')) > svg:visible").first();
    inApp[mode] = dataUrl(await mark.screenshot(), "image/png");
  }
  for (const [route, name] of [
    ["/settings/general", "settings"],
    ["/settings/about", "about"],
  ]) {
    // The desktop app routes by the address's hash; a frame counts only once the window is on its route.
    await app.page.evaluate((to) => (window.location.hash = to), route);
    await app.page.waitForTimeout(2500);
    const at = new URL(app.page.url()).hash.slice(1);
    if (at !== route) throw new Error(`the window is on "${at}", not on ${route}`);
    for (const mode of ["light", "dark"]) {
      await scheme(mode);
      await shot(`${name}-${mode}`);
    }
  }
  // The mark as Windows and the window show it: the app icon (window, taskbar, installer, Start menu)
  // and the window's own mark in each theme, each at 16 px beside an 8× view of its pixels.
  const icon = dataUrl(extract(appAsar, "apps/desktop/prod-resources/icon.ico"), "image/x-icon");
  await scheme("light");
  const columns = [
    [
      "#ffffff",
      [
        ["app icon", icon],
        ["in-app mark, light", inApp.light],
      ],
    ],
    [
      "#141414",
      [
        ["app icon", icon],
        ["in-app mark, dark", inApp.dark],
      ],
    ],
  ];
  await app.page.evaluate(async (list) => {
    const sheet = document.createElement("div");
    sheet.id = "bc-marks";
    sheet.style.cssText =
      "position:fixed;inset:0 auto auto 0;z-index:2147483647;display:flex;gap:0;font:12px sans-serif";
    for (const [background, rows] of list) {
      const column = document.createElement("div");
      column.style.cssText = `background:${background};color:${background === "#ffffff" ? "#141414" : "#ffffff"};padding:16px;display:grid;gap:12px`;
      for (const [label, src] of rows) {
        const image = new Image();
        image.src = src;
        await image.decode();
        const row = document.createElement("div");
        row.style.cssText = "display:flex;align-items:center;gap:16px";
        const small = image.cloneNode();
        small.style.cssText = "width:16px;height:16px";
        const canvas = document.createElement("canvas");
        canvas.width = 16;
        canvas.height = 16;
        canvas.getContext("2d").drawImage(image, 0, 0, 16, 16);
        canvas.style.cssText = "width:128px;height:128px;image-rendering:pixelated";
        const caption = document.createElement("span");
        caption.textContent = label;
        row.append(small, canvas, caption);
        column.append(row);
      }
      sheet.append(column);
    }
    document.body.append(sheet);
  }, columns);
  const file = NodePath.join(
    out,
    `${String(++shotCount).padStart(2, "0")}-mark-16px-light-dark.png`,
  );
  await app.page.locator("#bc-marks").screenshot({ path: file });
  walk.shots.push(file);
  console.log(`  frame ${NodePath.basename(file)}`);
  await app.page.evaluate(() => document.getElementById("bc-marks")?.remove());
  check(
    "G8.C3",
    t3Seen.length === 0,
    `no frame of onboarding, home, the popup, a conversation, Settings or About names T3${t3Seen.length ? ` (seen: ${t3Seen.join(", ")})` : ""}`,
  );
};

/** One segment: its own launch, its own verdicts; a fault fails only the IDs it decides. */
const segment = async (name, ids, run) => {
  console.log(`— ${name}`);
  try {
    await run();
  } catch (error) {
    console.log(`  BLOCKED ${String(error?.stack ?? error).slice(0, 600)}`);
    walk.notes.push(`${name}: ${String(error)}`);
    if (app) await shot(`${name.replaceAll(/\W+/gu, "-")}-blocked`).catch(() => {});
    for (const id of ids) check(id, false, `${name} did not finish`);
  } finally {
    await close().catch(() => {});
    save();
  }
};

await segment("shipped bundles", ["G8.C3"], bundles);
await segment("Windows entries", ["G8.C3"], windowsEntries);
await segment("setup popup", ["G9.C4"], popup);
await segment("surfaces and mark", ["G8.C3"], surfaces);

let failed = false;
for (const [id, list] of verdicts) {
  const ok = list.every((v) => v.ok);
  failed ||= !ok;
  console.log(`${ok ? "✓" : "×"} ${id} ${list.map((v) => v.detail).join("; ")}`);
}
console.log(`Frames and walk.json: ${out}`);
process.exit(failed ? 1 : 0);
