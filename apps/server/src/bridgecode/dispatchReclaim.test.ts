// oxlint-disable effecttsgo/node-builtin-import -- the fixtures are real files and processes on disk.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Spine from "./BridgecodeSpine.ts";

it.effect("G3.C1 reclaims an interrupted independent engine call before retry", () =>
  Effect.gen(function* () {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "dispatch-reclaim-"));
    const git = (...args: string[]) =>
      NodeChildProcess.execFileSync("git", args, { cwd: root, stdio: "pipe" }).toString().trim();
    try {
      git("init", "-q", "-b", "bc/demo");
      git(
        "-c",
        "user.name=test",
        "-c",
        "user.email=test@example.com",
        "commit",
        "-q",
        "--allow-empty",
        "-m",
        "base",
      );
      NodeFS.mkdirSync(NodePath.join(root, ".bridgecode", "engine"), { recursive: true });
      NodeFS.mkdirSync(NodePath.join(root, "agentic", "tasks", "demo"), { recursive: true });
      NodeFS.writeFileSync(
        NodePath.join(root, "agentic", "tasks", "demo", "state.json"),
        JSON.stringify({ slug: "demo", state: "LOOP" }),
      );
      NodeFS.writeFileSync(NodePath.join(root, "agentic", "tasks", "demo", "log.jsonl"), "");
      NodeFS.writeFileSync(
        NodePath.join(root, ".bridgecode", "engine", "engine.mjs"),
        `
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import {execFileSync} from 'node:child_process';
const root=process.cwd(), base=path.join(root,'temporary','demo');
if(process.argv[2]==='status'){ console.log('BRIDGECODE demo: KNOWN_SOLUTION · LOOP'); process.exit(0); }
fs.mkdirSync(base,{recursive:true});
const independent=process.argv.includes('--worktree'), key=process.argv[process.argv.indexOf('--key')+1], id=crypto.createHash('sha256').update(key).digest('hex').slice(0,8), orphan='dead'+id.slice(0,4), marker=path.join(base,'crash-'+key);
if(independent&&fs.existsSync(marker)){ fs.mkdirSync(path.join(base,'wt'),{recursive:true}); execFileSync('git',['worktree','add','-q','-b','bc/demo-'+orphan,path.join(base,'wt',orphan)]); fs.unlinkSync(marker); process.exit(1); }
const wt=path.join(base,'wt',id), run=path.join(base,'runs',id), packet=path.join(run,'packet.md');
if(!fs.existsSync(run)){if(independent)execFileSync('git',['worktree','add','-q','-b','bc/demo-'+id,wt]); fs.mkdirSync(run,{recursive:true}); fs.writeFileSync(packet,'## The assignment\\n'); fs.appendFileSync(path.join(root,'agentic','tasks','demo','log.jsonl'),JSON.stringify({ev:'call',id})+'\\n');}
console.log(JSON.stringify({call:id,role:'builder-dynamic',packet,worktree:independent?wt:null,return:path.join(run,'out.md'),model:'root',effort:'',commit:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()}));
`,
      );
      const children = new Map<string, string>();
      let crash: Spine.DispatchStep | "provider-launch" | null = null;
      const ports: Spine.DispatchPorts = {
        catalog: Effect.succeed([
          {
            instanceId: "test",
            driver: "codex",
            signedIn: true,
            models: [{ id: "test-model", names: ["test-model"] }],
          },
        ]),
        launch: (input) =>
          Effect.suspend(() => {
            const child = children.get(input.launchKey) ?? `child-${children.size}`;
            children.set(input.launchKey, child);
            if (crash === "provider-launch") {
              crash = null;
              return Effect.fail(new Spine.BridgecodeRefusal({ reason: "crash" }));
            }
            return Effect.succeed({ childThreadId: child });
          }),
        step: (name) => {
          if (name !== crash) return Effect.void;
          crash = null;
          return Effect.fail(new Spine.BridgecodeRefusal({ reason: "crash" }));
        },
      };
      const dispatch = Spine.makeDispatcher(ports);
      const context = {
        threadId: "root",
        projectRoot: root,
        selection: { instanceId: "test", model: "test-model", effort: undefined },
      };
      const wtDir = NodePath.join(root, "temporary", "demo", "wt");
      NodeFS.mkdirSync(wtDir, { recursive: true });
      const probe = NodePath.join(root, "temporary", "probe-check");
      git("worktree", "add", "-q", "-b", "bc/probe-check", probe);
      const points = ["worktree-add", "intent", "provider-launch", "acknowledged"] as const;
      let seed = 0x12345678;
      const sequence = [0, 1].flatMap((round) => {
        const shuffled = [...points];
        for (let i = shuffled.length - 1; i > 0; i--) {
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
          const j = seed % (i + 1);
          [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
        }
        return shuffled.map((point) => ({ point, key: `${point}-${round}` }));
      });
      for (const { point, key } of sequence) {
        const request = {
          role: "builder-dynamic",
          criteria: [],
          assignment: "test",
          requestKey: key,
          worktree: true,
        };
        if (point === "worktree-add")
          NodeFS.writeFileSync(NodePath.join(root, "temporary", "demo", `crash-${key}`), point);
        else crash = point;
        assert.isTrue(Exit.isFailure(yield* Effect.exit(dispatch(context, request))), point);
        const result = yield* dispatch(context, request);
        const again = yield* dispatch(context, request);
        assert.strictEqual(result.status, "launched", point);
        assert.strictEqual(result.call, again.call, point);
        assert.strictEqual(result.childThreadId, again.childThreadId, point);
        assert.strictEqual(
          [...children.keys()].filter((key) => key === `demo:${result.call}`).length,
          1,
          point,
        );
        assert.isTrue(NodeFS.existsSync(probe), "probe survives");
        assert.notMatch(
          git("branch", "--list", "bc/demo-dead*"),
          /bc\/demo-dead/,
          "orphan branch remains",
        );
        assert.isFalse(
          NodeFS.readdirSync(wtDir).some((name) => name.startsWith("dead")),
          "orphan worktree remains",
        );
      }
      assert.strictEqual(children.size, sequence.length);
      const concurrent = {
        role: "builder-dynamic",
        criteria: [],
        assignment: "test",
        requestKey: "concurrent",
        worktree: true,
      };
      const [first, second] = yield* Effect.all(
        [dispatch(context, concurrent), dispatch(context, concurrent)],
        { concurrency: "unbounded" },
      );
      assert.strictEqual(first.call, second.call);
      assert.strictEqual(first.childThreadId, second.childThreadId);
      assert.strictEqual(children.size, sequence.length + 1);
      NodeFS.mkdirSync(NodePath.join(wtDir, "bad-orphan"));
      const refused = yield* Effect.exit(
        dispatch(context, { ...concurrent, requestKey: "refused" }),
      );
      assert.isTrue(Exit.isFailure(refused));
      assert.strictEqual(children.size, sequence.length + 1);
    } finally {
      NodeFS.rmSync(root, { recursive: true, force: true });
    }
  }),
);
