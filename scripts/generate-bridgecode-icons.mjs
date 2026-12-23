import * as NodeFS from "node:fs";
import * as NodeZlib from "node:zlib";

const source = NodeFS.readFileSync(
  new URL("../apps/web/src/bridgecodeMark.ts", import.meta.url),
  "utf8",
);
const rects = [...source.matchAll(/\{ x: (\d+), y: (\d+), width: (\d+), height: (\d+) \}/g)].map(
  (m) => m.slice(1).map(Number),
);
if (rects.length !== 4) throw new Error("Invalid Bridgecode mark");
const crc = (data) => {
  let c = 0xffffffff;
  for (const byte of data) {
    c ^= byte;
    for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const name = Buffer.from(type),
    length = Buffer.alloc(4),
    sum = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  sum.writeUInt32BE(crc(Buffer.concat([name, data])));
  return Buffer.concat([length, name, data, sum]);
};
// The macOS 1024 pt canvas has an inset 824 pt continuous-corner plate.
// Keep the bridge on a 48 pt grid, with room for its feet above the lower corners.
function macPixel(x, y, ink) {
  const edge = (Math.abs(x + 0.5 - 512) ** 5 + Math.abs(y + 0.5 - 512) ** 5) ** 0.2 - 412;
  const opacity = Math.max(0, Math.min(1, 0.5 - edge));
  const shade = Math.round(
    14 + (23 * (924 - y)) / 824 + 32 * Math.max(0, 1 - Math.abs(edge + 2) / 2),
  );
  return ink ? [251, 251, 249, 255] : [shade, shade, shade, Math.round(255 * opacity)];
}
function png(size, mac = false) {
  const rows = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const gx = mac ? Math.floor((x - 128) / 48) : Math.floor((x * 16) / size),
        gy = mac ? Math.floor((y - 104) / 48) : Math.floor((y * 16) / size);
      const ink = rects.some(
        ([rx, ry, w, h]) => gx >= rx && gx < rx + w && gy >= ry && gy < ry + h,
      );
      const offset = y * (size * 4 + 1) + 1 + x * 4;
      rows.set(mac ? macPixel(x, y, ink) : ink ? [251, 251, 249, 255] : [17, 17, 17, 255], offset); // white mark on a black plate
    }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    chunk("IDAT", NodeZlib.deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
function ico() {
  const sizes = [16, 32, 48, 64, 128, 256],
    images = sizes.map((size) => png(size));
  const header = Buffer.alloc(6 + sizes.length * 16);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  let offset = header.length;
  sizes.forEach((size, i) => {
    const p = 6 + i * 16;
    header[p] = size === 256 ? 0 : size;
    header[p + 1] = header[p];
    header.writeUInt16LE(1, p + 4);
    header.writeUInt16LE(32, p + 6);
    header.writeUInt32LE(images[i].length, p + 8);
    header.writeUInt32LE(offset, p + 12);
    offset += images[i].length;
  });
  return Buffer.concat([header, ...images]);
}
for (const [file, size] of Object.entries({
  "favicon-16x16.png": 16,
  "favicon-32x32.png": 32,
  "apple-touch-icon.png": 180,
  "icon-192x192.png": 192,
  "icon-512x512.png": 512,
}))
  NodeFS.writeFileSync(new URL(`../apps/web/public/${file}`, import.meta.url), png(size));
NodeFS.writeFileSync(new URL("../apps/web/public/favicon.ico", import.meta.url), ico());
for (const path of [
  "assets/prod/t3-black-windows.ico",
  "assets/nightly/nightly-windows.ico",
  "assets/dev/blueprint-windows.ico",
])
  NodeFS.writeFileSync(new URL(`../${path}`, import.meta.url), ico());

const macIcon = png(1024, true);
for (const path of [
  "assets/prod/black-macos-1024.png",
  "assets/nightly/nightly-macos-1024.png",
  "assets/dev/blueprint-macos-1024.png",
])
  NodeFS.writeFileSync(new URL(`../${path}`, import.meta.url), macIcon);
