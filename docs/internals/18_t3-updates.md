# Bringing in a T3 Code release

Bridgecode is T3 Code with an engine connected to it, so each T3 release has to arrive without losing the engine and without carrying more differences than Bridgecode needs. This page is the whole process: what a script settles, what you decide, and how the next update gets easier. It holds no facts about any one release. Those go in that update's record in [`t3-updates/`](./t3-updates/).

## Principles

**Measure before merging.** Whatever you believe about the new release, from its notes, from the last update or from this page, is a claim to test. The script tells you the size of the gap, and the code tells you what changed.

**T3 wins by default.** Every difference we keep has to be merged again next time. Keep one only when Bridgecode needs it: its engine, its own identity and data, or an owner's decision. When a difference turns out to be decoration, take T3's version. When a small setting removes the need for it, change the setting and delete the difference.

**Keep the purpose of our change, not its lines.** Find out what our change was for, then find where T3 now does that job. If T3 rewrote or moved the code, connect the engine at the new place and drop the old text. Restoring our old version of a file can also undo what T3 fixed in it.

**Our work lives in our own files.** A function in `apps/server/src/bridgecode/` never conflicts; the same lines inside a T3 file conflict at every release. In T3's files leave only the call. A test of ours inside a T3 test file moves out as soon as T3 changes that file, so the file is exactly T3's again, unless it needs that file's own fixtures. If a script in `scripts/contracts/` names the file, update the script with it. A locked check, one that `vite.config.ts` lists as locked, is the exception: it stays byte for byte as it was in `<before>`, and a new lint rule it breaks gets an exception there. A merge never trims one of our tests to fit T3's version: the test says what Bridgecode promises, and changing a promise is the owner's decision.

**A clean merge proves nothing.** Code can merge, compile and never run: a new T3 branch may skip our call, or a new T3 feature may do something the engine forbids. The running app is the proof, and a check counts only if it could have failed. Ask of each new T3 feature what it does inside a Bridgecode task, and for whom it speaks or acts, because our name on T3's message can make it untrue.

**Have a way back before touching anyone's data.** An older app opens a newer database with only a warning in its log and isn't made for it, so the app copies its database before an update. Test the way back as seriously as the way forward.

**Learn once.** The first time something surprises you, decide it and record it. When it returns, or plainly will, turn it into a rule in the script if it has one right answer, or sharpen a principle here if it needs judgment. Look first for a rule to remove or correct, because a page that only grows stops being read.

## Flow

Two commands do the long work in steps 4 and 5, and neither needs you while it runs. The times on this page are from a computer with 8 cores and 14 GB of memory. If a step takes far longer, find out why and record it.

Here `<version>` is everything after the `v` of the release's tag, a nightly's suffix included. You need the T3 release as a Git ref (`git fetch https://github.com/pingdotgg/t3code refs/tags/v<version>:refs/upstream-tags/v<version>`), a clean checkout on a new branch (`git switch -c t3-<version>`), and a tag on the app as it is now (`git tag before-t3-<version>`), called `<before>` below. The app's current T3 commit, called `<base>`, is in `scripts/t3-base.json`. You also need `pnpm`, `vp` and the Node version `package.json` names; a slightly older Node only warns. Never push to T3's repository.

Read the last record before anything else. Its section "For the next update" is part of this one, and what was removed on purpose stays removed.

1. **Measure.** `node scripts/t3-update.mjs measure <ref>` prints the gap, the database versions, the web addresses T3 added and the files that need judgment, and changes nothing. Then read `git diff <base> <ref> -- packages/contracts/src/settings.ts apps/server/src/persistence/Migrations`: a default that T3 changed merges without a conflict, and a database step may do more than add an index. Record such a step, and stop only if it deletes or rewrites what a user wrote. If T3 turned on something that contacts one of its services, keep it off and list it for the owner, even if the address isn't new or the feature asks the user before it sends. Where one of T3's tests expects the other default, change that expectation and name the test in the record. `git log --no-merges --format=%s <base>..<ref>` lists every change; search it for telemetry, analytics, feedback and relay, which can send more to an address T3 already used, and for the parts of T3 the engine connects to. A new feature that agents can use shows in `git diff <base> <ref> -- apps/server/src/mcp/toolkits packages/provider-core/src/server/orchestrationInstructions.ts`; read there what it lets an agent do inside a Bridgecode task. Start the record with what you expect to be hard. If the update can't be done safely, stop here and say why.

2. **Merge.** `node scripts/t3-update.mjs merge <ref>` applies the merge and settles every conflict that is only our name in text, or only layout in a file our formatter lays out. A name of ours in code, such as a link's scheme, stays for you. It refuses to run over uncommitted edits. Each conflict left shows our text, the old T3 text and the new one. Compare each side with the old text to see its purpose, then settle it by the principles above. Files T3 deleted or moved are listed too, and our change in them needs a new place. The result is staged. Commit it together with steps 3 and 4 once step 4 is clean, as an ordinary commit; the commit hook formats and lints every changed file, about three minutes for each thousand, without showing progress. Fixes found later are commits of their own.

3. **Rebuild what is generated.** Install with the versions `package.json` now names (`pnpm install`), so the lockfile and dependencies match. Allow fifteen minutes; it also downloads from GitHub, and a failure in a package only the mobile app uses doesn't matter here. Run `vp run i18n:generate` in `apps/web`, `apps/mobile` and `apps/desktop`, with no Git command running beside it (on Windows, Git holds the files the generator writes), then `node scripts/t3-update.mjs catalogs <before>`, which puts the translations back under our wording. English text of ours needs no translation. Format with `vp fmt`. If T3 changed how its code is written, for example how texts are marked for translation, its tools will name our files that still use the old way.

4. **Check.** Run these cheapest first, and fix causes, not messages:
   - `node scripts/t3-update.mjs check <before>`: leaked T3 names, conflict markers, and lost files, tests, engine connections or translations. It names each new line that says T3 where the product's name could stand. If a person reads it in the app or in a browser, put our name there. If it is for agents, the command line or a remote script, T3's name stays, even where the app may repeat it in an error: put the file's path and, under it, the whole line in the record's list "T3's name kept", which `check` reads.
   - `node scripts/t3-update.mjs lost <before>`: each line we had added to T3's code that is nowhere any more. Most are gone because T3 reorganized that code. Read each one and find where its job is done now; if nowhere, put it back. The list need not end empty: the record says why each remaining line is gone. It leaves out imports, which the type checks below cover.
   - `cd apps/server && npx effect-tsgo tsrs --noEmit`: under a minute, and it finds calls of ours whose import or service T3 removed.
   - `npx effect-tsgo vp check`, by its exit code: format, lint and types for the whole repository, so it finds lost imports outside the server too. A type error in our code usually marks a place where T3 changed what we connect to. An unused name can mean the merge dropped the line that used it, so look for that line before deleting the name. When T3 adds a lint rule, our files follow it the way T3's own files do. Our older tests join T3's list of exceptions only where T3 excused its older tests too.
   - Bridgecode's tests in the server, web and desktop apps, and T3's for the packages we ship, in one command: `node scripts/contracts/t3-update-tests.mjs <T3 checkout> temporary/t3-updates/tests-<version>`. The checkout is unmodified T3 on this computer (`git worktree add --detach ../t3-plain <ref>`, then `pnpm install` there, which you can start during step 2). It takes about an hour and a half, and continues where it stopped if you repeat it. It runs every test of the parts we ship, those that need a browser and those outside `src` included, then reruns alone, on T3 and in the app, only what failed. It names the tests that fail only in the app: either we broke something or it is a decided difference, and the record says which. After a fix, delete the `ours-*` files in that folder and repeat the command; it tests only those again.
   - Each new web address `measure` printed: what contacts it, and whether that is on by default. A new T3 feature sends nothing to a T3-owned service unless the user turns it on.
   - `docs/user/`, which our users read: correct what it says wherever we differ from T3. It keeps T3's name as the text around it does.

5. **Prove it in the running app.** The engine itself is the same and the T3 code it connects to is new, so the question is whether the engine still works there. `BUILD_VERSION=<version>-engine.<n> bash scripts/contracts/t3-update-g26.sh` does all of it in about 45 minutes, and prints when each part ended and PASS or FAIL. A repeated run keeps the build and the tasks that already passed on it; after a change to the app, delete its unpacked folder, `temporary/t3-updates/app-<version>`, so it is built again. Run nothing heavy beside it, because an overloaded computer freezes the app and hides what the update did. It covers:
   - the checks above, except T3's own tests;
   - the installer, built and unpacked, never installed over an app in use;
   - a small task to DONE with a Claude root and another with a Codex root;
   - a Bridge-eval application: one Bridge-eval case applied to the updated app, until its `AUDIT.md` is written; read that audit. It is the same case each time, so two apps can be compared. `BRIDGE_EVAL` names the folder of Bridge-eval's core. Its longer session and extra agent calls show what the small tasks can't. Here it evaluates the engine inside the new T3, not a new engine;
   - an earlier app's database opened by the new app with everything in it, and then its saved copy opened again by the earlier app. If T3 changed how it upgrades the database, stop an upgrade halfway in a test too: the copy must stay the one from before it began. `T3_UPDATE_DATABASE` names a copy of a real one, made with the app closed and the owner's approval, and deleted afterwards.

6. **Learn.** Finish the record, and move what will recur into the script or this page. Publishing is the owner's decision: stop at a tested installer and ask.

## The record

Write `docs/internals/t3-updates/<version>.md` while you work, not from memory afterwards. It starts with the measured gap and what you expected to be hard. Then each surprise gets one entry with these fields; a conflict that a principle settled without doubt needs none.

- **Expected:** what you believed before looking.
- **Found:** what the code or the run showed.
- **Did:** the decision, and what it keeps or gives up.
- **Evidence:** the command, test or run that shows it works, and how it would have failed.
- **Again?** `no`, and why it was a one-time case; `script`, with the rule added; or `principle`, with the sentence changed.

A section "For the next update" holds what the owner decided for later, as the result they want and not the setting that gives it today, because T3 may replace the setting. End with what was not proven. If you had to guess something this page should have told you, that is a surprise too, and its fix belongs here.
