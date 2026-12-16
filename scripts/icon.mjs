// Draws the ra3d icon (browser/icon.svg) as PNG and ICO without an image library.
import { deflateSync, crc32 } from 'node:zlib';

const BOLT = [[37, 8], [16, 36], [29, 36], [26, 56], [48, 27], [34, 27]]; // same points as icon.svg
const GROUND = [0x14, 0x16, 0x1b];
const YELLOW = [0xff, 0xc8, 0x3d];
const SAMPLES = 4; // 4x4 samples per pixel for smooth edges

function inBolt(x, y) {
  let inside = false;
  for (let i = 0, j = BOLT.length - 1; i < BOLT.length; j = i++) {
    const [[xi, yi], [xj, yj]] = [BOLT[i], BOLT[j]];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function inSquare(x, y, r = 14) {
  const dx = Math.max(r - x, x - (64 - r), 0);
  const dy = Math.max(r - y, y - (64 - r), 0);
  return dx * dx + dy * dy <= r * r;
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

export function png(size) {
  const rows = Buffer.alloc(size * (size * 4 + 1));
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let [cover, bolt] = [0, 0];
      for (let s = 0; s < SAMPLES * SAMPLES; s++) {
        const x = ((px + ((s % SAMPLES) + 0.5) / SAMPLES) * 64) / size;
        const y = ((py + (Math.floor(s / SAMPLES) + 0.5) / SAMPLES) * 64) / size;
        if (inSquare(x, y)) cover++;
        if (inBolt(x, y)) bolt++;
      }
      const at = py * (size * 4 + 1) + 1 + px * 4;
      const mix = cover ? bolt / cover : 0;
      for (let c = 0; c < 3; c++) rows[at + c] = Math.round(GROUND[c] * (1 - mix) + YELLOW[c] * mix);
      rows[at + 3] = Math.round((255 * cover) / SAMPLES ** 2);
    }
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head.set([8, 6, 0, 0, 0], 8); // 8 bits per channel, RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** An .ico is a small table of contents followed by ordinary PNG files. */
export function ico(sizes = [16, 24, 32, 48, 64, 128, 256]) {
  const images = sizes.map(png);
  const head = Buffer.alloc(6 + 16 * sizes.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(sizes.length, 4);
  let offset = head.length;
  images.forEach((image, i) => {
    const at = 6 + 16 * i;
    head.set([sizes[i] % 256, sizes[i] % 256], at); // 256 is written as 0
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(image.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += image.length;
  });
  return Buffer.concat([head, ...images]);
}
