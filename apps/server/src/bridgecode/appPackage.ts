// oxlint-disable effecttsgo/node-builtin-import -- the bundle is on disk.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

export const APP_PACKAGE_VERSION = "4.6.12";

export function loadAppPackage(dir: string) {
  const metadata = JSON.parse(NodeFS.readFileSync(NodePath.join(dir, "package.json"), "utf8"));
  if (metadata.name !== "@bridgecode/cli" || metadata.version !== APP_PACKAGE_VERSION)
    throw new Error("Expected the bundled @bridgecode/cli " + APP_PACKAGE_VERSION);
  const cli = NodePath.join(dir, "bin", "bridgecode.mjs");
  NodeFS.accessSync(cli);
  return { dir, version: APP_PACKAGE_VERSION, cli };
}

export type AppPackage = ReturnType<typeof loadAppPackage>;
