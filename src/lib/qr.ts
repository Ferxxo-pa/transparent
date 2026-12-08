// Local QR encoder (byte mode, error correction M, versions 1–6).
// No network and no extra package. Quiet zone is added by the caller.

const ECC_M = 0b00;

// data codewords per block in group 1, block count, ec codewords per block.
// Versions 1–6 at level M use a single group.
const VERSIONS: { data: number; blocks: number; ec: number; align: number[] }[] = [
  { data: 16, blocks: 1, ec: 10, align: [] },
  { data: 28, blocks: 1, ec: 16, align: [6, 18] },
  { data: 44, blocks: 1, ec: 26, align: [6, 22] },
  { data: 32, blocks: 2, ec: 18, align: [6, 26] },
  { data: 43, blocks: 2, ec: 22, align: [6, 30] },
  { data: 27, blocks: 4, ec: 16, align: [6, 34] },
];

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
})();

function mul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return EXP[LOG[a] + LOG[b]];
}

function rsGenerator(ec: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < ec; i++) {
    const next = new Uint8Array(poly.length + 1);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= mul(poly[j], EXP[i]);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data: Uint8Array, ec: number): Uint8Array {
  const gen = rsGenerator(ec);
  const res = new Uint8Array(data.length + ec);
  res.set(data);
  for (let i = 0; i < data.length; i++) {
    const factor = res[i];
    if (factor === 0) continue;
    for (let j = 0; j < gen.length; j++) {
      res[i + j] ^= mul(gen[j], factor);
    }
  }
  return res.slice(data.length);
}

function pickVersion(len: number): number {
  for (let v = 0; v < VERSIONS.length; v++) {
    const spec = VERSIONS[v];
    const capacity = spec.data * spec.blocks;
    // 4 mode bits + 8 count bits, then the bytes. Byte mode count is 8 bits for v1–9.
    if (capacity * 8 >= 4 + 8 + len * 8) return v + 1;
  }
  throw new Error('link is too long for a local qr code');
}

function dataCodewords(text: string, version: number): Uint8Array {
  const spec = VERSIONS[version - 1];
  const total = spec.data * spec.blocks;
  const bytes = new TextEncoder().encode(text);
  const bits: number[] = [];
  const push = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  push(0b0100, 4);
  push(bytes.length, 8);
  for (const b of bytes) push(b, 8);
  const capacity = total * 8;
  const terminator = Math.min(4, capacity - bits.length);
  for (let i = 0; i < terminator; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const out = new Uint8Array(total);
  for (let i = 0; i < bits.length / 8 && i < total; i++) {
    let byte = 0;
    for (let b = 0; b < 8; b++) byte = (byte << 1) | bits[i * 8 + b];
    out[i] = byte;
  }
  const pads = [0xec, 0x11];
  for (let i = bits.length / 8; i < total; i++) out[i] = pads[(i - bits.length / 8) & 1];
  return out;
}

function interleave(data: Uint8Array, version: number): Uint8Array {
  const spec = VERSIONS[version - 1];
  const blocks: Uint8Array[] = [];
  const ecs: Uint8Array[] = [];
  for (let i = 0; i < spec.blocks; i++) {
    const block = data.slice(i * spec.data, (i + 1) * spec.data);
    blocks.push(block);
    ecs.push(rsRemainder(block, spec.ec));
  }
  const out: number[] = [];
  for (let i = 0; i < spec.data; i++) {
    for (const block of blocks) out.push(block[i]);
  }
  for (let i = 0; i < spec.ec; i++) {
    for (const block of ecs) out.push(block[i]);
  }
  return Uint8Array.from(out);
}

function sizeOf(version: number): number {
  return 17 + 4 * version;
}

type Grid = { dark: boolean[][]; func: boolean[][] };

function makeGrid(version: number): Grid {
  const n = sizeOf(version);
  const dark = Array.from({ length: n }, () => Array(n).fill(false));
  const func = Array.from({ length: n }, () => Array(n).fill(false));
  const set = (x: number, y: number, on: boolean) => {
    if (x < 0 || y < 0 || x >= n || y >= n) return;
    dark[y][x] = on;
    func[y][x] = true;
  };
  const finder = (x: number, y: number) => {
    for (let dy = -1; dy <= 7; dy++) {
      for (let dx = -1; dx <= 7; dx++) {
        const ax = x + dx;
        const ay = y + dy;
        const on = dx >= 0 && dx <= 6 && dy >= 0 && dy <= 6
          && (dx === 0 || dx === 6 || dy === 0 || dy === 6 || (dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4));
        set(ax, ay, on);
      }
    }
  };
  finder(0, 0);
  finder(n - 7, 0);
  finder(0, n - 7);
  for (let i = 0; i < n; i++) {
    if (!func[i][6]) set(6, i, i % 2 === 0);
    if (!func[6][i]) set(i, 6, i % 2 === 0);
  }
  const align = VERSIONS[version - 1].align;
  for (const y of align) {
    for (const x of align) {
      const nearFinder = (x < 9 && y < 9) || (x > n - 10 && y < 9) || (x < 9 && y > n - 10);
      if (nearFinder) continue;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const on = Math.max(Math.abs(dx), Math.abs(dy)) !== 1;
          set(x + dx, y + dy, on);
        }
      }
    }
  }
  set(8, 4 * version + 9, true); // dark module
  // Reserve format strips.
  for (let i = 0; i < 9; i++) {
    if (!func[8][i]) set(i, 8, false);
    if (!func[i][8]) set(8, i, false);
  }
  for (let i = 0; i < 8; i++) {
    if (!func[8][n - 1 - i]) set(n - 1 - i, 8, false);
    if (!func[n - 1 - i][8]) set(8, n - 1 - i, false);
  }
  return { dark, func };
}

function placeData(grid: Grid, bits: number[]): number {
  const n = grid.dark.length;
  let bit = 0;
  let upward = true;
  for (let col = n - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let i = 0; i < n; i++) {
      const y = upward ? n - 1 - i : i;
      for (const x of [col, col - 1]) {
        if (grid.func[y][x]) continue;
        grid.dark[y][x] = bit < bits.length ? bits[bit] === 1 : false;
        bit++;
      }
    }
    upward = !upward;
  }
  return bit;
}

function maskOf(mask: number, x: number, y: number): boolean {
  switch (mask) {
    case 0: return (x + y) % 2 === 0;
    case 1: return y % 2 === 0;
    case 2: return x % 3 === 0;
    case 3: return (x + y) % 3 === 0;
    case 4: return (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0;
    case 5: return ((x * y) % 2) + ((x * y) % 3) === 0;
    case 6: return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
    default: return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
  }
}

function applyMask(grid: Grid, mask: number): boolean[][] {
  return grid.dark.map((row, y) => row.map((on, x) => (grid.func[y][x] ? on : on !== maskOf(mask, x, y))));
}

function penalty(matrix: boolean[][]): number {
  const n = matrix.length;
  let score = 0;
  const run = (get: (i: number) => boolean) => {
    let count = 1;
    let prev = get(0);
    for (let i = 1; i < n; i++) {
      const on = get(i);
      if (on === prev) count++;
      else {
        if (count >= 5) score += 3 + (count - 5);
        count = 1;
        prev = on;
      }
    }
    if (count >= 5) score += 3 + (count - 5);
  };
  for (let y = 0; y < n; y++) run((x) => matrix[y][x]);
  for (let x = 0; x < n; x++) run((y) => matrix[y][x]);
  for (let y = 0; y < n - 1; y++) {
    for (let x = 0; x < n - 1; x++) {
      const v = matrix[y][x];
      if (v === matrix[y][x + 1] && v === matrix[y + 1][x] && v === matrix[y + 1][x + 1]) score += 3;
    }
  }
  const pat = (line: boolean[]) => {
    for (let i = 0; i <= line.length - 7; i++) {
      const a = line.slice(i, i + 7).map((b) => (b ? 1 : 0)).join('');
      if (a === '1011101') {
        const left = i >= 4 && line.slice(i - 4, i).every((b) => !b);
        const right = i + 11 <= line.length && line.slice(i + 7, i + 11).every((b) => !b);
        if (left || right) score += 40;
      }
    }
  };
  for (let y = 0; y < n; y++) pat(matrix[y]);
  for (let x = 0; x < n; x++) pat(matrix.map((row) => row[x]));
  const dark = matrix.reduce((sum, row) => sum + row.filter(Boolean).length, 0);
  const percent = (dark * 100) / (n * n);
  score += Math.floor(Math.abs(percent - 50) / 5) * 10;
  return score;
}

function bitLength(n: number): number {
  return n === 0 ? 0 : Math.floor(Math.log2(n)) + 1;
}

function formatBits(mask: number): number {
  const data = (ECC_M << 3) | mask;
  let d = data << 10;
  const G15 = 0x537;
  const gLen = bitLength(G15);
  while (bitLength(d) - gLen >= 0) {
    d ^= G15 << (bitLength(d) - gLen);
  }
  return ((data << 10) | d) ^ 0x5412;
}

function drawFormat(matrix: boolean[][], bits: number) {
  const n = matrix.length;
  for (let i = 0; i < 15; i++) {
    const on = ((bits >>> i) & 1) === 1;
    if (i < 6) matrix[i][8] = on;
    else if (i < 8) matrix[i + 1][8] = on;
    else matrix[n - 15 + i][8] = on;

    if (i < 8) matrix[8][n - i - 1] = on;
    else if (i < 9) matrix[8][15 - i] = on;
    else matrix[8][15 - i - 1] = on;
  }
  matrix[n - 8][8] = true;
}

function codewordBits(words: Uint8Array): number[] {
  const bits: number[] = [];
  for (const word of words) {
    for (let i = 7; i >= 0; i--) bits.push((word >>> i) & 1);
  }
  return bits;
}

/** Interleaved data and error-correction bytes. Exported for tests. */
export function qrPayload(text: string): number[] {
  const version = pickVersion(new TextEncoder().encode(text).length);
  return Array.from(interleave(dataCodewords(text, version), version));
}

/** Dark modules, row-major, without a quiet zone. */
export function qrMatrix(text: string, onlyMask?: number): boolean[][] {
  const version = pickVersion(new TextEncoder().encode(text).length);
  const data = dataCodewords(text, version);
  const words = interleave(data, version);
  const grid = makeGrid(version);
  const placed = placeData(grid, codewordBits(words));
  if (placed !== codewordBits(words).length && placed < codewordBits(words).length) {
    throw new Error(`qr placed ${placed} of ${codewordBits(words).length}`);
  }
  let best: boolean[][] | null = null;
  let bestScore = Infinity;
  let bestMask = 0;
  const masks = onlyMask === undefined ? [0, 1, 2, 3, 4, 5, 6, 7] : [onlyMask];
  for (const mask of masks) {
    const masked = applyMask(grid, mask);
    drawFormat(masked, formatBits(mask));
    const score = penalty(masked);
    if (score < bestScore) {
      bestScore = score;
      best = masked;
      bestMask = mask;
    }
  }
  if (!best) throw new Error('qr mask failed');
  drawFormat(best, formatBits(bestMask));
  return best;
}
