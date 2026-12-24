import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeCrypto from "node:crypto";
import * as NodeTest from "node:test";
import * as NodeAssert from "node:assert/strict";

const root = NodePath.resolve(process.env.BRIDGECODE_SCAN_ROOT ?? ".");
const read = (file) => NodeFS.readFileSync(NodePath.join(root, file), "utf8");
const sha = (file) =>
  NodeCrypto.createHash("sha256")
    .update(NodeFS.readFileSync(NodePath.join(root, file)))
    .digest("hex");
const images = {
  "apps/web/public/favicon.ico": "752cad28320ecf087f87c31fcc0b2aa7bf395bee869bf79a50626244a74b78bc",
  "apps/web/public/favicon-16x16.png":
    "82fa74c224ea472ab00454bd847289acf7050125538dd83fe060565a13ec3633",
  "apps/web/public/favicon-32x32.png":
    "889aee16a7dc8fac1c89cbf58a4ae0d759cff47dc3a522eed06cc2eddfed9171",
  "apps/web/public/apple-touch-icon.png":
    "673fca61b64c9c40ad21fde3905fb69abaa4812aac1e861fb23e0fbcbce7f83f",
  "apps/web/public/icon-192x192.png":
    "54a2a39ced518b522d705ef4a1e60a5fdaaeb929b719eb213121652b82051229",
  "apps/web/public/icon-512x512.png":
    "56d182cb572a70b9ffa482d05351f7c185c4698ceedb955bb10dedaf1f35e2f7",
  "assets/prod/t3-black-windows.ico":
    "752cad28320ecf087f87c31fcc0b2aa7bf395bee869bf79a50626244a74b78bc",
  "assets/nightly/nightly-windows.ico":
    "752cad28320ecf087f87c31fcc0b2aa7bf395bee869bf79a50626244a74b78bc",
  "assets/dev/blueprint-windows.ico":
    "752cad28320ecf087f87c31fcc0b2aa7bf395bee869bf79a50626244a74b78bc",
};
const desktop = [
  "apps/desktop/src/app/DesktopEnvironment.ts",
  "apps/desktop/src/app/DesktopAppIdentity.ts",
  "apps/desktop/src/window/DesktopWindow.ts",
  "apps/desktop/src/window/DesktopApplicationMenu.ts",
  "apps/desktop/src/app/DesktopApp.ts",
  "apps/desktop/src/app/DesktopStartupRecovery.ts",
  "apps/desktop/src/app/DesktopAppActivationBroker.ts",
  "apps/desktop/src/app/DesktopCliShim.ts",
  "apps/desktop/resources/installer.nsh",
  "scripts/build-desktop-artifact.ts",
];
export const inputs = [
  "apps/web/gt.config.json",
  "apps/desktop/gt.config.json",
  "apps/web/index.html",
  "apps/desktop/package.json",
  "scripts/lib/brand-assets.ts",
  "apps/web/src/components/T3Wordmark.tsx",
  "apps/web/src/components/T3AppIcon.tsx",
  ...desktop,
  ...Object.keys(images),
];
for (const app of ["web", "desktop"]) {
  const c = JSON.parse(read(`apps/${app}/gt.config.json`));
  for (const locale of [c.defaultLocale, ...c.locales])
    inputs.push(`apps/${app}/src/i18n/translations/${locale}.json`);
}
const servicePattern = /\bt3 connect link\b|T3[ -]Connect|T3[ -]Chat/gi;
const appPattern = /\bT3(?:[ -]?Code)?\b/;
function textValues(value) {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(textValues);
  if (value && typeof value === "object")
    return Object.entries(value)
      .filter(([key]) => !["t", "k", "v"].includes(key))
      .flatMap(([, item]) => textValues(item));
  return [];
}
NodeTest.test("catalogue and desktop identity scan", () => {
  const hits = [];
  const hide = new Set();
  function check(value, origin) {
    for (const name of value.match(servicePattern) ?? [])
      hide.add(
        name.toLowerCase().replace("t3-connect", "t3 connect").replace("t3-chat", "t3 chat"),
      );
    const remaining = value.replace(servicePattern, "").replace(/\bT3[ -]team(?:et|en)?\b/gi, "");
    if (appPattern.test(remaining)) hits.push(`${origin}: ${value}`);
  }
  for (const app of ["web", "desktop"]) {
    const cfg = JSON.parse(read(`apps/${app}/gt.config.json`));
    for (const locale of [cfg.defaultLocale, ...cfg.locales]) {
      const file = `apps/${app}/src/i18n/translations/${locale}.json`;
      for (const [key, value] of Object.entries(JSON.parse(read(file))))
        for (const text of textValues(value)) check(text, `${file}:${key}`);
    }
  }
  check(JSON.parse(read("apps/desktop/package.json")).productName, "desktop productName");
  for (const line of read("apps/web/index.html").split(/\r?\n/))
    if (/<title>|aria-label=|alt=/.test(line)) check(line, "web entry");
  for (const file of desktop)
    for (const line of read(file).split(/\r?\n/)) {
      if (
        /\b(?:title|label|message|detail|productName|shortcutName|APP_BASE_NAME|MOVED)\s*[:=]|\b(?:MessageBox|DetailPrint|StrCpy \$app(?:Running|Closing|CannotBeClosed)Message)\b/.test(
          line,
        ) &&
        !/^\s*(?:\/\/|\*)/.test(line)
      )
        check(line, file);
    }
  for (const [file, expected] of Object.entries(images))
    if (sha(file) !== expected)
      hits.push(`${file}: image does not match the generated Bridgecode mark`);
  for (const file of [
    "apps/web/src/components/T3Wordmark.tsx",
    "apps/web/src/components/T3AppIcon.tsx",
  ])
    if (!read(file).includes("BridgecodeMark")) hits.push(`${file}: old in-app artwork`);
  const overrides = read("scripts/lib/brand-assets.ts");
  if (!overrides.includes("apps/web/public/favicon.ico"))
    hits.push("web asset overrides do not use generated icons");
  console.log("T3-service hide list: " + [...hide].sort().join(", "));
  console.log("Product-name and image hits:\n" + hits.join("\n"));
  NodeAssert.deepEqual(hits, []);
});
