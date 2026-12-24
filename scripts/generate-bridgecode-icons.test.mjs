import * as NodeTest from "node:test";
import * as NodeAssert from "node:assert/strict";
import * as NodeFS from "node:fs";
import * as NodeZlib from "node:zlib";

const root = new URL("../", import.meta.url);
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
  const rows = [];
  for (let y = 0; y < size; y++) {
    let row = "";
    for (let x = 0; x < size; x++) {
      const offset = y * (size * 4 + 1) + 1 + x * 4;
      const colour = pixels.subarray(offset, offset + 4).join();
      NodeAssert.ok(colour === "251,251,249,255" || colour === "17,17,17,255", colour);
      row += colour.startsWith("251") ? "#" : ".";
    }
    // Both sides mirror each other, so the mark is centred across the plate.
    NodeAssert.equal([...row].reverse().join(""), row);
    rows.push(row);
  }
  // From the top: an arch, a wider deck, then two pillars under the arch.
  const runs = (row) => [...row.matchAll(/#+/g)].map((run) => run[0].length);
  const inked = rows.filter((row) => row.includes("#"));
  const shapes = inked.filter((row, i) => row !== inked[i - 1]);
  NodeAssert.deepEqual(
    shapes.map((row) => runs(row).length),
    [1, 1, 2],
    `${size} px`,
  );
  const [arch, deck] = shapes.map((row) => runs(row)[0]);
  NodeAssert.ok(arch < deck, `${size} px`);
  NodeAssert.equal(shapes[2].indexOf("#"), shapes[0].indexOf("#"));
  // Margins: the mark takes about two thirds of the width and sits in the middle of the height.
  NodeAssert.ok(deck / size > 0.6 && deck / size < 0.72, `${size} px: ${deck} px wide`);
  const above = rows.indexOf(inked[0]);
  NodeAssert.ok(Math.abs(above - (size - above - inked.length)) <= 1, `${size} px`);
}
NodeTest.test(
  "G8.C3 every icon file draws the mark white and centred, with a margin, on a black plate",
  () => {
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
  },
);
