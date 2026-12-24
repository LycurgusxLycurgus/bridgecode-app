// oxlint-disable effecttsgo/node-builtin-import -- The launchers are real files resolved by cmd.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { expect, it } from "vite-plus/test";
import * as Spine from "./BridgecodeSpine.ts";

// G17.C3: an agent's `node` is the machine's own Node whenever one is on its PATH; the app's launcher
// is only the fallback; the refusals of `codex` and `claude` still come first. A Codex sandbox could
// not run the launcher (the app's install folder is unreadable there) while it shadowed a real Node.
const where = (PATH: string, name: string) =>
  NodeChildProcess.spawnSync("cmd.exe", ["/d", "/c", "where", name], {
    env: { SystemRoot: process.env.SystemRoot, PATHEXT: process.env.PATHEXT, PATH },
    encoding: "utf8",
    windowsHide: true,
  })
    .stdout.split(/\r?\n/u)
    .filter(Boolean);

it.skipIf(HostProcess.Platform.defaultValue() !== "win32")(
  "G17.C3 node resolves to the machine's Node first and to the app's launcher only without one; codex and claude refusals stay first",
  () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bridge-path-"));
    try {
      const root = NodePath.join(dir, "project");
      NodeFS.mkdirSync(NodePath.join(root, ".bridgecode"), { recursive: true });
      NodeFS.writeFileSync(NodePath.join(root, ".bridgecode", "installation.json"), "{}");
      // A launcher an earlier build left among the refusals is removed.
      const bin = NodePath.join(dir, "bridgecode", "bin");
      NodeFS.mkdirSync(bin, { recursive: true });
      NodeFS.writeFileSync(NodePath.join(bin, "node.cmd"), "@exit /b 9\r\n");
      Spine.prepareBridgecodeBin(dir);
      const system32 = NodePath.join(process.env.SystemRoot ?? "C:\\Windows", "System32");
      const realNode = NodePath.dirname(process.execPath);
      const pathFor = (machine: string) =>
        Spine.bridgecodeEnvironment(
          { PATH: machine },
          { threadId: "path-child", cwd: root, delegated: true, worktreePath: null },
        ).PATH!;
      const withNode = pathFor(`${realNode}${NodePath.delimiter}${system32}`);
      expect(withNode.split(NodePath.delimiter)[0]).toBe(bin);
      expect(where(withNode, "node")[0]!.toLowerCase()).toBe(process.execPath.toLowerCase());
      expect(NodePath.dirname(where(withNode, "codex")[0]!)).toBe(bin);
      expect(NodePath.dirname(where(withNode, "claude")[0]!)).toBe(bin);
      const fallback = where(pathFor(system32), "node");
      expect(fallback[0]).toBe(NodePath.join(dir, "bridgecode", "node", "node.cmd"));
      expect(NodeFS.existsSync(NodePath.join(bin, "node.cmd"))).toBe(false);
    } finally {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  },
);
