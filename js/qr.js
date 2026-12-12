// Draws QR codes: byte mode, error correction level L, versions 1 to 40 (ISO/IEC 18004).
const ECC_PER_BLOCK = [7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30];
const BLOCKS = [1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25];
const LEVEL_L = 1;
const QUIET = 4;

const MASKS = [
  (x, y) => (x + y) % 2,
  (x, y) => y % 2,
  x => x % 3,
  (x, y) => (x + y) % 3,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2,
  (x, y) => x * y % 2 + x * y % 3,
  (x, y) => (x * y % 2 + x * y % 3) % 2,
  (x, y) => ((x + y) % 2 + x * y % 3) % 2,
];

function totalCodewords(version) {
  let bits = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const align = Math.floor(version / 7) + 2;
    bits -= (25 * align - 10) * align - 55;
    if (version >= 7) bits -= 36;
  }
  return Math.floor(bits / 8);
}

const dataCodewords = version => totalCodewords(version) - ECC_PER_BLOCK[version - 1] * BLOCKS[version - 1];
const lengthBits = version => version < 10 ? 8 : 16;
const capacity = version => Math.floor((dataCodewords(version) * 8 - 4 - lengthBits(version)) / 8);

function multiply(a, b) {
  let product = 0;
  for (let i = 7; i >= 0; i--) {
    product = (product << 1) ^ ((product >>> 7) * 0x11d);
    product ^= ((b >>> i) & 1) * a;
  }
  return product;
}

function generator(degree) {
  const poly = Array(degree).fill(0);
  poly[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) poly[j] = multiply(poly[j], root) ^ (poly[j + 1] || 0);
    root = multiply(root, 2);
  }
  return poly;
}

function errorCorrection(data, poly) {
  const rest = Array(poly.length).fill(0);
  for (const byte of data) {
    const factor = byte ^ rest.shift();
    rest.push(0);
    poly.forEach((c, i) => { rest[i] ^= multiply(c, factor); });
  }
  return rest;
}

function toData(bytes, version) {
  const bits = [];
  const put = (value, length) => { for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1); };
  put(4, 4);
  put(bytes.length, lengthBits(version));
  bytes.forEach(byte => put(byte, 8));
  const size = dataCodewords(version) * 8;
  put(0, Math.min(4, size - bits.length));
  put(0, (8 - bits.length % 8) % 8);
  for (let pad = 0xec; bits.length < size; pad ^= 0xec ^ 0x11) put(pad, 8);
  return Array.from({ length: bits.length / 8 }, (_, i) => parseInt(bits.slice(i * 8, i * 8 + 8).join(''), 2));
}

function interleave(data, version) {
  const blocks = BLOCKS[version - 1], ecc = ECC_PER_BLOCK[version - 1], total = totalCodewords(version);
  const shortBlocks = blocks - total % blocks, shortData = Math.floor(total / blocks) - ecc;
  const poly = generator(ecc);
  let at = 0;
  const parts = Array.from({ length: blocks }, (_, i) => {
    const own = data.slice(at, at += shortData + (i < shortBlocks ? 0 : 1));
    return { own, check: errorCorrection(own, poly) };
  });
  const out = [];
  for (let i = 0; i <= shortData; i++) for (const { own } of parts) if (i < own.length) out.push(own[i]);
  for (let i = 0; i < ecc; i++) for (const { check } of parts) out.push(check[i]);
  return out;
}

function alignmentCentres(version) {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const step = Math.floor((version * 8 + count * 3 + 5) / (count * 4 - 4)) * 2;
  const centres = Array.from({ length: count - 1 }, (_, i) => version * 4 + 10 - i * step);
  return [6, ...centres.reverse()];
}

function emptyGrid(version) {
  const size = version * 4 + 17;
  const dark = Array.from({ length: size }, () => Array(size).fill(false));
  const fixed = Array.from({ length: size }, () => Array(size).fill(false));
  const set = (x, y, on) => { dark[y][x] = !!on; fixed[y][x] = true; };

  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const ring = Math.max(Math.abs(dx), Math.abs(dy)), x = cx + dx, y = cy + dy;
        if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, ring !== 2 && ring !== 4);
      }
    }
  }
  const centres = alignmentCentres(version), last = centres.length - 1;
  centres.forEach((cx, i) => centres.forEach((cy, j) => {
    if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }));
  if (version >= 7) {
    let rest = version;
    for (let i = 0; i < 12; i++) rest = (rest << 1) ^ ((rest >>> 11) * 0x1f25);
    const bits = version << 12 | rest;
    for (let i = 0; i < 18; i++) {
      const a = size - 11 + i % 3, b = Math.floor(i / 3);
      set(a, b, (bits >>> i) & 1);
      set(b, a, (bits >>> i) & 1);
    }
  }
  return { size, dark, fixed, set };
}

function drawFormat({ size, set }, mask) {
  const data = LEVEL_L << 3 | mask;
  let rest = data;
  for (let i = 0; i < 10; i++) rest = (rest << 1) ^ ((rest >>> 9) * 0x537);
  const bits = (data << 10 | rest) ^ 0x5412;
  const bit = i => (bits >>> i) & 1;
  for (let i = 0; i <= 5; i++) set(8, i, bit(i));
  set(8, 7, bit(6));
  set(8, 8, bit(7));
  set(7, 8, bit(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
  set(8, size - 8, true);
}

function drawData({ size, dark, fixed }, codewords) {
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j, y = ((right + 1) & 2) === 0 ? size - 1 - step : step;
        if (fixed[y][x] || i >= codewords.length * 8) continue;
        dark[y][x] = !!((codewords[i >>> 3] >>> (7 - (i & 7))) & 1);
        i++;
      }
    }
  }
}

function penalty(dark) {
  const size = dark.length;
  const lines = [...dark, ...dark.map((_, x) => dark.map(row => row[x]))];
  let score = 0, on = 0;
  for (const line of lines) {
    const text = line.map(Number).join('');
    for (const run of text.match(/0{5,}|1{5,}/g) || []) score += run.length - 2;
    score += 40 * (text.match(/(?=10111010000|00001011101)/g) || []).length;
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      on += dark[y][x];
      if (x && y && dark[y][x] === dark[y - 1][x] && dark[y][x] === dark[y][x - 1] && dark[y][x] === dark[y - 1][x - 1]) score += 3;
    }
  }
  return score + Math.floor(Math.abs(on / (size * size) - 0.5) * 20) * 10;
}

export function qrGrid(text) {
  const bytes = [...new TextEncoder().encode(text)];
  const version = BLOCKS.findIndex((_, i) => capacity(i + 1) >= bytes.length) + 1;
  if (!version) throw new Error('Too long for one QR code');
  const codewords = interleave(toData(bytes, version), version);
  let best;
  MASKS.forEach((mask, id) => {
    const grid = emptyGrid(version);
    drawFormat(grid, id);
    drawData(grid, codewords);
    grid.dark.forEach((row, y) => row.forEach((_, x) => { if (!grid.fixed[y][x] && mask(x, y) === 0) row[x] = !row[x]; }));
    const score = penalty(grid.dark);
    if (!best || score < best.score) best = { score, dark: grid.dark };
  });
  return best.dark;
}

// Always black on white with a quiet border, because scanners struggle with inverted codes.
export function qrSvg(text) {
  const grid = qrGrid(text), size = grid.length + QUIET * 2;
  const path = grid.map((row, y) => row.map((on, x) => on ? `M${x + QUIET} ${y + QUIET}h1v1h-1z` : '').join('')).join('');
  return `<svg viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" aria-hidden="true"><path fill="#fff" d="M0 0h${size}v${size}H0z"/><path fill="#000" d="${path}"/></svg>`;
}
