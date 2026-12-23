// @effect-diagnostics nodeBuiltinImport:off - The launchers are real files resolved by cmd.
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

it.skipIf(HostProcess.Platform.defaultValue() === "win32")(
  "uses a POSIX fallback only when Node is missing and keeps native agent guards first",
  () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "Bridgecode user's project "));
    try {
      NodeFS.mkdirSync(NodePath.join(dir, ".bridgecode"));
      NodeFS.writeFileSync(NodePath.join(dir, ".bridgecode", "installation.json"), "{}");
      Spine.prepareBridgecodeBin(dir);
      const run = (PATH: string, command: string, args: string[] = []) =>
        NodeChildProcess.spawnSync(command, args, {
          cwd: dir,
          env: Spine.bridgecodeEnvironment(
            { PATH },
            { threadId: "path-child", cwd: dir, delegated: true, worktreePath: null },
          ),
          encoding: "utf8",
        });
      for (const agent of ["codex", "claude"]) {
        const result = run("", agent);
        expect(result.status).toBe(1);
        expect(result.stderr).toContain("bridgecode_dispatch");
      }
      const arg = "a b '$HOME' *";
      const result = run("", "node", [
        "-p",
        "process.env.ELECTRON_RUN_AS_NODE + process.argv[1]",
        arg,
      ]);
      expect(result.status).toBe(0);
      expect(result.stdout.trim()).toBe("1" + arg);
      NodeFS.writeFileSync(NodePath.join(dir, "node"), "#!/bin/sh\necho system\n", { mode: 0o755 });
      expect(run(dir, "node").stdout.trim()).toBe("system");
    } finally {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  },
);
