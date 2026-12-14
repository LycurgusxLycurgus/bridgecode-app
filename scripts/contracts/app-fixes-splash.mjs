// G14.C2 (app-fixes): renders the installed app's own boot splash (server.asar's client index.html,
// before the app's CSS loads) in dark and light, and reads the pixels around and inside the mark.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const repoRoot = NodePath.resolve(import.meta.dirname, "..", "..");
const pnpm = NodePath.join(repoRoot, "node_modules", ".pnpm");
const dir = (re) => NodeFS.readdirSync(pnpm).find((name) => re.test(name));
const { chromium } = await import(
  NodeURL.pathToFileURL(
    NodePath.join(pnpm, dir(/^playwright@\d/u), "node_modules", "playwright", "index.mjs"),
  ).href
);
const asar = await import(
  NodeURL.pathToFileURL(
    NodePath.join(
      pnpm,
      dir(/^@electron\+asar@4/u),
      "node_modules",
      "@electron",
      "asar",
      "lib",
      "asar.js",
    ),
  ).href
);
const archive = NodePath.join(
  process.env.LOCALAPPDATA ?? "",
  "Programs",
  "bridgecode",
  "resources",
  "server.asar",
);
const html = asar
  .extractFile(archive, NodePath.join("apps", "server", "dist", "client", "index.html"))
  .toString("utf8")
  // The splash only: the app's module scripts and stylesheets would replace it.
  .replace(/<script type="module"[^>]*><\/script>/gu, "")
  .replace(/<link rel="stylesheet"[^>]*>/gu, "");
const out = NodePath.join(repoRoot, "temporary", "app-fixes");
NodeFS.mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const hex = ([r, g, b]) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
for (const scheme of ["dark", "light"]) {
  const page = await browser.newPage({
    colorScheme: scheme,
    viewport: { width: 400, height: 300 },
  });
  // The installed client's files, served at an origin so the splash loads what the app loads.
  await page.route("http://app.local/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/") return route.fulfill({ body: html, contentType: "text/html" });
    try {
      const body = asar.extractFile(
        archive,
        NodePath.join("apps", "server", "dist", "client", ...path.split("/").filter(Boolean)),
      );
      return route.fulfill({
        body,
        contentType: path.endsWith(".png")
          ? "image/png"
          : path.endsWith(".svg")
            ? "image/svg+xml"
            : "application/octet-stream",
      });
    } catch {
      return route.fulfill({ status: 404, body: "" });
    }
  });
  await page.goto("http://app.local/");
  await page.waitForLoadState("load");
  const shot = NodePath.join(out, `splash-${scheme}.png`);
  const box = await page.locator("#boot-shell-logo").boundingBox();
  await page.screenshot({ path: shot });
  // Pixels: the page background far from the mark, the ring just outside the mark's box (where a plate
  // would show), the glyph's deck top and a pillar's foot.
  const read = (x, y) =>
    page.evaluate(
      async ([src, x, y]) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        const c = document.createElement("canvas");
        c.width = img.width;
        c.height = img.height;
        const g = c.getContext("2d");
        g.drawImage(img, 0, 0);
        return [...g.getImageData(x, y, 1, 1).data];
      },
      [
        `data:image/png;base64,${NodeFS.readFileSync(shot).toString("base64")}`,
        Math.round(x),
        Math.round(y),
      ],
    );
  const u = box ? box.width / 16 : 0;
  const background = await read(5, 5);
  const ring = box ? await read(box.x + 0.5 * u, box.y + 0.5 * u) : [];
  const ring2 = box ? await read(box.x + box.width - 0.5 * u, box.y + box.height - 0.5 * u) : [];
  const top = box ? await read(box.x + 8 * u, box.y + 3.5 * u) : [];
  const foot = box ? await read(box.x + 4.5 * u, box.y + 14.5 * u) : [];
  console.log(
    `G14.C2 ${scheme}: background ${hex(background)} · box corners ${box ? `${hex(ring)} ${hex(ring2)}` : "no mark"} · glyph deck ${box ? hex(top) : "-"} · pillar foot ${box ? hex(foot) : "-"} · frame ${NodePath.relative(repoRoot, shot)}`,
  );
  await page.close();
}
await browser.close();
