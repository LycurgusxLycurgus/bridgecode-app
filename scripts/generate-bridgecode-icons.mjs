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
/** How much of the plate's width the mark takes; the rest is its margin. */
const SHARE = Number(process.env.BRIDGECODE_ICON_SHARE ?? 0.66);
const left = Math.min(...rects.map(([x]) => x)),
  right = Math.max(...rects.map(([x, , w]) => x + w)),
  top = Math.min(...rects.map(([, y]) => y)),
  bottom = Math.max(...rects.map(([, y, , h]) => y + h));
/** The mark centred on a plate, every edge on a whole pixel and both sides mirrored. */
function placed(size) {
  const unit = (SHARE * size) / (right - left);
  const middle = (left + right) / 2;
  const x = (v) => size / 2 + Math.sign(v - middle) * Math.round(Math.abs(v - middle) * unit);
  const start = Math.round((size - Math.round((bottom - top) * unit)) / 2);
  const y = (v) => start + Math.round((v - top) * unit);
  return rects.map(([rx, ry, w, h]) => [x(rx), y(ry), x(rx + w), y(ry + h)]);
}
function png(size) {
  const ink = placed(size);
  const rows = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const inked = ink.some(([x0, y0, x1, y1]) => x >= x0 && x < x1 && y >= y0 && y < y1);
      const offset = y * (size * 4 + 1) + 1 + x * 4;
      rows.set(inked ? [251, 251, 249, 255] : [17, 17, 17, 255], offset); // white mark on a black plate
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
  const sizes = [16, 24, 32, 48, 64, 128, 256],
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
