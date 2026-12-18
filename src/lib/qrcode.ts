/**
 * Minimal, dependency-free QR Code encoder (byte mode, selectable ECC level).
 *
 * Implements the parts of ISO/IEC 18004 needed to encode a short UTF-8 URL:
 *   - byte-mode segment with a character-count header
 *   - Reed–Solomon error correction over GF(2^8)
 *   - function patterns (finder / separator / timing / alignment / dark module)
 *   - format + version information with BCH checksums
 *   - 8 data masks with the standard penalty scoring to pick the best one
 *
 * Algorithm follows the well-known Nayuki qrcodegen reference implementation
 * (MIT). Output is a boolean matrix (true = dark) for callers to paint on a
 * canvas; a quiet zone is NOT included and must be added by the painter.
 *
 * Pure functions, no imports, no global mutable state.
 */

type EccLevel = "L" | "M" | "Q" | "H";

/** Error-correction codewords per block, indexed [level][version 1..40]; index 0 unused. */
const ECC_CODEWORDS_PER_BLOCK: Record<EccLevel, number[]> = {
  L: [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  M: [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
  Q: [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  H: [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
};

/** Number of error-correction blocks, indexed [level][version 1..40]; index 0 unused. */
const NUM_ERROR_CORRECTION_BLOCKS: Record<EccLevel, number[]> = {
  L: [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
  M: [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
  Q: [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
  H: [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
};

const PENALTY_N1 = 3;
const PENALTY_N2 = 3;
const PENALTY_N3 = 40;
const PENALTY_N4 = 10;

export interface QrMatrix {
  /** Side length in modules (quiet zone NOT included). */
  size: number;
  /** Row-major modules; true = dark. */
  modules: boolean[];
  version: number;
  ecc: EccLevel;
}

// ---- bit buffer -----------------------------------------------------------

function appendBits(value: number, length: number, out: number[]): void {
  for (let i = length - 1; i >= 0; i--) out.push((value >>> i) & 1);
}

function byteCountBits(ver: number): number {
  if (ver <= 9) return 8;
  return 16;
}

function utf8Bytes(text: string): number[] {
  const bytes: number[] = [];
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (cp <= 0x7f) bytes.push(cp);
    else if (cp <= 0x7ff) bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    else if (cp <= 0xffff) bytes.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    else bytes.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
  }
  return bytes;
}

function numRawDataModules(ver: number): number {
  let result = (16 * ver + 128) * ver + 64;
  if (ver >= 2) {
    const numAlign = Math.floor(ver / 7) + 2;
    result -= (25 * numAlign - 10) * numAlign - 55;
    if (ver >= 7) result -= 36;
  }
  return result;
}

function numDataCodewords(ver: number, ecl: EccLevel): number {
  return Math.floor(numRawDataModules(ver) / 8) - ECC_CODEWORDS_PER_BLOCK[ecl][ver] * NUM_ERROR_CORRECTION_BLOCKS[ecl][ver];
}

function chooseVersion(bytes: number[], ecl: EccLevel): number {
  for (let ver = 1; ver <= 40; ver++) {
    const capacityBits = numDataCodewords(ver, ecl) * 8;
    const neededBits = 4 + byteCountBits(ver) + bytes.length * 8;
    if (neededBits <= capacityBits) return ver;
  }
  throw new Error("Payload too long for QR Code");
}

// ---- finite-field arithmetic ---------------------------------------------

function gfMul(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z & 0xff;
}

function reedSolomonDivisor(degree: number): number[] {
  const result = new Array<number>(degree).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < result.length; j++) {
      result[j] = gfMul(result[j], root);
      if (j + 1 < result.length) result[j] ^= result[j + 1];
    }
    root = gfMul(root, 0x02);
  }
  return result;
}

function reedSolomonRemainder(data: number[], divisor: number[]): number[] {
  const result = new Array<number>(divisor.length).fill(0);
  for (const b of data) {
    const factor = b ^ result.shift()!;
    result.push(0);
    for (let i = 0; i < divisor.length; i++) result[i] ^= gfMul(divisor[i], factor);
  }
  return result;
}

/** Build the final interleaved codeword sequence (data + ECC). */
function addEccAndInterleave(data: number[], ver: number, ecl: EccLevel): number[] {
  const numDataCw = numDataCodewords(ver, ecl);
  if (data.length !== numDataCw) throw new Error("Internal: wrong data length");

  const totalCodewords = Math.floor(numRawDataModules(ver) / 8);
  const numEccTotal = ECC_CODEWORDS_PER_BLOCK[ecl][ver] * NUM_ERROR_CORRECTION_BLOCKS[ecl][ver];
  const numBlocks = NUM_ERROR_CORRECTION_BLOCKS[ecl][ver];

  // Short blocks (group 1) come first; long blocks (group 2) hold one extra data codeword.
  const numLongBlocks = totalCodewords % numBlocks;
  const numShortBlocks = numBlocks - numLongBlocks;
  const shortDataLen = Math.floor(numDataCw / numBlocks);
  const longDataLen = shortDataLen + 1;
  const ecCount = Math.floor(totalCodewords / numBlocks) - shortDataLen;

  const divisor = reedSolomonDivisor(ecCount);
  const dataBlocks: number[][] = [];
  const eccBlocks: number[][] = [];
  let offset = 0;
  for (let b = 0; b < numBlocks; b++) {
    const dataLen = b < numShortBlocks ? shortDataLen : longDataLen;
    const block = data.slice(offset, offset + dataLen);
    offset += dataLen;
    dataBlocks.push(block);
    eccBlocks.push(reedSolomonRemainder(block.slice(), divisor));
  }

  const result: number[] = [];
  const maxDataLen = longDataLen;
  for (let i = 0; i < maxDataLen; i++) {
    for (let b = 0; b < numBlocks; b++) {
      if (i < dataBlocks[b].length) result.push(dataBlocks[b][i]);
    }
  }
  for (let i = 0; i < ecCount; i++) {
    for (let b = 0; b < numBlocks; b++) result.push(eccBlocks[b][i]);
  }
  void numEccTotal;
  return result;
}

// ---- module drawing -------------------------------------------------------

type Grid = { modules: boolean[]; isFn: boolean[]; size: number };

function set(g: Grid, x: number, y: number, dark: boolean): void {
  if (x >= 0 && x < g.size && y >= 0 && y < g.size) {
    g.modules[y * g.size + x] = dark;
    g.isFn[y * g.size + x] = true;
  }
}

function drawFunctionPatterns(g: Grid, ver: number, ecl: EccLevel): void {
  const { size } = g;
  // Timing patterns
  for (let i = 0; i < size; i++) {
    set(g, 6, i, i % 2 === 0);
    set(g, i, 6, i % 2 === 0);
  }
  // Finder patterns (with separators)
  drawFinderPattern(g, 3, 3);
  drawFinderPattern(g, size - 4, 3);
  drawFinderPattern(g, 3, size - 4);
  // Alignment patterns (version 1 has none)
  if (ver !== 1) {
    const numAlign = Math.floor(ver / 7) + 2;
    // Standard interval: ceil((size - 13) / (2*numAlign - 2)) * 2; size 145 (v32) is a fixed exception.
    const step = size === 145 ? 26 : Math.ceil((size - 13) / (numAlign * 2 - 2)) * 2;
    const positions: number[] = [];
    for (let i = 0, pos = size - 7; i < numAlign; i++, pos -= step) positions.unshift(pos);
    for (let i = 0; i < numAlign; i++) {
      for (let j = 0; j < numAlign; j++) {
        if ((i === 0 && j === 0) || (i === 0 && j === numAlign - 1) || (i === numAlign - 1 && j === 0)) continue;
        drawAlignmentPattern(g, positions[j], positions[i]);
      }
    }
  }
  // Format info (placeholder mask 0) and version info
  drawFormatBits(g, 0, ecl);
  if (ver >= 7) drawVersionBits(g, ver);
}

function drawFinderPattern(g: Grid, x: number, y: number): void {
  for (let dy = -4; dy <= 4; dy++) {
    for (let dx = -4; dx <= 4; dx++) {
      const dist = Math.max(Math.abs(dx), Math.abs(dy));
      set(g, x + dx, y + dy, dist !== 2 && dist !== 4);
    }
  }
}

function drawAlignmentPattern(g: Grid, x: number, y: number): void {
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      set(g, x + dx, y + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
  }
}

function eclFormatBits(ecl: EccLevel): number {
  switch (ecl) {
    case "L": return 1;
    case "M": return 0;
    case "Q": return 3;
    case "H": return 2;
  }
}

function drawFormatBits(g: Grid, mask: number, ecl: EccLevel): void {
  const { size } = g;
  const data = eclFormatBits(ecl) << 3 | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  const bits = ((data << 10) | rem) ^ 0x5412;
  const bit = (i: number) => ((bits >>> i) & 1) !== 0;
  for (let i = 0; i <= 5; i++) set(g, 8, i, bit(i));
  set(g, 8, 7, bit(6));
  set(g, 8, 8, bit(7));
  set(g, 7, 8, bit(8));
  for (let i = 9; i < 15; i++) set(g, 14 - i, 8, bit(i));
  for (let i = 0; i < 8; i++) set(g, size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) set(g, 8, size - 15 + i, bit(i));
  set(g, 8, size - 8, true); // dark module
}

function drawVersionBits(g: Grid, ver: number): void {
  const { size } = g;
  let rem = ver;
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  const bits = (ver << 12) | rem;
  for (let i = 0; i < 18; i++) {
    const dark = ((bits >>> i) & 1) !== 0;
    const a = size - 11 + (i % 3);
    const b = Math.floor(i / 3);
    set(g, a, b, dark);
    set(g, b, a, dark);
  }
}

function drawCodewords(g: Grid, codewords: number[]): void {
  const { size, isFn, modules } = g;
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        const idx = y * size + x;
        if (!isFn[idx] && i < codewords.length * 8) {
          modules[idx] = ((codewords[i >>> 3] >>> (7 - (i & 7))) & 1) !== 0;
          i++;
        }
      }
    }
  }
}

function maskBit(mask: number, x: number, y: number): boolean {
  switch (mask) {
    case 0: return (x + y) % 2 === 0;
    case 1: return y % 2 === 0;
    case 2: return x % 3 === 0;
    case 3: return (x + y) % 3 === 0;
    case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
    case 5: return (x * y) % 2 + (x * y) % 3 === 0;
    case 6: return ((x * y) % 2 + (x * y) % 3) % 2 === 0;
    case 7: return ((x + y) % 2 + (x * y) % 3) % 2 === 0;
    default: return false;
  }
}

function applyMask(g: Grid, mask: number): void {
  const { size, isFn, modules } = g;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = y * size + x;
      if (!isFn[idx] && maskBit(mask, x, y)) modules[idx] = !modules[idx];
    }
  }
}

function finderPenaltyCountPatterns(runHistory: number[]): number {
  const n = runHistory[1];
  const core = n > 0 && runHistory[2] === n && runHistory[3] === n * 3 && runHistory[4] === n && runHistory[5] === n;
  return (core && runHistory[0] >= n * 4 && runHistory[6] >= n ? 1 : 0)
    + (core && runHistory[6] >= n * 4 && runHistory[0] >= n ? 1 : 0);
}

function finderPenaltyAddHistory(currentRunLength: number, runHistory: number[], size: number): void {
  if (runHistory[0] === 0) currentRunLength += size; // light border on initial run
  runHistory.pop();
  runHistory.unshift(currentRunLength);
}

function finderPenaltyTerminate(currentRunColor: boolean, currentRunLength: number, runHistory: number[], size: number): number {
  if (currentRunColor) {
    finderPenaltyAddHistory(currentRunLength, runHistory, size);
    currentRunLength = 0;
  }
  currentRunLength += size;
  finderPenaltyAddHistory(currentRunLength, runHistory, size);
  return finderPenaltyCountPatterns(runHistory);
}

function penaltyScore(g: Grid): number {
  let result = 0;
  const { size, modules } = g;
  const get = (x: number, y: number) => modules[y * size + x];

  for (let y = 0; y < size; y++) {
    let runColor = false, runX = 0;
    const runHistory = [0, 0, 0, 0, 0, 0, 0];
    for (let x = 0; x < size; x++) {
      if (get(x, y) === runColor) {
        runX++;
        if (runX === 5) result += PENALTY_N1;
        else if (runX > 5) result++;
      } else {
        finderPenaltyAddHistory(runX, runHistory, size);
        if (!runColor) result += finderPenaltyCountPatterns(runHistory) * PENALTY_N3;
        runColor = get(x, y);
        runX = 1;
      }
    }
    result += finderPenaltyTerminate(runColor, runX, runHistory, size) * PENALTY_N3;
  }
  for (let x = 0; x < size; x++) {
    let runColor = false, runY = 0;
    const runHistory = [0, 0, 0, 0, 0, 0, 0];
    for (let y = 0; y < size; y++) {
      if (get(x, y) === runColor) {
        runY++;
        if (runY === 5) result += PENALTY_N1;
        else if (runY > 5) result++;
      } else {
        finderPenaltyAddHistory(runY, runHistory, size);
        if (!runColor) result += finderPenaltyCountPatterns(runHistory) * PENALTY_N3;
        runColor = get(x, y);
        runY = 1;
      }
    }
    result += finderPenaltyTerminate(runColor, runY, runHistory, size) * PENALTY_N3;
  }
  for (let y = 0; y < size - 1; y++) {
    for (let x = 0; x < size - 1; x++) {
      const c = get(x, y);
      if (c === get(x + 1, y) && c === get(x, y + 1) && c === get(x + 1, y + 1)) result += PENALTY_N2;
    }
  }
  let dark = 0;
  for (const m of modules) if (m) dark++;
  const total = size * size;
  const k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
  result += k * PENALTY_N4;
  return result;
}

/**
 * Encode a UTF-8 string into a QR Code matrix (default ECC level M).
 */
export function encodeQrCode(text: string, ecl: EccLevel = "M"): QrMatrix {
  const bytes = utf8Bytes(text);
  const ver = chooseVersion(bytes, ecl);
  const size = ver * 4 + 17;

  const dataBits: number[] = [];
  appendBits(0b0100, 4, dataBits); // byte mode
  appendBits(bytes.length, byteCountBits(ver), dataBits);
  for (const b of bytes) appendBits(b, 8, dataBits);
  const capacity = numDataCodewords(ver, ecl);
  const capacityBits = capacity * 8;
  // Terminator: up to 4 zero bits.
  for (let i = 0; i < 4 && dataBits.length < capacityBits; i++) dataBits.push(0);
  // Align to a byte boundary.
  while (dataBits.length % 8 !== 0) dataBits.push(0);
  const data: number[] = [];
  for (let i = 0; i < dataBits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | dataBits[i + j];
    data.push(b);
  }
  // Pad codewords 0xEC / 0x11 alternating.
  let pad = 0xec;
  while (data.length < capacity) {
    data.push(pad);
    pad = pad === 0xec ? 0x11 : 0xec;
  }

  const codewords = addEccAndInterleave(data, ver, ecl);

  const g: Grid = {
    modules: new Array<boolean>(size * size).fill(false),
    isFn: new Array<boolean>(size * size).fill(false),
    size,
  };
  drawFunctionPatterns(g, ver, ecl);
  drawCodewords(g, codewords);

  // Drawing format info on a scratch grid would be cleanest, but format bits are
  // all within function modules, so redrawing them on each candidate is safe.
  // Snapshot the function-module values of format area before masking.
  let bestPenalty = Infinity;
  let bestModules: boolean[] = g.modules;
  for (let mask = 0; mask < 8; mask++) {
    const candidate: Grid = { modules: g.modules.slice(), isFn: g.isFn, size };
    applyMask(candidate, mask);
    drawFormatBits(candidate, mask, ecl);
    const p = penaltyScore(candidate);
    if (p < bestPenalty) {
      bestPenalty = p;
      bestModules = candidate.modules;
    }
  }
  return { size, modules: bestModules, version: ver, ecc: ecl };
}
