import * as NodeTest from "node:test";
import * as NodeAssert from "node:assert/strict";
import * as NodeFS from "node:fs";
import * as NodeZlib from "node:zlib";

const root = new URL("../", import.meta.url);
const source = NodeFS.readFileSync(new URL("apps/web/src/bridgecodeMark.ts", root), "utf8");
const rects = [...source.matchAll(/\{ x: (\d+), y: (\d+), width: (\d+), height: (\d+) \}/g)].map(
  (m) => m.slice(1).map(Number),
);
function check(png) {
  const size = png.readUInt32BE(16);
  let pos = 8;
  const data = [];
  while (pos < png.length) {
    const length = png.readUInt32BE(pos),
      type = png.toString("ascii", pos + 4, pos + 8);
    if (type === "IDAT") data.push(png.subarray(pos + 8, pos + 8 + length));
    pos += length + 12;
  }
  const pixels = NodeZlib.inflateSync(Buffer.concat(data));
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const gx = Math.floor((x * 16) / size),
        gy = Math.floor((y * 16) / size);
      const ink = rects.some(
        ([rx, ry, w, h]) => gx >= rx && gx < rx + w && gy >= ry && gy < ry + h,
      );
      const offset = y * (size * 4 + 1) + 1 + x * 4;
      NodeAssert.deepEqual(
        [...pixels.subarray(offset, offset + 4)],
        ink ? [251, 251, 249, 255] : [17, 17, 17, 255],
      );
    }
}
NodeTest.test("G8.C3 every icon file draws the mark white on a black plate", () => {
  for (const file of [
    "favicon-16x16.png",
    "favicon-32x32.png",
    "apple-touch-icon.png",
    "icon-192x192.png",
    "icon-512x512.png",
  ])
    check(NodeFS.readFileSync(new URL(`apps/web/public/${file}`, root)));
  for (const file of [
    "apps/web/public/favicon.ico",
    "assets/prod/t3-black-windows.ico",
    "assets/nightly/nightly-windows.ico",
    "assets/dev/blueprint-windows.ico",
  ]) {
    const ico = NodeFS.readFileSync(new URL(file, root));
    for (let i = 0; i < ico.readUInt16LE(4); i++) {
      const p = 6 + i * 16,
        length = ico.readUInt32LE(p + 8),
        offset = ico.readUInt32LE(p + 12);
      check(ico.subarray(offset, offset + length));
    }
  }
});
