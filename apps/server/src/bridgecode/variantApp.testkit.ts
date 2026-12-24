// oxlint-disable effecttsgo/node-builtin-import -- fixtures exercise the real variant app build and CLI.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeChildProcess from "node:child_process";
import * as NodeURL from "node:url";
import * as NodeModule from "node:module";
import { assert } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { buildAppPackageSync } from "./appPackage.ts";
import { makeInstaller, receiptKeys } from "./BridgecodeSpine.ts";

const pinned = NodePath.resolve("../desktop/resources/bridgecode");

/**
 * The app build that installed the user's codex_iteration on 2026-12-05: 4.6.1-app.4 with an edited
 * step-back card, which ccf156d reverted without a new build number. Two payloads share that version.
 */
const VARIANT_APP = "1ada8ee9d8";

export const variantCli = (temp: string) =>
  Effect.promise(async () => {
    const archive = NodeChildProcess.execFileSync(
      "git",
      ["archive", VARIANT_APP, "apps/desktop/resources/bridgecode"],
      { cwd: NodePath.resolve("../.."), maxBuffer: 1 << 30 },
    );
    NodeChildProcess.execFileSync("tar", ["-xf", "-"], { input: archive, cwd: temp });
    const source = NodeChildProcess.execFileSync(
      "git",
      ["show", `${VARIANT_APP}:apps/server/src/bridgecode/appPackage.ts`],
      { encoding: "utf8" },
    );
    const schema = NodeURL.pathToFileURL(
      NodeModule.createRequire(import.meta.url).resolve("effect/Schema"),
    ).href;
    const file = NodePath.join(temp, "variant-appPackage.ts");
    NodeFS.writeFileSync(file, source.replace('"effect/Schema"', `"${schema}"`));
    const overlay = (await import(NodeURL.pathToFileURL(file).href)) as {
      buildAppPackageSync: (input: { packageRoot: string; outDir: string }) => { cli: string };
    };
    return overlay.buildAppPackageSync({
      packageRoot: NodePath.join(temp, "apps/desktop/resources/bridgecode"),
      outDir: NodePath.join(temp, "variant-package"),
    }).cli;
  });

/** A Git project that the variant app build bridgecoded, as the user's codex_iteration was. */
export function variantProject(temp: string, cli: string, name: string): string {
  const root = NodePath.join(temp, name);
  NodeFS.mkdirSync(root);
  const git = (...args: string[]) =>
    NodeChildProcess.execFileSync(
      "git",
      ["-c", "user.name=test", "-c", "user.email=test@localhost", ...args],
      { cwd: root },
    );
  git("init", "-q", "-b", "main");
  git("commit", "-q", "--allow-empty", "-m", "base");
  NodeChildProcess.execFileSync(process.execPath, [
    cli,
    "install",
    "--edition",
    "exp",
    "--extension",
    "cheapgpt:cheap",
    "--no-hooks",
    "--project",
    root,
    "--json",
  ]);
  const meta = JSON.parse(
    NodeFS.readFileSync(NodePath.join(root, ".bridgecode/installation.json"), "utf8"),
  ) as { version: string };
  assert.strictEqual(meta.version, "4.6.1-app.4");
  return root;
}

export const currentInstaller = (temp: string) => {
  const state = NodePath.join(temp, "state");
  const pkg = buildAppPackageSync({ packageRoot: pinned, outDir: NodePath.join(state, "package") });
  return makeInstaller({ package: pkg, publicKeyPem: receiptKeys(state).publicKeyPem });
};
