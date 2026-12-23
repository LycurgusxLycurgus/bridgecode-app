// oxlint-disable effecttsgo/node-builtin-import -- searches the real source tree for the scheme law.
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { codexAuthHandoffUrl, readCodexAuthHandoff } from "./codexAuthHandoff.ts";
import { promptLinkDeepLink } from "./promptLinks.ts";
import { buildPairingAppLink, readPairingAppLink } from "./remote.ts";
import { desktopAppScheme } from "./url.ts";

// Every app link Bridgecode emits names its own scheme, never T3 Code's (which opens T3 Code).
describe("app link scheme", () => {
  it("G8.C1 every app-link builder emits the desktop app's scheme on its channel", () => {
    const pairingUrl = "https://h.example/pair#token=abc";
    const pairing = buildPairingAppLink(pairingUrl);
    expect(new URL(pairing).protocol).toBe(`${desktopAppScheme(false)}:`);
    expect(readPairingAppLink(pairing)).toBe(pairingUrl);

    const handoff = {
      authorizationUrl: `https://auth.openai.com/api/accounts/authorize?redirect_uri=${encodeURIComponent("http://127.0.0.1:1455/auth/callback")}&state=abcdefghijklmnopqr&response_type=code&code_challenge_method=S256&code_challenge=${"a".repeat(43)}&client_id=dynamic_agent_client`,
      returnUrl: `${desktopAppScheme(false)}://app/settings`,
      environmentId: "e",
      instanceId: "codex",
      flowId: "f",
    } as Parameters<typeof codexAuthHandoffUrl>[0];
    for (const development of [false, true]) {
      const link = codexAuthHandoffUrl(handoff, development);
      expect(new URL(link).protocol).toBe(`${desktopAppScheme(development)}:`);
      expect(readCodexAuthHandoff(link, development)).not.toBeNull();
    }

    expect(new URL(promptLinkDeepLink("/new?prompt=hi")).protocol).toBe(
      `${desktopAppScheme(false)}:`,
    );
  });

  it("G8.C1 no non-test source outside the T3 mobile app spells a t3code scheme", () => {
    const forms = [
      "t3code(-dev)?://", // a literal scheme
      "[\"'`]t3code(-dev)?:[\"'`]", // a protocol comparison
      "t3code(-dev)?[\"'`] *[}]://", // a template-built scheme
      "scheme *(:[^=]+)?= *[\"'`]t3code", // a default scheme
    ];
    const sources = ["ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs"].flatMap((extension) => [
      `apps/**/*.${extension}`,
      `packages/**/*.${extension}`,
    ]);
    const outOfScope = [
      "apps/mobile/**",
      "apps/mobile-nitro/**",
      "apps/marketing/**",
      "**/resources/**",
      "**/*.test.*",
    ];
    const search = NodeChildProcess.spawnSync(
      "git",
      [
        "grep",
        "--untracked",
        "-nE",
        ...forms.flatMap((form) => ["-e", form]),
        "--",
        ...sources.map((path) => `:(glob)${path}`),
        ...outOfScope.map((path) => `:(exclude,glob)${path}`),
      ],
      { cwd: NodePath.resolve(import.meta.dirname, "../../.."), encoding: "utf8" },
    );
    expect(search.stdout).toBe("");
    expect(search.status).toBe(1); // 1: searched and found nothing; anything higher: could not search
  });
});
