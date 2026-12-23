// oxlint-disable effecttsgo/node-builtin-import -- the shipped package is built from a pinned package read as files on disk.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as Schema from "effect/Schema";

/**
 * The method the app ships: the pinned Bridgecode package with the app's named substitutions
 * (G2.C1), installed into projects through the package's own CLI.
 */
export const PINNED_VERSION = "4.6.7";
/** Bumped whenever a substitution changes; an older app build's projects update through its snapshot. */
const OVERLAY_BUILD = 12;
export const APP_PACKAGE_VERSION = `${PINNED_VERSION}-app.${OVERLAY_BUILD}`;
const APP_SPAWN = "app";
export const APP_VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[a-z]+)?-app\.\d+$/u;
const ENGINE_SECTION = "Settings > Engine";

export class AppPackageError extends Schema.TaggedError<AppPackageError>()("AppPackageError", {
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}

const fail = (detail: string): never => {
  throw new AppPackageError({ detail });
};

/** Source text with no substitutions: `\${` and `` \` `` stand for themselves. */
const js = (strings: TemplateStringsArray, ..._none: ReadonlyArray<never>): string =>
  strings.raw.join("").replaceAll("\\${", "${").replaceAll("\\`", "`");

const replaceOnce = (source: string, name: string, find: string, replace: string): string => {
  const at = source.indexOf(find);
  if (at < 0 || source.indexOf(find, at + 1) >= 0)
    return fail(`${name}: the anchor is ${at < 0 ? "missing" : "not unique"} in the pinned text`);
  return source.slice(0, at) + replace + source.slice(at + find.length);
};

const replaceAllOf = (source: string, name: string, find: string, replace: string): string => {
  if (!source.includes(find)) return fail(`${name}: the anchor is missing in the pinned text`);
  return source.replaceAll(find, replace);
};

/** Replaces the one line that starts with `prefix`. */
const replaceLine = (source: string, name: string, prefix: string, line: string): string => {
  const lines = source.split("\n");
  const hits = lines.flatMap((l, i) => (l.startsWith(prefix) ? [i] : []));
  if (hits.length !== 1)
    return fail(`${name}: ${hits.length ? "several lines" : "no line"} start with the anchor`);
  lines[hits[0]!] = line;
  return lines.join("\n");
};

// ── The engine ──────────────────────────────────────────────────────────────────

const APP_HELPERS = js`  function appRecord(s, id) { const t = readText(path.join(files(s.slug).tmp, 'runs', id, 'identity.json')); if (t === null) return null; try { return JSON.parse(t); } catch { return { observed: {} }; } }
  function appIdentity(rec, file) { // the app's copy of the provider's own record: a field the provider did not report stays unattested
    const o = rec.observed || {}, has = (k) => typeof o[k] === 'string' && o[k] !== '' && o[k] !== 'unattested';
    return { app: true, model: has('model') ? o.model : undefined, effort: has('effort') ? o.effort : undefined, session: typeof rec.session === 'string' ? rec.session : undefined, requested: rec.requested || {}, unattested: ['model', 'effort'].filter((k) => !has(k)), record: file, how: 'provider record via the app (' + (o.source || 'no source') + ')' };
  }
  function identityProblem(s, id) { // an unattested or substituted model holds the judgment, never passes it
    const c = s.calls[id], got = identity(s, id); c.identity = got;
    if (got.app) {
      const want = c.requested.model === 'root' ? { model: got.requested.model, effort: got.requested.effort } : c.requested;
      if (got.unattested.length) return \`\${id}: the provider record of this \${c.role} call does not attest its \${got.unattested.join(' and ')} (\${got.how}): the judgment is held; call again\`;
      if (normModel(got.model) !== normModel(want.model) || got.effort !== want.effort) return \`\${id}: ran \${got.model} \${got.effort} (\${got.how}), the roles assign \${want.model} \${want.effort}: the judgment is held; call again with the assigned model\`;
      const reused = c.role === 'reviewer' && got.session ? Object.keys(s.calls).find((o) => o !== id && s.calls[o].role !== 'reviewer' && (appRecord(s, o) || {}).session === got.session) : undefined;
      return reused ? \`\${id}: this reviewer ran in call \${reused}'s session \${got.session}, not a fresh one: the judgment is held; call again\` : null;
    }
    return c.requested.model !== 'root' && got.model && normModel(got.model) !== normModel(c.requested.model) ? \`\${id} ran \${got.model} (\${got.how}); roles assign \${c.requested.model}: call again with the assigned model\` : null;
  }
  function printAppCall(s, id) { const c = s.calls[id], run = path.join(files(s.slug).tmp, 'runs', id); console.log(\`call \${id} (\${c.role}\${c.seat ? ", seat " + c.seat : ""}) at \${c.best.slice(0, 7)} over \${c.ids.join(', ')}\nspawn: app: model \${c.requested.model}, effort \${c.requested.effort}, fresh context\n\` + JSON.stringify({ call: id, role: c.role, packet: path.join(run, 'packet.md'), worktree: c.worktree, return: path.join(run, 'out.md'), model: c.requested.model, effort: c.requested.effort, commit: c.best, redispatched: null })); }
  const RECEIPT_KEY = path.join(HERE, '..', 'receipt-key.pem'); // the app's public key, outside engine/; the engine holds no signing key
  function signedPrompt(s, q, l, quote, norm) {
    const key = readText(RECEIPT_KEY), t = /^[0-9a-f]{16}$/.test(l.digest || '') ? readText(path.join(files(s.slug).tmp, 'receipts', l.digest + '.json')) : null; if (!key || t === null) return false;
    let r; try { r = JSON.parse(t); } catch { return false; }
    if (!r || r.task !== s.slug || r.text !== l.text) return false;
    if (q) { const question = \`question:\${q.n}@\${q.t}\`;
    if (typeof r.binding === 'string') { // Pre-upgrade receipts signed one question and used the text digest.
      if (r.binding !== question || l.digest !== sha256(r.text).slice(0, 16)) return false;
    } else if (r.binding?.digest !== l.digest || !Array.isArray(r.binding.questions) || !r.binding.questions.includes(question)) return false; } else if (r.binding?.digest !== l.digest || r.binding.preview !== s.issue.previewT || r.binding.sha256 !== s.issue.sha256) return false;
    try { if (!crypto.verify(null, Buffer.from(JSON.stringify([r.task, r.binding, r.candidate ?? null, r.text])), key, Buffer.from(String(r.sig), 'base64'))) return false; } catch { return false; }
    if (!q) return true;
    const text = norm(r.text), words = norm(quote);
    const used = s.questions.filter((x) => x.digest === l.digest).map((x) => {
      const prior = norm(x.quote), start = x.quoteStart ?? text.indexOf(prior); // Older answers have no offset.
      return [start, start + prior.length];
    });
    for (let i = text.indexOf(words); i >= 0; i = text.indexOf(words, i + 1)) {
      if (used.some(([start, end]) => i < end && start < i + words.length)) continue;
      q.quoteStart = i;
      return true;
    }
    return false;
  }
  const REPLY_FORMAT = {
    builder: 'Reply in plain text: for each criterion in scope, what you changed and the exact command you ran with its result; anything you could not do and why.',
    'loop-breaker': 'Reply in plain text: your full step back under "STEP BACK"; your one-block under "ONE-BLOCK"; then what you changed and the command you ran with its result.',
    explorer: 'Reply in plain text: the option you built and, for each criterion in scope, the command you ran with its result.',
    planner: 'Reply in plain text: your full step back under "STEP BACK"; then the rubric draft or re-plan as the exact Markdown to write into agentic/rubric.md, under "DRAFT"; then the open questions for the user, each as one yes/no question.',
  };
  for (const r of ['builder-dynamic', 'builder-mechanical']) REPLY_FORMAT[r] = REPLY_FORMAT.builder;
  function vetoLines(file) { const t = readText(path.join(ROOT, file)) || '', at = t.indexOf('\n## Vetoes'); if (at < 0) return []; const rest = t.slice(at + 10), end = rest.search(/\n## /); return (end < 0 ? rest : rest.slice(0, end)).split('\n').filter((l) => /^\s*- /.test(l)).map((l) => l.trim()); }
  function packetVetoes(s) { const v = [...(s.vetoes || []).map((x) => \`- (this task) \${x}\`), ...vetoLines('agentic/rubric.md'), ...vetoLines('agentic/architecture.md')]; return v.length ? v : ['(none recorded)']; }
  function identity(s, id) {`;

const ENGINE_PATCH_CRITERIA: Readonly<Record<string, string>> = {
  "identity: app record first": "G3.C8",
  "identity: identity.json": "G3.C8",
  "identity: session log name": "G3.C6",
  "identity: held": "G3.C8",
  "answer: signed only": "G4.C1",
  "issue: signed reply": "G12.C3",
  "answer: once": "G4.C1",
  "git paths relative to the folder": "G3.C3",
  "packet: one-block, vetoes, reply format": "G1.C8",
  "call: request key": "G3.C1",
  "call: app launch": "G3.C6",
};

export function enginePatches(
  source: string,
): Array<{ label: string; criterion: string; from: string; to: string; all: boolean }> {
  const patches: Array<{
    label: string;
    criterion: string;
    from: string;
    to: string;
    all: boolean;
  }> = [];
  const patch = (label: string, from: string, to: string): void => {
    const criterion = ENGINE_PATCH_CRITERIA[label];
    if (!criterion) return fail(`no criterion for engine patch ${label}`);
    patches.push({ label, criterion, from, to, all: false });
  };
  if (!source.includes(`export const VERSION = '${PINNED_VERSION}';`))
    fail(`the engine is not Bridgecode ${PINNED_VERSION}`);
  const s = source;
  patch(
    "identity: app record first",
    "  function identity(s, id) { // model and effort from the harness's own record, never from the delegate's reply",
    `${APP_HELPERS} // model and effort from the provider's own record, never from the delegate's reply`,
  );
  patch(
    "identity: identity.json",
    js`run = path.join(files(s.slug).tmp, 'runs', id), packet = path.join(run, 'packet.md');
`,
    js`run = path.join(files(s.slug).tmp, 'runs', id), packet = path.join(run, 'packet.md');
    const app = appRecord(s, id); if (app) return appIdentity(app, path.join(run, 'identity.json'));
`,
  );
  patch("identity: session log name", "how: 'codex exec session log'", "how: 'codex session log'");
  patch(
    "identity: held",
    "    const who = identity(s, id); c.identity = who; c.judged = now(); let disputed = [];\n    if (c.requested.model !== 'root' && who.model && normModel(who.model) !== normModel(c.requested.model)) die(`${id} ran ${who.model} (${who.how}); roles assign ${c.requested.model}: call again with the assigned model`);",
    "    const held = identityProblem(s, id); if (held) die(held);\n    const who = c.identity; c.judged = now(); let disputed = [];",
  );
  // Only a prompt the app signed from the user's own message, bound to this question, is the user's answer.
  patch(
    "answer: signed only",
    ".filter((l) => l.ev === 'prompt' && l.t > q.t && !HARNESS_PROMPT.test(l.text || '')).find((p) => norm(p.text || '').includes(norm(quote)));\n      if (!hit) die(`no prompt of the user after question ${n} holds those words; quote them verbatim`);",
    ".find((l) => l.ev === 'prompt' && l.t > q.t && !HARNESS_PROMPT.test(l.text || '') && norm(quote) && norm(l.text || '').includes(norm(quote)) && signedPrompt(s, q, l, quote, norm));\n      if (q.answer) die(`question ${n} is answered; ask it again as a new question`);\n      if (!hit) die(`no reply the app signed from the user's own message after question ${n} holds those words; quote them verbatim`);",
  );
  patch(
    "issue: signed reply",
    "    if (ws(last.text) !== ws(quote))",
    "    if (!signedPrompt(s, null, last)) die('the latest reply is not signed for this preview');\n    if (ws(last.text) !== ws(quote))",
  );
  patch(
    "answer: once",
    "q.answer = v; q.quote = quote; q.at = hit.t;",
    "q.answer = v; q.quote = quote; q.at = hit.t; q.digest = hit.digest;",
  );
  patch(
    "git paths relative to the folder",
    "return git(['status', '--porcelain', '-uall']).out.split('\\n').filter(Boolean).map((l) => l.slice(3).replace(/^\"|\"$/g, '').split(' -> ').pop()); };",
    "const pre = git(['rev-parse', '--show-prefix']).out.trim(); return git(['status', '--porcelain', '-uall', '--', '.']).out.split('\\n').filter(Boolean).map((l) => l.slice(3).replace(/^\"|\"$/g, '').split(' -> ').pop()).map((p) => (pre && p.startsWith(pre) ? p.slice(pre.length) : p)); };",
  );
  patch(
    "packet: one-block, vetoes, reply format",
    "      if (role === 'reviewer') parts.push('', '## Part 2: the verdict JSON (the reply contract)', verdictContract(ids));",
    "      parts.push('', '## The one-block of this action', (s.block && s.block.text) || '(none recorded)', '', '## Vetoes (binding: never do these)', ...packetVetoes(s), '', ...(role === 'reviewer' ? ['## Part 2: the verdict JSON (the reply contract)', verdictContract(ids)] : ['## Reply format', REPLY_FORMAT[role] || REPLY_FORMAT.builder]));",
  );
  patch(
    "call: request key",
    "      const s = load(), role = a.shift(), wt = flag('--worktree'), narrow = opt('--narrow'); let key = opt('--key'), ids = list(opt('--ids'));",
    "      const s = load(), role = a.shift(), wt = flag('--worktree'), narrow = opt('--narrow'); let key = opt('--key'), ids = list(opt('--ids'));\n      const request = opt('--app-request'); if (request) { const hit = Object.keys(s.calls).find(x => s.calls[x].request === request); if (hit) return printAppCall(s, hit); }",
  );
  patch(
    "call: app launch",
    s.slice(s.indexOf("      save(s, { ev: 'call', id, role"), s.indexOf("    check() {")),
    "      s.calls[id].request = request;\n      save(s, { ev: 'call', id, role, ids, worktree: !!worktree });\n      if (note) console.log(note);\n      if (kitN) console.log(`One agent for this call (kit call ${kitN}); another reviewer is its own call, with --key so it does not replace this one.`);\n      return printAppCall(s, id);\n    },\n",
  );
  return patches;
}

function patchEngineSource(
  source: string,
  onPatch?: (patch: { label: string; criterion: string }) => void,
): string {
  let s = source;
  for (const { label, criterion, from, to, all } of enginePatches(source)) {
    s = (all ? replaceAllOf : replaceOnce)(s, label, from, to);
    onPatch?.({ label, criterion });
  }
  if (s.includes("codex exec")) fail("the patched engine still names a shell codex exec");
  return s;
}

// ── Editions, cards, roles, readme ────────────────────────────────────────────

type Edition = "fusion" | "claude" | "codex";
const EDITIONS: ReadonlyArray<Edition> = ["fusion", "claude", "codex"];
const instructionFile = (edition: Edition): string =>
  edition === "codex" ? "AGENTS.md" : "CLAUDE.md";

const APP_EDITION_LINE: Readonly<Record<Edition, string>> = {
  fusion:
    "Edition: **fusion**. Root: a Claude session in the Bridgecode app. This policy is the project's `CLAUDE.md`, which the app delivers at the start of every session and again after compaction, and the app adds the engine's status line every turn. Without an extension it behaves exactly like the claude edition; extensions may assign roles to Codex models, which the app launches natively. Never write Bridgecode text into `AGENTS.md`: the Codex children the app launches would load it as their own policy.",
  claude:
    "Edition: **claude**. Root: a Claude session in the Bridgecode app. This policy is the project's `CLAUDE.md`, which the app delivers at the start of every session and again after compaction, and the app adds the engine's status line every turn.",
  codex:
    "Edition: **codex**. Root: a Codex session in the Bridgecode app. This policy is the project's `AGENTS.md`, which Codex reads at the start of every session and keeps through compaction, and the app adds the engine's status line every turn.",
};

const APP_INVOCATION =
  "Launch every engine call with the `bridgecode_dispatch` tool, giving the role, the criterion IDs in scope, the assignment and a request key (replay the same requestKey only for transport recovery. To retry an unfinished council seat use its original seatKey and a fresh requestKey. Pass narrow for the contested point and new evidence); the tool makes the engine's call itself, so never run `call` for it. The app launches the child natively on the provider, model and effort the call names, in the project checkout; set `worktree: true` only when the work needs independence (parallel writers, or a read-only reviewer while you keep editing), and the engine creates and names a worktree for that call. The app saves the child's final reply as the call's `out.md` when it finishes. Any other delegation, such as a review by a model the user names, goes through the app's `delegate_task` tool on that model and effort. Never start an agent any other way: no shell command, script or native sub-agent tool.";

/** Replaces the text from `start` up to, not including, `end`; both anchors appear once. */
const replaceBetween = (
  source: string,
  name: string,
  start: string,
  end: string,
  replace: string,
): string => {
  const at = source.indexOf(start);
  const to = at < 0 ? -1 : source.indexOf(end, at);
  if (at < 0 || to < 0 || source.indexOf(start, at + 1) >= 0)
    return fail(`${name}: the anchors are missing or not unique in the pinned text`);
  return source.slice(0, at) + replace + source.slice(to);
};

function patchEditionPolicy(policy: string, edition: Edition): string {
  let s = policy;
  s = replaceLine(s, "policy: root", `Edition: **${edition}**`, APP_EDITION_LINE[edition]);
  s = replaceOnce(
    s,
    "policy: answers",
    "reads the user's words from the prompts the hook records.",
    "reads the user's words from the replies the app signed when the user sent them in this conversation.",
  );
  s = replaceBetween(
    s,
    "policy: invocation",
    "Spawn every ",
    " A failed or substituted call",
    APP_INVOCATION,
  );
  s = replaceLine(
    s,
    "policy: standalone extensions",
    "If a standalone cheapGPT or cLoop is installed in this project",
    `If a standalone cheapGPT or cLoop is installed in this project (\`.cheapgpt/\` or \`.cloop/\`), the app shows it in ${ENGINE_SECTION} with its removal plan; tell the user, and let them remove it and choose the extension there.`,
  );
  s = replaceOnce(
    s,
    "policy: signals",
    "printed by `status`, `report` and the hook:",
    "printed by `status`, `report` and the app's status line:",
  );
  if (/codex exec|spawn_agent|`Agent` tool/u.test(s))
    fail(`the ${edition} app policy still names a launch outside the app`);
  if (/\bthe hook\b/u.test(s)) fail(`the ${edition} app policy still names a hook`);
  return s;
}

function patchReadme(readme: string, edition: Edition): string {
  let s = readme;
  s = replaceLine(
    s,
    "readme: extensions",
    "Without extensions every role is your current model.",
    "Without extensions every role is your current model. The cheapGPT extension (cheap, cheap-100) gives the building to cheaper models; the council extension (cLoop: town, high) gives planning, judging, loop-breaking and exploring to a two-model council. They work alone or together, and only change who runs each role. The Bridgecode app launches every one of them natively. Choose them in Settings > Engine.",
  );
  s = replaceLine(
    s,
    "readme: files",
    `${instructionFile(edition)} holds the whole policy;`,
    `${instructionFile(edition)} holds the whole policy; bridgecode/ holds the specialists; .bridgecode/engine/ holds the engine, its cards and the role assignment. The Bridgecode app delivers the policy to the root at every session start and after compaction, adds the task's status line every turn, and signs your messages so the engine can check that a decision really came from you. Settings > Engine shows this project's engine, its roles and its doctor, and installs, repairs or updates it.`,
  );
  if (s.includes("codex exec")) fail(`the ${edition} readme still names a shell codex exec`);
  return s;
}

const RolesFile = Schema.Struct({
  source: Schema.Unknown,
  editions: Schema.Record(Schema.String, Schema.Unknown),
});
const decodeRolesFile = Schema.decodeUnknownSync(Schema.fromJsonString(RolesFile));

/** Every row's launch form becomes the app's; turn lines say so. */
function patchRoles(text: string): string {
  const data = decodeRolesFile(text);
  const editions: Record<string, unknown> = {};
  for (const [edition, raw] of Object.entries(data.editions)) {
    const e = raw as { turnLine?: string; rows?: Array<Record<string, unknown>> };
    editions[edition] = {
      ...e,
      turnLine: (e.turnLine ?? "")
        .replaceAll("via codex exec", "launched natively by the app")
        .replaceAll(" through codex exec", ", launched natively by the app")
        .replaceAll("via spawn_agent", "launched natively by the app")
        .replaceAll("as native Codex sub-agents", "as children the app launches natively"),
      rows: (e.rows ?? []).map((row) => ({ ...row, spawn: APP_SPAWN })),
    };
  }
  const out = `${JSON.stringify({ ...JSON.parse(text), editions }, null, 2)}\n`;
  if (/codex exec|spawn_agent/u.test(JSON.stringify(editions)))
    fail("a role row still names a launch outside the app");
  return out;
}

function patchExtensionsSource(source: string): string {
  let s = replaceOnce(
    source,
    "roles: the app launch form",
    'const SPAWNS = { codex: ["spawn_agent"], claude: ["Agent tool"], fusion: ["Agent tool", "codex exec"] };',
    `const SPAWNS = { codex: ["spawn_agent", "${APP_SPAWN}"], claude: ["Agent tool", "${APP_SPAWN}"], fusion: ["Agent tool", "${APP_SPAWN}"] };`,
  );
  s = replaceOnce(
    s,
    "roles: no shell spawn",
    'const needsCodexExec = Object.values(roles).some(rows => rows.some(r => r.spawn === "codex exec"));',
    "const needsCodexExec = false;",
  );
  // The old permission is recognized only for removal during standalone migration.
  s = replaceOnce(
    s,
    "legacy permission matcher",
    'export const CODEX_EXEC_PERMISSION = "Bash(codex exec:*)";',
    "export const CODEX_EXEC_PERMISSION = /^Bash\\(codex exec:\\*\\)$/;",
  );
  s = replaceOnce(
    s,
    "legacy permission presence",
    "c.permissions.allow.includes(CODEX_EXEC_PERMISSION)",
    "c.permissions.allow.some(p => CODEX_EXEC_PERMISSION.test(p))",
  );
  return replaceOnce(
    s,
    "legacy permission removal",
    "p !== CODEX_EXEC_PERMISSION",
    "!CODEX_EXEC_PERMISSION.test(p)",
  );
}

function patchHooksSource(source: string): string {
  let s = replaceOnce(
    source,
    "hooks: legacy permission presence",
    "allow.includes(CODEX_EXEC_PERMISSION)",
    "allow.some(p=>CODEX_EXEC_PERMISSION.test(p))",
  );
  s = replaceOnce(s, "hooks: no grant ownership", "let added=false;", "const added=false;");
  s = replaceOnce(
    s,
    "hooks: no permission grant",
    `    if(permission.need){
      added=present?Boolean(permission.added):true;
      if(!present){c.permissions??={};c.permissions.allow=[...allow,CODEX_EXEC_PERMISSION];}
    }else if(permission.added&&present){`,
    `    if(permission.added&&present){`,
  );
  s = replaceOnce(
    s,
    "hooks: legacy permission removal",
    "p!==CODEX_EXEC_PERMISSION",
    "!CODEX_EXEC_PERMISSION.test(p)",
  );
  return replaceLine(
    s,
    "hooks: comment",
    "// Merge Bridgecode's hook entries and, under fusion, the shared codex exec permission into one config file.",
    "// Merge Bridgecode hook entries and remove an owned legacy permission.",
  );
}

/**
 * The G2.C1 witness fixture: the suite's `repo()` gets a key pair and signs every prompt record it
 * writes through `turn` as the app does, bound to that occurrence and all open questions.
 */
const fixtureMint = js` const mint=(input,nonce)=>{
  const tasks=path.join(root,"agentic/tasks"),slug=fs.existsSync(tasks)?fs.readdirSync(tasks).find(d=>fs.existsSync(path.join(tasks,d,"state.json"))):undefined;
  if(!slug||!input.trim())return;
  const s=JSON.parse(fs.readFileSync(path.join(tasks,slug,"state.json"),"utf8"));
  const digest=crypto.createHash("sha256").update(nonce).update(input).digest("hex").slice(0,16);
  const binding={digest,questions:s.questions.filter(q=>q.answer==null).map(q=>\`question:\${q.n}@\${q.t}\`)};
  const candidate=null,text=input.slice(0,20000);
  const sig=crypto.sign(null,Buffer.from(JSON.stringify([slug,binding,candidate,text])),keys.privateKey).toString("base64");
  write(\`temporary/\${slug}/receipts/\${digest}.json\`,JSON.stringify({task:slug,binding,candidate,text,sig}));
 };
`;

export function patchStatusFixture(source: string) {
  const setup = " const run = (...args) => {";
  const turn = "  const r = spawnSync(process.execPath,";
  const signed = replaceOnce(
    'import crypto from "node:crypto";\n' + source,
    "fixture: status key",
    setup,
    `
 fs.mkdirSync(path.join(root,".bridgecode"),{recursive:true});
 const keys=crypto.generateKeyPairSync("ed25519");
 write(".bridgecode/receipt-key.pem",keys.publicKey.export({type:"spki",format:"pem"}));
 ${fixtureMint}
 ${setup}`,
  );
  return replaceOnce(
    signed,
    "fixture: status turn",
    turn,
    `  if(args[0]==="turn"){
    fs.mkdirSync(path.join(root,"temporary/demo/receipts"),{recursive:true});
    const nonce=crypto.randomUUID();mint(input,nonce);args.push("--nonce",nonce);
  }
${turn}`,
  );
}
export function patchSuiteFixture(testSource: string): string {
  let s = 'import crypto from "node:crypto";\n' + testSource;
  s = replaceOnce(
    s,
    "fixture: key pair",
    ` fs.cpSync(path.join(PACKAGE_ROOT,"engine"),path.join(root,".bridgecode/engine"),{recursive:true});\n`,
    ` fs.cpSync(path.join(PACKAGE_ROOT,"engine"),path.join(root,".bridgecode/engine"),{recursive:true});\n const keys=crypto.generateKeyPairSync("ed25519");write(".bridgecode/receipt-key.pem",keys.publicKey.export({type:"spki",format:"pem"}));\n`,
  );
  s = replaceOnce(
    s,
    "fixture: receipts",
    ` const E=(...a)=>{const o=typeof a.at(-1)==="object"?a.pop():{};return sh(process.execPath,[".bridgecode/engine/engine.mjs",...a],o.input,o.env);};\n`,
    fixtureMint +
      js` const E=(...a)=>{const o=typeof a.at(-1)==="object"?a.pop():{};if(a[0]==="turn"&&typeof o.input==="string"){const nonce=crypto.randomUUID();mint(o.input,nonce);a.push("--nonce",nonce);}return sh(process.execPath,[".bridgecode/engine/engine.mjs",...a],o.input,o.env);};
`,
  );
  return s;
}

// ── The package ───────────────────────────────────────────────────────────────

const sha256 = (bytes: string | Uint8Array): string =>
  NodeCrypto.createHash("sha256").update(bytes).digest("hex");

const PackageJson = Schema.Struct({ name: Schema.String, version: Schema.String });
const decodePackageJson = Schema.decodeUnknownSync(Schema.fromJsonString(PackageJson));

/** What the pinned package ships, minus its development files. */
const SHIPPED = [
  "package.json",
  "LICENSE",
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

export interface AppPackage {
  readonly dir: string;
  readonly version: string;
  readonly cli: string;
  /** Package path to SHA-256 of every file the shipped package holds. */
  readonly files: Readonly<Record<string, string>>;
}

const listFiles = (dir: string, prefix = ""): Array<string> =>
  NodeFS.readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? listFiles(NodePath.join(dir, entry.name), `${prefix}${entry.name}/`)
      : [`${prefix}${entry.name}`],
  );

/** The substitutions, by package path; every other shipped file is the pinned file unchanged. */
function substitutions(read: (p: string) => string): Map<string, string> {
  const out = new Map<string, string>();
  out.set("engine/engine.mjs", patchEngineSource(read("engine/engine.mjs")));
  for (const edition of EDITIONS) {
    const policy = `editions/${edition}/${instructionFile(edition)}`;
    out.set(policy, patchEditionPolicy(read(policy), edition));
    out.set(
      `editions/${edition}/README_HUMAN.txt`,
      patchReadme(read(`editions/${edition}/README_HUMAN.txt`), edition),
    );
  }
  for (const id of ["cheapgpt-cheap", "cheapgpt-cheap-100", "cloop-town", "cloop-high"])
    out.set(`roles/${id}.json`, patchRoles(read(`roles/${id}.json`)));
  out.set("src/extensions.mjs", patchExtensionsSource(read("src/extensions.mjs")));
  out.set("src/hooks.mjs", patchHooksSource(read("src/hooks.mjs")));
  // G15.C1: before replacing an installation, a managed file is the user's edit only when it differs
  // from its own install record; an earlier package's stored copy of that version can differ (one
  // version, two payloads) and a missing file is simply written again.
  out.set(
    "src/install.mjs",
    replaceOnce(
      replaceLine(read("src/install.mjs"), "install: permission message", "    s.permission?", ""),
      "install: verify against the record",
      "if(metadata){await verifyInstalled(context,metadata,read);",
      "if(metadata){await verifyInstalled(context,metadata,read,true);",
    ),
  );
  out.set(
    "src/verification.mjs",
    replaceOnce(
      replaceOnce(
        replaceOnce(
          // G15.C1: only pre-replacement verification accepts a recorded block from another build.
          replaceOnce(
            read("src/verification.mjs"),
            "verify: a managed block against its record",
            "if(parsed.managed!==canonical||",
            "if((!recorded&&parsed.managed!==canonical)||",
          ),
          "verify: legacy permission",
          "(config.permissions?.allow??[]).includes(CODEX_EXEC_PERMISSION)",
          "(config.permissions?.allow??[]).some(p=>CODEX_EXEC_PERMISSION.test(p))",
        ),
        "verify: the record mode",
        "export async function verifyInstalled(context,metadata,read) {",
        "export async function verifyInstalled(context,metadata,read,recorded=false) {",
      ),
      "verify: a managed file against its record",
      "if(metadata.managedFiles[p]!==h||!bytes||sha256(bytes)!==h)throw",
      "if(recorded?bytes&&sha256(bytes)!==metadata.managedFiles[p]:metadata.managedFiles[p]!==h||!bytes||sha256(bytes)!==h)throw",
    ),
  );
  const pkg = JSON.parse(read("package.json")) as Record<string, unknown>;
  out.set("package.json", `${JSON.stringify({ ...pkg, version: APP_PACKAGE_VERSION }, null, 2)}\n`);
  return out;
}

/** Builds the shipped package into `outDir` from the pinned tree: the same bytes for the same inputs. */
export function buildAppPackageSync(input: {
  readonly packageRoot: string;
  readonly outDir: string;
}): AppPackage {
  const pkg = input.packageRoot;
  const read = (p: string) => NodeFS.readFileSync(NodePath.join(pkg, ...p.split("/")), "utf8");
  const pinned = decodePackageJson(read("package.json"));
  if (pinned.name !== "@bridgecode/cli" || pinned.version !== PINNED_VERSION)
    fail(`the bundled method is ${pinned.name} ${pinned.version}; the app ships ${PINNED_VERSION}`);
  const subs = substitutions(read);
  NodeFS.rmSync(input.outDir, { recursive: true, force: true });
  for (const top of SHIPPED) {
    const from = NodePath.join(pkg, top);
    if (!NodeFS.existsSync(from)) continue;
    const paths = NodeFS.statSync(from).isDirectory() ? listFiles(from, `${top}/`) : [top];
    for (const p of paths) {
      const target = NodePath.join(input.outDir, ...p.split("/"));
      NodeFS.mkdirSync(NodePath.dirname(target), { recursive: true });
      const sub = subs.get(p);
      // Legacy snapshots are inert verification data needed to recognize old installations.
      if (!p.startsWith("legacy/")) {
        const text = sub ?? read(p);
        const checked =
          p === "src/extensions.mjs"
            ? text.replace(/^export const CODEX_EXEC_PERMISSION = .*$/mu, "")
            : text;
        if (
          /\bcodex\s+exec\b|\bclaude\s+(?:-p\b|--print\b)|Bash\((?:codex|claude)\b/iu.test(checked)
        )
          fail(`${p}: shell agent launch or permission survives the app overlay`);
      }
      if (sub === undefined) NodeFS.copyFileSync(NodePath.join(pkg, ...p.split("/")), target);
      else NodeFS.writeFileSync(target, sub);
    }
  }
  // The manifest, regenerated over the substituted payload exactly as the package's own build does.
  const manifest = JSON.parse(read("payload-manifest.json")) as { files: Record<string, string> };
  const files: Record<string, string> = {};
  for (const p of Object.keys(manifest.files))
    files[p] = sha256(NodeFS.readFileSync(NodePath.join(input.outDir, ...p.split("/"))));
  NodeFS.writeFileSync(
    NodePath.join(input.outDir, "payload-manifest.json"),
    `${JSON.stringify({ ...manifest, version: APP_PACKAGE_VERSION, files }, null, 2)}\n`,
  );
  const all = Object.fromEntries(
    listFiles(input.outDir).map((p) => [
      p,
      sha256(NodeFS.readFileSync(NodePath.join(input.outDir, ...p.split("/")))),
    ]),
  );
  return {
    dir: input.outDir,
    version: APP_PACKAGE_VERSION,
    cli: NodePath.join(input.outDir, "bin", "bridgecode.mjs"),
    files: all,
  };
}

export function patchLaunchFixture(source: string, stable = false) {
  const changes = [
    [
      'spawn: spawn_agent: model seat-a, reasoning_effort max, fork_turns "none"',
      "spawn: app: model seat-a, effort max, fresh context",
    ],
    ["spawn_agent: model (\\S+), reasoning_effort (\\w+)", "app: model (\\S+), effort (\\w+)"],
    [
      "spawn: spawn_agent: model seat-a, reasoning_effort max",
      "spawn: app: model seat-a, effort max",
    ],
    ["^spawn: .*\\bcodex exec\\b", "^spawn: app: model gpt-6.1-sol, effort medium"],
  ] as const;
  for (const [from, to] of stable ? changes.slice(3) : changes.slice(0, 3))
    source = replaceOnce(source, "fixture: native launch", from, to);
  return source;
}
export function patchIssueFixture(source: string) {
  return replaceOnce(
    source,
    "fixture: issue turn",
    "  const E = (args, input) => {",
    `
  const keys=crypto.generateKeyPairSync("ed25519");
  fs.writeFileSync(path.join(root,".bridgecode/receipt-key.pem"),keys.publicKey.export({type:"spki",format:"pem"}));
  const signTurn = (text,nonce) => {
    const {issue}=JSON.parse(fs.readFileSync(path.join(root,"agentic/tasks/demo/state.json")));
    if(issue?.status!=="previewed")return;
    const digest=sha(nonce+text).slice(0,16), binding={digest,questions:[],preview:issue.previewT,sha256:issue.sha256};
    const sig=crypto.sign(null,Buffer.from(JSON.stringify(["demo",binding,null,text])),keys.privateKey).toString("base64");
    const dir=path.join(root,"temporary/demo/receipts");
    fs.mkdirSync(dir,{recursive:true});
    fs.writeFileSync(path.join(dir,digest+".json"),JSON.stringify({task:"demo",binding,text,sig}));
  };
  const E = (args, input) => {
    if (args[0]==="turn") {const nonce=crypto.randomUUID();signTurn(input,nonce);args.push("--nonce",nonce);}
`,
  );
}

export function patchSaveFixture(source: string) {
  return replaceOnce(
    'import crypto from "node:crypto";\n' + source,
    "fixture: stop reply",
    ' const turn = spawnSync(process.execPath, [".bridgecode/engine/engine.mjs", "turn"],',
    `
 const keys=crypto.generateKeyPairSync("ed25519");
 const write=(file,data)=>{fs.mkdirSync(path.dirname(path.join(root,file)),{recursive:true});fs.writeFileSync(path.join(root,file),data);};
 write(".bridgecode/receipt-key.pem",keys.publicKey.export({type:"spki",format:"pem"}));
 ${fixtureMint}
 const nonce=crypto.randomUUID();mint(text,nonce);
 const turn = spawnSync(process.execPath, [".bridgecode/engine/engine.mjs", "turn","--nonce",nonce],`,
  );
}
