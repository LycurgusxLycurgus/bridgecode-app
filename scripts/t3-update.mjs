#!/usr/bin/env node
// Brings a T3 Code release into Bridgecode. The guideline, with each command, is docs/internals/18_t3-updates.md.
// It needs no installed package, because an update changes them.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const PIN = "scripts/t3-base.json";
// T3 writes its version here only while it builds a release, so its tags carry the one before.
const VERSIONED = ["server", "desktop", "web"]
  .map((app) => `apps/${app}/package.json`)
  .concat("packages/contracts/package.json");
const VERSION = /"version": "([^"]*)"/u;
const NAME = /(?<![\p{L}\d_$])T3 ?Code\b/gu;
// T3's short name for itself, as in "a T3 thread". Its services, such as T3 Connect, keep their names.
const SHORT = /(?<![\p{L}\d_$-])T3(?= (?:threads?|tools?|[Ss]ervers?|feedback|requests)\b)/gu;
// The product people see. The mobile app, the website and tests keep T3's name.
const SHIPPED = /^(?:apps\/(?:desktop|server|web)|packages\/[^/]+)\/(?:src|index\.html)/u;
// Where the interface's text is written, so the short name is ours there too.
const INTERFACE = /^(?:apps\/(?:desktop|web)|packages\/(?:client-runtime|shared))\/src\//u;
const TEST = /(?:\.test\.|\.spec\.|\/testkit\/|\/fixtures\/|\/testFixtures\/|\/__)/u;

// The method this repository is built with; its own updates change it.
const METHOD = /^(?:\.bridgecode|bridgecode|\.claude)\//u;

// Generated from the English in the source, each message keyed by its hash: regenerated, never merged.
const CATALOG = /\/i18n\/translations\/[^/]+\.json$/u;

const git = (args, options = {}) =>
  NodeChildProcess.execFileSync("git", args, {
    encoding: "utf8",
    maxBuffer: 2 ** 30,
    windowsHide: true,
    ...options,
  });
const nul = (text) => text.split("\0").filter(Boolean);
export const rename = (text) => text.replace(NAME, "Bridgecode");
const short = (text) => rename(text).replace(SHORT, "Bridgecode");
const speaks = (path) => INTERFACE.test(path) && !TEST.test(path) && !CATALOG.test(path);
const anyName = (text) => text.replace(/bridgecode|t3[ -]?code|\bt3\b/giu, "@");
/** The text without either product's name or any white space, to find a line again after a move. */
export const nameless = (text) =>
  anyName(text)
    .replace(/\s+/gu, "")
    // The formatter ends a split list with a comma.
    .replace(/,(?=[)\]}])/gu, "");
// Our formatter lays these out. In any other file, such as YAML or Python, white space can be content.
const FORMATTED = /\.(?:[cm]?[jt]sx?|json|css)$/u;
// A longer name makes the formatter widen a Markdown table's columns; elsewhere there, white space is content.
const TABLE_ROW = /(^[ \t]*(```|~~~)[\s\S]*?(?:^[ \t]*\2|$(?![\s\S])))|^\|.*/gmu;
const HTML_SPACE =
  /(<(pre|textarea|script|style)\b[\s\S]*?(?:<\/\2>|$(?![\s\S]))|"[^"\n]*"|'[^'\n]*')|\s+/gu;
/** The text without its layout. White space in quotes, or that parts two words, is content. */
const flat = (path, text) => {
  if (path.endsWith(".md"))
    return text.replace(TABLE_ROW, (row, code) => {
      if (code) return code;
      const line = /^[|:\s-]+$/u.test(row) ? row.replace(/-+/gu, "-") : row;
      return line.trimEnd().replace(/(`[^`]*`)|[ \t]+/gu, (_, span) => span ?? " ");
    });
  if (path.endsWith(".html")) return text.replace(HTML_SPACE, (_, kept) => kept ?? " ");
  if (!FORMATTED.test(path)) return text;
  return text
    .replace(
      /("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`)|\s+/gu,
      (space, quoted, at, all) =>
        quoted ?? (/\w/u.test(all[at - 1]) && /\w/u.test(all[at + space.length]) ? " " : ""),
    )
    .replace(/,(?=[)\]}])/gu, "");
};
/** The product's name as people read it, so a change to an identifier such as t3code still shows. */
const spoken = (text) => text.replace(/\b(?:Bridgecode|T3 ?Code|T3)\b/gu, "@");

/**
 * Settles each diff3 conflict of `path` in which one side changed only layout or the name in text: the other
 * side wins. T3's text already carries our name here, so a name of ours that T3's side lacks is an
 * identifier, such as a link scheme, and stays for a person.
 */
export function settle(path, text) {
  let left = 0;
  const settled = text.replace(
    /^<{7} [^\n]*\n([\s\S]*?)^\|{7}[^\n]*\n([\s\S]*?)^={7}\r?\n([\s\S]*?)^>{7} [^\n]*\n?/gmu,
    (whole, ours, base, theirs, at) => {
      // What comes before says whether these lines are inside a code block or a <pre>.
      const before = /\.(?:md|html)$/u.test(path) ? text.slice(0, at) : "";
      const [mine, old, its] = [ours, base, theirs].map((side) => flat(path, before + side));
      if (mine === old) return theirs;
      if (spoken(its) === spoken(old) || spoken(mine) === spoken(its)) return ours;
      left++;
      return whole;
    },
  );
  return { text: settled, left };
}

function entries(ref) {
  const found = new Map();
  for (const line of nul(git(["ls-tree", "-rz", ref]))) {
    const tab = line.indexOf("\t");
    const [mode, , id] = line.slice(0, tab).split(" ");
    found.set(line.slice(tab + 1), { mode, id });
  }
  return found;
}

const named = (ref) =>
  new Set(
    nul(
      NodeChildProcess.spawnSync("git", ["grep", "-lIzE", "T3 ?Code\\b", ref, "--"], {
        encoding: "utf8",
        maxBuffer: 2 ** 30,
      }).stdout,
    ).map((line) => line.slice(ref.length + 1)),
  );

/**
 * The lines where the app at `ref` keeps T3's name, by file, and under "" those outside the
 * interface, because T3 may move them to a new file.
 */
function keptLines(ref, encoding) {
  const { stdout } = NodeChildProcess.spawnSync(
    "git",
    ["grep", "-IzE", "T3 ?[A-Za-z]", ref, "--", "apps", "packages"],
    { encoding, maxBuffer: 2 ** 30 },
  );
  const found = new Map([["", new Set()]]);
  for (const row of stdout.split("\n")) {
    const [path, line] = row.slice(ref.length + 1).split("\0");
    if (!line || !SHIPPED.test(path) || TEST.test(path)) continue;
    found.set(path, (found.get(path) ?? new Set()).add(line.trim()));
    if (!speaks(path)) found.get("").add(line.trim());
  }
  return found;
}

function readBlobs(ids) {
  if (ids.length === 0) return [];
  const out = git(["cat-file", "--batch"], {
    input: Buffer.from(`${ids.join("\n")}\n`),
    encoding: "buffer",
  });
  let at = 0;
  return ids.map(() => {
    const end = out.indexOf(10, at);
    const size = Number(out.subarray(at, end).toString().split(" ")[2]);
    at = end + 1 + size + 1;
    return out.subarray(end + 1, end + 1 + size).toString("latin1");
  });
}

/** `ref`'s tree with `changes` (path → latin1 text, or null to delete) applied; the checkout is untouched. */
function treeWith(ref, changes) {
  const scratch = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-update-"));
  try {
    const env = { ...process.env, GIT_INDEX_FILE: NodePath.join(scratch, "index") };
    git(["read-tree", ref], { env });
    const present = entries(ref);
    const written = [...changes].filter(([, text]) => text !== null);
    const files = written.map(([, text], i) => {
      const file = NodePath.join(scratch, String(i));
      NodeFS.writeFileSync(file, text, "latin1");
      return file;
    });
    const ids = git(["hash-object", "-w", "--no-filters", "--stdin-paths"], {
      input: files.map((file) => `${file}\n`).join(""),
    }).split("\n");
    const lines = written.map(
      ([path], i) => `${present.get(path)?.mode ?? "100644"} ${ids[i]}\t${path}\0`,
    );
    for (const [path, text] of changes)
      if (text === null) lines.push(`0 ${"0".repeat(40)}\t${path}\0`);
    git(["update-index", "-z", "--index-info"], { env, input: lines.join("") });
    return git(["write-tree"], { env }).trim();
  } finally {
    NodeFS.rmSync(scratch, { recursive: true, force: true });
  }
}

/** `ref` under our name, exactly where the app carries it: what we renamed, and new shipped files. */
export function renamedTree(ref, ours, oursNamed, oursKept) {
  const all = entries(ref);
  const itsNamed = named(ref);
  const ourName = (path) =>
    itsNamed.has(path) &&
    (ours.has(path) ? !oursNamed.has(path) : SHIPPED.test(path) && !TEST.test(path));
  const testHere = (path) => TEST.test(path) && ours.has(path);
  const scheme = /\bt3code(?:-dev)?:/u;
  const paths = [...all.keys()].filter((path) => ourName(path) || speaks(path) || testHere(path));
  const texts = readBlobs(paths.map((path) => all.get(path).id));
  const candidates = paths.filter((path, i) => testHere(path) && scheme.test(texts[i]));
  const ourTests = readBlobs(candidates.map((path) => ours.get(path).id));
  // Tests that already use only our schemes should keep them through the merge.
  const renamed = new Set(
    candidates.filter(
      (_, i) => !scheme.test(ourTests[i]) && /\bbridgecode(?:-dev)?:/u.test(ourTests[i]),
    ),
  );
  const changes = new Map();
  paths.forEach((path, i) => {
    const keep = (line) => !ours.has(path) && !speaks(path) && oursKept.get("").has(line.trim());
    const lines = () => texts[i].split("\n").map((line) => (keep(line) ? line : rename(line)));
    let text = ourName(path) ? lines().join("\n") : texts[i];
    if (speaks(path)) text = text.replace(SHORT, "Bridgecode");
    if (renamed.has(path)) text = text.replace(/\bt3code(?=(?:-dev)?:)/gu, "bridgecode");
    if (text !== texts[i]) changes.set(path, text);
  });
  // The version is set after the merge, so it is the same on every side of it.
  const versioned = VERSIONED.filter((path) => ours.has(path) && all.has(path));
  const [mine, its] = [ours, all].map((at) => readBlobs(versioned.map((path) => at.get(path).id)));
  versioned.forEach((path, i) =>
    changes.set(path, (changes.get(path) ?? its[i]).replace(VERSION, mine[i].match(VERSION)[0])),
  );
  return treeWith(ref, changes);
}

const commit = (tree) => git(["commit-tree", tree, "-m", "t3-update"]).trim();

/** The merge of `ref` into HEAD, its mechanical part settled. */
function plan(base, ref) {
  const ours = entries("HEAD");
  const oursNamed = named("HEAD");
  const oursKept = keptLines("HEAD", "latin1");
  const from = commit(renamedTree(base, ours, oursNamed, oursKept));
  const to = commit(renamedTree(ref, ours, oursNamed, oursKept));
  const config = ["-c", "merge.renameLimit=30000", "-c", "merge.conflictStyle=diff3"];
  const args = ["merge-tree", "--write-tree", "-z", "--no-messages", `--merge-base=${from}`];
  const run = NodeChildProcess.spawnSync("git", [...config, ...args, "HEAD", to], {
    encoding: "utf8",
    maxBuffer: 2 ** 30,
  });
  if (run.status !== 0 && run.status !== 1) throw new Error(run.stderr);
  const [tree, ...stages] = nul(run.stdout);
  const byPath = new Map();
  for (const line of stages) {
    const tab = line.indexOf("\t");
    const [, id, stage] = line.slice(0, tab).split(" ");
    const path = line.slice(tab + 1);
    byPath.set(path, { ...byPath.get(path), [stage]: id });
  }
  const merged = entries(tree);
  const theirs = entries(to);
  const catalogs = [...theirs.keys()].filter((path) => CATALOG.test(path));
  const texts = readBlobs(catalogs.map((path) => theirs.get(path).id));
  const changes = new Map(catalogs.map((path, i) => [path, texts[i]]));
  const judge = [];
  for (const [path, stage] of byPath) {
    if (changes.has(path)) continue;
    const [baseText, oursText] = readBlobs([stage[1], stage[2]].filter(Boolean));
    if (!stage[2]) {
      // We deleted it, or it never was ours.
      if (stage[1]) changes.set(path, null);
      else judge.push({ path, why: "a rename moved it onto another file" });
    } else if (!stage[3]) {
      const [was, is] = [baseText, oursText].map((text) => spoken(flat(path, text ?? "")));
      if (stage[1] && was === is) changes.set(path, null);
      else judge.push({ path, why: "T3 deleted or moved a file we changed" });
    } else if (merged.has(path)) {
      const result = settle(path, readBlobs([merged.get(path).id])[0]);
      changes.set(path, result.text);
      if (result.left) judge.push({ path, why: `${result.left} conflicting change(s)` });
    }
  }
  return { tree: treeWith(tree, changes), conflicts: byPath.size, judge };
}

/** A sentence's identity: releases split its spaces, name its parts and call our command otherwise. */
const sentence = (message) => {
  const tidy = (value) => {
    if (typeof value === "string") return value.replace(/\s+/gu, " ");
    if (Array.isArray(value)) {
      const parts = [];
      for (const part of value.map(tidy))
        if (typeof part === "string" && typeof parts.at(-1) === "string")
          parts.push(`${parts.pop()}${part}`.replace(/\s+/gu, " "));
        else parts.push(part);
      return parts;
    }
    if (value === null || typeof value !== "object") return value;
    const { k: _name, ...rest } = value;
    if (rest.t === "code") delete rest.c;
    return Object.fromEntries(Object.entries(rest).map(([key, part]) => [key, tidy(part)]));
  };
  return JSON.stringify(tidy(message));
};

/** `translation` with the parts that are not words, such as a command, as `english` has them now. */
const fit = (translation, english) => {
  const parts = new Map();
  JSON.stringify(english, (_key, value) => {
    if (value?.i !== undefined) parts.set(value.i, value);
    return value;
  });
  const walk = (value) => {
    if (Array.isArray(value)) return value.map(walk);
    if (value === null || typeof value !== "object") return value;
    const now = parts.get(value.i);
    if (now?.t === "code") return now;
    const words = Object.fromEntries(Object.entries(value).map(([key, part]) => [key, walk(part)]));
    if (!now) return words;
    return "c" in words ? { ...now, c: words.c } : { ...now, ...("d" in words && { d: words.d }) };
  };
  return walk(translation);
};

/**
 * Each catalog in the checkout with every translation T3 or the app at `ref` had, by its English
 * under our name.
 */
function* catalogs(ref) {
  const sources = [ref, pin().commit].map(entries);
  for (const path of nul(git(["ls-files", "-z"])).filter((file) => CATALOG.test(file))) {
    const source = `${NodePath.posix.dirname(path)}/en.json`;
    if (path === source) continue;
    const known = new Map();
    for (const files of sources) {
      if (!files.has(path) || !files.has(source)) continue;
      const [en, translated] = readBlobs([files.get(source).id, files.get(path).id]).map((text) =>
        JSON.parse(Buffer.from(text, "latin1").toString("utf8")),
      );
      for (const [key, message] of Object.entries(en)) {
        const [from, to] = [message, translated[key]].map((value) => JSON.stringify(value));
        if (to === undefined || to === from) continue;
        for (const say of [String, rename, short]) {
          const key = sentence(JSON.parse(say(from)));
          if (!known.has(key)) known.set(key, JSON.parse(say(to)));
        }
      }
    }
    const [english, local] = [source, path].map((file) =>
      JSON.parse(NodeFS.readFileSync(file, "utf8")),
    );
    const untranslated = Object.keys(english).filter(
      (key) =>
        local[key] === undefined || JSON.stringify(local[key]) === JSON.stringify(english[key]),
    );
    yield { path, english, local, untranslated, known };
  }
}

/** Puts translations back under the keys the generators gave our English, and returns how many. */
export function restoreCatalogs(ref) {
  let restored = 0;
  for (const { path, english, local, untranslated, known } of catalogs(ref)) {
    for (const key of untranslated) {
      const translation = known.get(sentence(english[key]));
      if (translation === undefined) continue;
      local[key] = fit(translation, english[key]);
      restored++;
    }
    NodeFS.writeFileSync(path, `${JSON.stringify(local, null, 2)}\n`);
  }
  return restored;
}

/** How often T3's shipped code calls each function of the engine's module, at `ref` or in the checkout. */
function connections(ref) {
  const args = ["grep", "-ohE", "BridgecodeSpine\\.\\w+", ...(ref ? [ref] : []), "--"];
  const files = [
    "apps/*/src/*.ts",
    "apps/*/src/*.tsx",
    ":!apps/server/src/bridgecode",
    ":!*.test.*",
  ];
  const count = new Map();
  const { stdout } = NodeChildProcess.spawnSync("git", [...args, ...files], { encoding: "utf8" });
  for (const name of stdout.split("\n").filter(Boolean))
    count.set(name, (count.get(name) ?? 0) + 1);
  return count;
}

/** Files of the checkout with a line matching `pattern`; git searches them all in seconds. */
const matching = (pattern, ...paths) =>
  nul(
    NodeChildProcess.spawnSync("git", ["grep", "--untracked", "-lIzP", pattern, "--", ...paths], {
      encoding: "utf8",
      maxBuffer: 2 ** 30,
    }).stdout,
  );

/** The titles of the tests we added to `base`; one we only put our name in is T3's. */
function ourTests(base, ref) {
  const scope = [":(glob)**/*.test.*", ":!.bridgecode", ":!bridgecode", ":!apps/*/resources"];
  const diff = git(["diff", "-U0", "--no-renames", base, ref, "--", ...scope]);
  const titles = (sign) => {
    const lines = diff.split("\n").filter((line) => line.startsWith(sign));
    const text = lines.map((line) => line.slice(1)).join("\n");
    const call =
      /(?:\b(?:it|test)(?:\.\w+)*|^\s*\]\)|\))\(\s*("(?:[^"\\\n]|\\.)+"),\s*(?:async |\{|\(|function)/gmu;
    return [...text.matchAll(call)].map((match) => JSON.parse(match[1]));
  };
  const theirs = new Set(titles("-").map(nameless));
  return titles("+").filter((title) => !theirs.has(nameless(title)));
}

/** The web addresses in `ref`'s shipped code, by host, each with a file that has it. */
function hosts(ref) {
  const url = "(https?|wss?)://[A-Za-z0-9.-]+[.][a-z]{2,}";
  const { stdout } = NodeChildProcess.spawnSync(
    "git",
    ["grep", "-oIE", url, ref, "--", "apps", "packages"],
    {
      encoding: "utf8",
      maxBuffer: 2 ** 30,
    },
  );
  const found = new Map();
  for (const line of stdout.slice(0, -1).split("\n")) {
    const [path, , host] = line.slice(ref.length + 1).split(/:(?:\d+:)?(\w+):\/\//u);
    if (host && SHIPPED.test(path) && !TEST.test(path) && !CATALOG.test(path))
      found.set(host, path);
  }
  return found;
}

/** The lines a person decided keep T3's name, by file, from the list in the update's record. */
function decidedLines(version) {
  const record = `docs/internals/t3-updates/${version}.md`;
  const text = NodeFS.existsSync(record) ? NodeFS.readFileSync(record, "utf8") : "";
  const list = /^## T3's name kept\r?\n[\s\S]*?^```\w*\r?\n([\s\S]*?)^```/mu.exec(text)?.[1] ?? "";
  const found = new Map();
  for (const block of list.split(/\r?\n\s*\r?\n/u)) {
    const [path, ...rows] = block.trim().split(/\r?\n/u);
    found.set(path, new Set(rows.map((row) => row.trim())));
  }
  return found;
}

/** Everything a person must look at before the update is done. */
export function problems(ref) {
  const found = [];
  // A line the app already kept is no leak, nor one a person decided to keep in the update's record.
  const kept = keptLines(ref, "utf8");
  const decided = decidedLines(pin().version);
  const base = JSON.parse(git(["show", `${ref}:${PIN}`])).commit;
  for (const path of matching("^(?:<{7}|\\|{7}|>{7})(?: |\\r?$)"))
    found.push(`conflict markers: ${path}`);
  for (const path of matching("T3")) {
    if (!SHIPPED.test(path) || TEST.test(path) || CATALOG.test(path)) continue;
    const comment = (line) => !speaks(path) && /^(?:\/[/*]|\*)/u.test(line);
    for (const line of NodeFS.readFileSync(path, "utf8")
      .split("\n")
      .map((row) => row.trim()))
      if (short(line) !== line && !comment(line) && !decided.get(path)?.has(line))
        if (!kept.get(path)?.has(line) && (speaks(path) || !kept.get("").has(line)))
          found.push(`T3's name: ${path}: ${line}`);
  }
  const tests = matching("\\b(?:it|test)\\b", ":(glob)**/*.test.*").map((path) =>
    NodeFS.readFileSync(path, "utf8"),
  );
  const missing = ourTests(base, ref).filter((title) => {
    const quoted = JSON.stringify(title);
    return !tests.some((text) => text.includes(quoted));
  });
  for (const title of missing) found.push(`our test lost: ${title}`);
  const added = git(["diff", "--no-renames", "--name-only", "-z", "--diff-filter=A", base, ref]);
  for (const path of nul(added))
    if (!METHOD.test(path) && !NodeFS.existsSync(path)) found.push(`lost from ${ref}: ${path}`);
  const now = connections();
  for (const [name, before] of connections(ref))
    if ((now.get(name) ?? 0) < before)
      found.push(`engine connection lost: ${name} (${before} before, ${now.get(name) ?? 0} now)`);
  for (const { path, english, untranslated, known } of catalogs(ref)) {
    const lost = untranslated.filter((key) => known.has(sentence(english[key])));
    if (lost.length) found.push(`${lost.length} translation(s) lost: ${path}`);
  }
  return found;
}

/**
 * The lines the app at `ref` had added to T3's code that no code has any more. Some are gone for a
 * reason, so a person reads each. A line that only put our name in T3's is left to `problems`.
 */
export function lostLines(ref) {
  const base = JSON.parse(git(["show", `${ref}:${PIN}`])).commit;
  const wanted = (path) =>
    /\.[cm]?[jt]sx?$/u.test(path) && !TEST.test(path) && /^(?:apps|packages|scripts)\//u.test(path);
  const args = ["diff", "-U0", "--no-renames", "--diff-filter=M", base, ref, "--"];
  const added = [];
  const replaced = new Set();
  let path = "";
  for (const line of git([...args, "apps", "packages", "scripts"]).split("\n")) {
    if (line.startsWith("+++ b/")) path = line.slice("+++ b/".length);
    else if (!wanted(path) || !/^[-+]/u.test(line) || line.startsWith("---")) continue;
    else if (line.startsWith("-")) replaced.add(nameless(line.slice(1)));
    else added.push({ path, line: line.slice(1).trim() });
  }
  const now = nul(git(["ls-files", "-zco", "--exclude-standard", "apps", "packages", "scripts"]))
    .filter((file) => wanted(file) && NodeFS.existsSync(file))
    .map((file) => nameless(NodeFS.readFileSync(file, "utf8")))
    .join("\n");
  return added.filter(({ line }) => {
    // In its file the last comma of a list is dropped, so it is here too.
    const text = nameless(line).replace(/,$/u, "");
    const says = text.length > 14 && !/^(?:\/[/*]|\*|import\b)/u.test(line);
    return says && !replaced.has(text) && !replaced.has(`${text},`) && !now.includes(text);
  });
}

const pin = () => JSON.parse(NodeFS.readFileSync(PIN, "utf8"));
const migration = (ref) =>
  Math.max(
    ...git(["ls-tree", "--name-only", ref, "apps/server/src/persistence/Migrations/"])
      .split("\n")
      .map((path) => Number(NodePath.basename(path).split("_")[0]) || 0),
  );

function main([command, ref]) {
  if (command === "check" && ref !== undefined) {
    const found = problems(ref);
    console.log(found.length ? found.join("\n") : "Nothing left over.");
    return found.length ? 1 : 0;
  }
  if (command === "lost" && ref !== undefined) {
    for (const { path, line } of lostLines(ref)) console.log(`${path}: ${line}`);
    return 0;
  }
  if (command === "catalogs" && ref !== undefined) {
    console.log(`Translations put back: ${restoreCatalogs(ref)}`);
    return 0;
  }
  if ((command !== "measure" && command !== "merge") || ref === undefined) {
    console.log(
      "usage: node scripts/t3-update.mjs measure <ref> | merge <ref> | catalogs <ref> | check <ref> | lost <ref>",
    );
    return 2;
  }
  const base = pin();
  const target = git(["rev-parse", `${ref}^{commit}`]).trim();
  const result = plan(base.commit, target);
  const count = git(["rev-list", "--count", `${base.commit}..${target}`]).trim();
  console.log(`From T3 ${base.version} to ${ref}: ${count} commits`);
  console.log(`Database version ${migration("HEAD")} to ${migration(target)}`);
  const known = hosts(base.commit);
  for (const [host, path] of hosts(target))
    if (!known.has(host)) console.log(`New web address: ${host} in ${path}`);
  console.log(`Conflicts ${result.conflicts}, left to judgment ${result.judge.length}`);
  for (const { path, why } of result.judge) console.log(`  ${path}: ${why}`);
  if (command === "merge") {
    const version = ref.match(/v(\d+\.\d+\.\d+[^/]*)$/u)?.[1] ?? git(["describe", target]).trim();
    try {
      git(["read-tree", "-m", "-u", "HEAD", result.tree], { stdio: "pipe" });
    } catch (error) {
      console.log(
        `Nothing was changed. Commit or set aside your own edits first:\n${error.stderr}`,
      );
      return 1;
    }
    NodeFS.writeFileSync(PIN, `${JSON.stringify({ version, commit: target }, null, 2)}\n`);
    const versioned = VERSIONED.filter((path) => NodeFS.existsSync(path));
    for (const path of versioned)
      NodeFS.writeFileSync(
        path,
        NodeFS.readFileSync(path, "utf8").replace(VERSION, `"version": "${version}"`),
      );
    git(["add", PIN, ...versioned]);
    console.log("Applied to the checkout and staged, not committed.");
  }
  return 0;
}

if (process.argv[1] && import.meta.url === NodeURL.pathToFileURL(process.argv[1]).href)
  process.exitCode = main(process.argv.slice(2));
