// oxlint-disable effecttsgo/node-builtin-import -- real shell processes and temporary fixtures.
import { describe, it, expect } from "vite-plus/test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeChildProcess from "node:child_process";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Spine from "./BridgecodeSpine.ts";
import { APP_PACKAGE_VERSION } from "./appPackage.ts";
import { codexThreadRuntimeParams } from "../orchestration-v2/Adapters/CodexAdapter.ts";

const message =
  "Use the app's native delegation: bridgecode_dispatch for engine calls, delegate_task only outside an active task.";
const available = (name: string) =>
  NodeChildProcess.spawnSync("where.exe", [name], { encoding: "utf8" }).status === 0;
const bash = available("bash.exe");
const python = available("python.exe");

describe.skipIf(HostProcess.Platform.defaultValue() !== "win32")("agent shell shims", () => {
  const cases: Array<[string, string, string[], boolean]> = [
    ["bash assignment", "bash", ["-c", "FOO=1 codex"], bash],
    ["bash env", "bash", ["-c", "env codex"], bash],
    ["bash timeout", "bash", ["-c", "timeout 5 codex"], bash],
    [
      "powershell with real ps1 later on PATH",
      "powershell",
      ["-NoProfile", "-Command", "codex; exit $LASTEXITCODE"],
      true,
    ],
    ["cmd", "cmd", ["/d", "/c", "codex"], true],
    ["cmd claude", "cmd", ["/d", "/c", "claude"], true],
    ["bash claude", "bash", ["-c", "claude"], bash],
    ["powershell", "powershell", ["-NoProfile", "-Command", "codex; exit $LASTEXITCODE"], true],
    [
      "Start-Process",
      "powershell",
      [
        "-NoProfile",
        "-Command",
        "$p=Start-Process codex -Wait -PassThru -NoNewWindow; exit $p.ExitCode",
      ],
      true,
    ],
    [
      "Invoke-Expression",
      "powershell",
      ["-NoProfile", "-Command", "Invoke-Expression 'codex'; exit $LASTEXITCODE"],
      true,
    ],
    ["ps1 script", "powershell", ["-NoProfile", "-File", "script.ps1"], true],
    ["sh script", "bash", ["script.sh"], bash],
    ["node shell", process.execPath, ["script.cjs"], true],
    ["python shell", "python", ["script.py"], python],
  ];
  for (const [name, program, args, installed] of cases) {
    it.skipIf(!installed)(`${name}${installed ? "" : " (interpreter unavailable)"}`, () => {
      const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bridge-shims-"));
      try {
        const shim = NodePath.join(dir, "shim"),
          real = NodePath.join(dir, "real"),
          marker = NodePath.join(dir, "marker");
        NodeFS.mkdirSync(shim);
        NodeFS.mkdirSync(real);
        for (const agent of ["codex", "claude"]) {
          NodeFS.writeFileSync(
            NodePath.join(real, `${agent}.ps1`),
            "Set-Content -LiteralPath $env:BRIDGE_MARKER -Value fake; exit 0\n",
          );
          NodeFS.writeFileSync(
            NodePath.join(real, `${agent}.cmd`),
            '@echo fake>"%BRIDGE_MARKER%"\r\n@exit /b 0\r\n',
          );
          NodeFS.writeFileSync(
            NodePath.join(real, agent),
            '#!/bin/sh\necho fake > "$BRIDGE_MARKER"\nexit 0\n',
            { mode: 0o755 },
          );
        }
        NodeFS.writeFileSync(NodePath.join(dir, "script.ps1"), "codex; exit $LASTEXITCODE\n");
        NodeFS.writeFileSync(NodePath.join(dir, "script.sh"), "#!/bin/sh\ncodex\nexit $?\n");
        NodeFS.writeFileSync(
          NodePath.join(dir, "script.cjs"),
          "try { require('child_process').execSync('codex', {stdio:'inherit'}); } catch(e) { process.exit(e.status || 1); }\n",
        );
        NodeFS.writeFileSync(
          NodePath.join(dir, "script.py"),
          "import subprocess, sys\nsys.exit(subprocess.call('codex', shell=True))\n",
        );
        (Spine as typeof Spine & { writeAgentShims?: (dir: string) => void }).writeAgentShims?.(
          shim,
        );
        const result = NodeChildProcess.spawnSync(program, args, {
          cwd: dir,
          env: {
            ...process.env,
            PATH: [shim, real, process.env.PATH].join(NodePath.delimiter),
            BRIDGE_MARKER: marker,
          },
          encoding: "utf8",
          timeout: 15000,
        });
        expect(result.error, name).toBeUndefined();
        expect(result.status, name).not.toBe(0);
        if (name === "powershell with real ps1 later on PATH") expect(result.status).toBe(1);
        expect(result.stderr, name).toContain(message);
        expect(NodeFS.existsSync(marker), name).toBe(false);
      } finally {
        NodeFS.rmSync(dir, { recursive: true, force: true });
      }
    });
  }
});

it.skipIf(HostProcess.Platform.defaultValue() !== "win32")(
  "gives delegate_task children the shim PATH",
  () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bridge-delegate-"));
    try {
      const root = NodePath.join(dir, "project");
      NodeFS.mkdirSync(NodePath.join(root, ".bridgecode"), { recursive: true });
      NodeFS.writeFileSync(NodePath.join(root, ".bridgecode", "installation.json"), "{}");
      Spine.prepareBridgecodeBin(dir);
      const environment = Spine.bridgecodeEnvironment(
        { PATH: "original" },
        {
          threadId: "delegate-child",
          cwd: root,
          delegated: true,
          worktreePath: null,
        },
      );
      expect(environment.PATH?.split(NodePath.delimiter)[0]).toBe(
        NodePath.join(dir, "bridgecode", "bin"),
      );
    } finally {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  },
);

it.skipIf(HostProcess.Platform.defaultValue() !== "win32")(
  "puts the shim in Codex's thread shell, not its provider environment",
  () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bridge-provider-"));
    try {
      const root = NodePath.join(dir, "project"),
        real = NodePath.join(dir, "real");
      NodeFS.mkdirSync(NodePath.join(root, ".bridgecode"), { recursive: true });
      NodeFS.mkdirSync(real);
      NodeFS.writeFileSync(
        NodePath.join(root, ".bridgecode", "installation.json"),
        JSON.stringify({ version: APP_PACKAGE_VERSION }),
      );
      const marker = NodePath.join(dir, "provider-marker");
      NodeFS.writeFileSync(
        NodePath.join(real, "codex.cmd"),
        '@echo real>"%BRIDGE_MARKER%"\r\n@exit /b 0\r\n',
      );
      Spine.prepareBridgecodeBin(dir);
      const environment = {
        ...process.env,
        PATH: `${real}${NodePath.delimiter}${process.env.PATH}`,
        BRIDGE_MARKER: marker,
      };
      const params = codexThreadRuntimeParams({
        backgroundCompaction: false,
        lateBackgroundCompaction: false,
        mcpToolRefresh: false,
        threadId: "provider-root" as never,
        mcpSession: undefined,
        runtimePolicy: { cwd: root } as never,
        shellEnvironment: environment,
      });
      const shellPath = params.config["shell_environment_policy.set.PATH"] as string;
      const shim = NodePath.join(dir, "bridgecode", "bin", "codex.cmd");
      expect(shellPath.split(NodePath.delimiter)[0]).toBe(NodePath.dirname(shim));
      const run = (PATH: string) =>
        NodeChildProcess.spawnSync("cmd", ["/d", "/c", "codex"], {
          env: { ...environment, PATH },
          encoding: "utf8",
        });
      expect(run(environment.PATH).status).toBe(0);
      expect(NodeFS.existsSync(marker)).toBe(true);
      NodeFS.unlinkSync(marker);
      const shell = run(shellPath);
      expect(shell.status).not.toBe(0);
      expect(shell.stderr).toContain(message);
      expect(NodeFS.existsSync(marker)).toBe(false);
    } finally {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  },
);
