// @effect-diagnostics nodeBuiltinImport:off - real local script fixtures.
import { describe, it, expect } from "vite-plus/test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { agentShellRefusal } from "./BridgecodeSpine.ts";

it("RT4 program source is not read as shell text: the 4.6.7 engine's own commands pass, launches in scripts stay refused", () => {
  const cwd = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bridge-guard-"));
  try {
    const engine = NodePath.join(cwd, ".bridgecode", "engine");
    NodeFS.mkdirSync(engine, { recursive: true });
    NodeFS.writeFileSync(
      NodePath.join(engine, "engine.mjs"),
      "function edition(m) { return `${m.edition === 'exp' ? 'fusion' : m.edition || 'codex'} edition`; }",
    );
    NodeFS.writeFileSync(NodePath.join(cwd, "run.sh"), "codex exec x");
    NodeFS.writeFileSync(
      NodePath.join(cwd, "spawn.mjs"),
      "import { spawn } from 'node:child_process'; spawn('claude', ['-p']);",
    );
    for (const command of [
      "node .bridgecode/engine/engine.mjs status",
      'node .bridgecode/engine/engine.mjs answer --q 1 yes --quote "yes"',
      "node .bridgecode/engine/engine.mjs ratchet",
    ])
      expect(agentShellRefusal(command, cwd), command).toBeNull();
    for (const command of [
      "bash run.sh",
      "node spawn.mjs",
      "node .bridgecode/engine/engine.mjs call builder-dynamic",
    ])
      expect(agentShellRefusal(command, cwd), command).toContain("bridgecode_dispatch");
  } finally {
    NodeFS.rmSync(cwd, { recursive: true, force: true });
  }
});

describe("Bridgecode shell launch guard", () => {
  it("refuses agent launches and permits the engine's real run and ordinary commands", () => {
    const cwd = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bridge-guard-"));
    try {
      NodeFS.writeFileSync(
        NodePath.join(cwd, "script.mjs"),
        "import { spawn } from 'node:child_process'; spawn('codex', ['exec']);",
      );
      const refused = [
        "codex exec x",
        "claude -p x",
        "C:\\tools\\codex.exe exec x",
        "npx @openai/codex exec x",
        "npx @anthropic-ai/claude-code -p x",
        "cmd /c codex exec x",
        'powershell -c "claude -p x"',
        "pwsh -c codex",
        "bash -c 'codex exec x'",
        "node -e \"require('child_process').spawn('codex',['exec'])\"",
        "node script.mjs",
      ];
      for (const command of refused) {
        expect(agentShellRefusal(command, cwd), command).toContain("bridgecode_dispatch");
        expect(agentShellRefusal(command, cwd), command).toContain("delegate_task");
      }
      for (const command of [
        "node .bridgecode/engine/engine.mjs status",
        "git status",
        "node .bridgecode/engine/engine.mjs run --e2e -- vp run test:e2e",
        "echo codex is a word",
        "grep -r claude src",
      ])
        expect(agentShellRefusal(command, cwd), command).toBeNull();
    } finally {
      NodeFS.rmSync(cwd, { recursive: true, force: true });
    }
  });
});

it("refuses agent launches in an engine real run", () => {
  for (const command of [
    'node .bridgecode/engine/engine.mjs run --e2e -- codex exec "review the diff"',
    "node .bridgecode/engine/engine.mjs run --e2e -- npx @anthropic-ai/claude-code -p x",
  ])
    expect(agentShellRefusal(command, process.cwd())).toContain("delegate_task");
});

describe("additional shell launch forms", () => {
  const cases = [
    ["codex.ps1 exec hi", true],
    ["& $env:APPDATA\\npm\\codex.ps1 exec hi", true],
    ["powershell -File s.ps1", true],
    ["& C:\\tools\\codex.ps1 exec hi", true],
    ["Start-Process codex.ps1", true],
    ["claude.exe", true],
    ["npx codex exec hi", true],
    ["npm exec codex", true],
    ["npm x @openai/codex exec hi", true],
    ["npm exec --package=@openai/codex -- codex exec hi", true],
    ["npx --yes --package=@anthropic-ai/claude-code claude -p hi", true],
    ["pnpm exec codex", true],
    ["git log --grep codex.ps1", false],
    ["npx -y @openai/codex@latest exec x", true],
    ["npm exec --yes @openai/codex@1.0", true],
    ["bunx @anthropic-ai/claude-code@latest", true],
    ["yarn dlx @openai/codex@latest", true],
    ["node .bridgecode/engine/engine.mjs --task t call reviewer", true],
    ["rg codex", false],
    ["npx -y @openai/codex exec x", true],
    ["npx --yes @anthropic-ai/claude-code -p x", true],
    ["pnpm dlx --yes @openai/codex exec x", true],
    ['& "C:\\Program Files\\OpenAI\\codex.exe" exec x', true],
    ['call "C:\\Program Files\\Claude\\claude.exe" -p x', true],
    ...["python", "ruby", "deno", "node", "bash", "pwsh"].map(
      (interpreter) => [`${interpreter} launch.py`, true] as const,
    ),
    ["node .bridgecode/engine/engine.mjs call reviewer", true],
    ['node ".bridgecode/engine/engine.mjs" call reviewer', true],
    ["node .bridgecode\\engine\\engine.mjs call reviewer", true],
    ["cd x && node .bridgecode/engine/engine.mjs call reviewer", true],
    ["git log --grep codex", false],
    ["cat launch.py", false],
    ["node .bridgecode/engine/engine.mjs status", false],
  ] as const;
  it.each(cases)("checks %s", (command, refused) => {
    const cwd = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bridge-guard-"));
    try {
      NodeFS.writeFileSync(
        NodePath.join(cwd, "launch.py"),
        'subprocess.run(["codex", "exec", "x"])',
      );
      NodeFS.writeFileSync(NodePath.join(cwd, "s.ps1"), "codex.ps1 exec hi\n");
      const result = agentShellRefusal(command, cwd);
      if (refused) expect(result).toContain("bridgecode_dispatch");
      else expect(result).toBeNull();
    } finally {
      NodeFS.rmSync(cwd, { recursive: true, force: true });
    }
  });
});
