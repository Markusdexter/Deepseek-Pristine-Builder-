/**
 * AetherMix Pro v1.9 Milestone 2 (V19-2) — Pure-JS RFC 9639 FLAC Encoder & Decoder
 *   - Zero dependencies, pure ES module
 *   - Supports 16-bit & 24-bit PCM, 1–8 channels, CONSTANT / VERBATIM / FIXED(0..4) / LPC(1..32)
 *   - Mid-side stereo decorrelation, Rice2 (5-bit param) entropy coding, CRC-8, CRC-16, and MD5 verification
 */

// ---------------------------------------------------------------------------
// CRC-8 (poly 0x07) & CRC-16 (poly 0x8005)
// ---------------------------------------------------------------------------
const CRC8_TABLE = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let b = 0; b < 8; b++) c = (c & 0x80) ? ((c << 1) ^ 0x07) & 0xff : (c << 1) & 0xff;
  CRC8_TABLE[i] = c;
}

const CRC16_TABLE = new Uint16Array(256);
for (let i = 0; i < 256; i++) {
  let c = i << 8;
  for (let b = 0; b < 8; b++) c = (c & 0x8000) ? ((c << 1) ^ 0x8005) & 0xffff : (c << 1) & 0xffff;
  CRC16_TABLE[i] = c;
}

function flacCrc8(bytes, start, end) {
  let crc = 0;
  for (let i = start; i < end; i++) crc = CRC8_TABLE[crc ^ bytes[i]];
  return crc;
}

function flacCrc16(bytes, start, end) {
  let crc = 0;
  for (let i = start; i < end; i++) crc = ((crc << 8) ^ CRC16_TABLE[((crc >>> 8) ^ bytes[i]) & 0xff]) & 0xffff;
  return crc;
}

// ---------------------------------------------------------------------------
// Pure-JS RFC 1321 MD5 (for FLAC STREAMINFO PCM signature verification)
// ---------------------------------------------------------------------------
const MD5_S = [
  7,12,17,22, 7,12,17,22, 7,12,17,22, 7,12,17,22,
  5, 9,14,20, 5, 9,14,20, 5, 9,14,20, 5, 9,14,20,
  4,11,16,23, 4,11,16,23, 4,11,16,23, 4,11,16,23,
  6,10,15,21, 6,10,15,21, 6,10,15,21, 6,10,15,21,
];
const MD5_K = new Uint32Array(64);
for (let i = 0; i < 64; i++) MD5_K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) >>> 0;

export function md5Bytes(input) {
  const src = input instanceof Uint8Array ? input : new Uint8Array(input);
  const len = src.length;
  const bitLenLo = (len * 8) >>> 0;
  const bitLenHi = Math.floor((len * 8) / 4294967296) >>> 0;
  const padLen = ((56 - ((len + 1) % 64)) + 64) % 64;
  const total = len + 1 + padLen + 8;
  const buf = new Uint8Array(total);
  buf.set(src, 0);
  buf[len] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(total - 8, bitLenLo, true);
  dv.setUint32(total - 4, bitLenHi, true);

  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  const M = new Uint32Array(16);

  for (let off = 0; off < total; off += 64) {
    for (let j = 0; j < 16; j++) M[j] = dv.getUint32(off + j * 4, true);
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F, g;
      if (i < 16) { F = (B & C) | (~B & D); g = i; }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) & 15; }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) & 15; }
      else { F = C ^ (B | ~D); g = (7 * i) & 15; }
      const sum = (A + F + MD5_K[i] + M[g]) >>> 0;
      const rot = (sum << MD5_S[i]) | (sum >>> (32 - MD5_S[i]));
      A = D; D = C; C = B; B = (B + rot) >>> 0;
    }
    a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0;
  }

  const out = new Uint8Array(16);
  const odv = new DataView(out.buffer);
  odv.setUint32(0, a0, true);
  odv.setUint32(4, b0, true);
  odv.setUint32(8, c0, true);
  odv.setUint32(12, d0, true);
  return out;
}

function computePcmMd5(intChannels, bitsPerSample) {
  const ch = intChannels.length;
  const len = intChannels[0].length;
  const bpsBytes = bitsPerSample / 8;
  const pcm = new Uint8Array(len * ch * bpsBytes);
  let p = 0;
  if (bitsPerSample === 16) {
    for (let i = 0; i < len; i++) {
      for (let c = 0; c < ch; c++) {
        const v = intChannels[c][i];
        pcm[p++] = v & 0xff;
        pcm[p++] = (v >> 8) & 0xff;
      }
    }
  } else {
    for (let i = 0; i < len; i++) {
      for (let c = 0; c < ch; c++) {
        const v = intChannels[c][i];
        pcm[p++] = v & 0xff;
        pcm[p++] = (v >> 8) & 0xff;
        pcm[p++] = (v >> 16) & 0xff;
      }
    }
  }
  return md5Bytes(pcm);
}

// ---------------------------------------------------------------------------
// MSB-first BitWriter & BitReader
// ---------------------------------------------------------------------------
class BitWriter {
  constructor(initialCap = 4096) {
    this.buf = new Uint8Array(initialCap);
    this.byteLen = 0;
    this.acc = 0;
    this.bits = 0;
  }

  _ensure(extra) {
    if (this.byteLen + extra <= this.buf.length) return;
    let cap = this.buf.length;
    while (cap < this.byteLen + extra) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(this.buf.subarray(0, this.byteLen));
    this.buf = next;
  }

  writeBits(val, count) {
    if (count === 0) return;
    if (count > 24) {
      const hiBits = count - 24;
      const hi = Math.floor(val / 16777216);
      const lo = val - hi * 16777216;
      this.writeBits(hi, hiBits);
      this.writeBits(lo, 24);
      return;
    }
    this._ensure(4);
    const mask = (1 << count) - 1;
    this.acc = (this.acc * (1 << count)) + (val & mask);
    this.bits += count;
    while (this.bits >= 8) {
      this.bits -= 8;
      this.buf[this.byteLen++] = Math.floor(this.acc / (1 << this.bits)) & 0xff;
      this.acc %= (1 << this.bits);
    }
  }

  writeSignedBits(val, count) {
    const mod = Math.pow(2, count);
    const u = val < 0 ? (val + mod) : val;
    this.writeBits(u, count);
  }

  writeUnary(q) {
    while (q >= 24) {
      this.writeBits(0, 24);
      q -= 24;
    }
    if (q > 0) this.writeBits(0, q);
    this.writeBits(1, 1);
  }

  writeBytes(arr) {
    if (this.bits !== 0) this.alignToByte();
    this._ensure(arr.length);
    this.buf.set(arr, this.byteLen);
    this.byteLen += arr.length;
  }

  alignToByte() {
    if (this.bits > 0) this.writeBits(0, 8 - this.bits);
  }

  toUint8Array() {
    this.alignToByte();
    return this.buf.slice(0, this.byteLen);
  }
}

class BitReader {
  constructor(bytes, offset = 0) {
    this.bytes = bytes;
    this.pos = offset;
    this.bitPos = 0; // 0..7 MSB-first within current byte
  }

  readBits(count) {
    if (count === 0) return 0;
    if (count > 24) {
      const hiBits = count - 24;
      const hi = this.readBits(hiBits);
      const lo = this.readBits(24);
      return hi * 16777216 + lo;
    }
    let out = 0;
    let rem = count;
    while (rem > 0) {
      if (this.pos >= this.bytes.length) throw new Error("Unexpected end of FLAC bitstream.");
      const avail = 8 - this.bitPos;
      const take = Math.min(avail, rem);
      const shift = avail - take;
      const chunk = (this.bytes[this.pos] >>> shift) & ((1 << take) - 1);
      out = (out << take) | chunk;
      this.bitPos += take;
      if (this.bitPos === 8) { this.bitPos = 0; this.pos++; }
      rem -= take;
    }
    return out >>> 0;
  }

  readSignedBits(count) {
    const u = this.readBits(count);
    const half = Math.pow(2, count - 1);
    return u >= half ? (u - half * 2) : u;
  }

  readUnary() {
    let q = 0;
    while (true) {
      if (this.pos >= this.bytes.length) throw new Error("Unexpected end of FLAC unary code.");
      const bit = (this.bytes[this.pos] >>> (7 - this.bitPos)) & 1;
      this.bitPos++;
      if (this.bitPos === 8) { this.bitPos = 0; this.pos++; }
      if (bit === 1) return q;
      q++;
      if (q > 1000000) throw new Error("Corrupted FLAC Rice unary run.");
    }
  }

  alignToByte() {
    if (this.bitPos !== 0) {
      this.bitPos = 0;
      this.pos++;
    }
  }
}

function writeUtf8FrameNumber(bw, num) {
  if (num < 0x80) {
    bw.writeBits(num, 8);
  } else if (num < 0x800) {
    bw.writeBits(0xc0 | (num >>> 6), 8);
    bw.writeBits(0x80 | (num & 0x3f), 8);
  } else if (num < 0x10000) {
    bw.writeBits(0xe0 | (num >>> 12), 8);
    bw.writeBits(0x80 | ((num >>> 6) & 0x3f), 8);
    bw.writeBits(0x80 | (num & 0x3f), 8);
  } else if (num < 0x200000) {
    bw.writeBits(0xf0 | (num >>> 18), 8);
    bw.writeBits(0x80 | ((num >>> 12) & 0x3f), 8);
    bw.writeBits(0x80 | ((num >>> 6) & 0x3f), 8);
    bw.writeBits(0x80 | (num & 0x3f), 8);
  } else {
    bw.writeBits(0xf8 | (num >>> 24), 8);
    bw.writeBits(0x80 | ((num >>> 18) & 0x3f), 8);
    bw.writeBits(0x80 | ((num >>> 12) & 0x3f), 8);
    bw.writeBits(0x80 | ((num >>> 6) & 0x3f), 8);
    bw.writeBits(0x80 | (num & 0x3f), 8);
  }
}

function readUtf8Number(br) {
  const b0 = br.readBits(8);
  if ((b0 & 0x80) === 0) return b0;
  let extra = 0, val = 0;
  if ((b0 & 0xe0) === 0xc0) { extra = 1; val = b0 & 0x1f; }
  else if ((b0 & 0xf0) === 0xe0) { extra = 2; val = b0 & 0x0f; }
  else if ((b0 & 0xf8) === 0xf0) { extra = 3; val = b0 & 0x07; }
  else if ((b0 & 0xfc) === 0xf8) { extra = 4; val = b0 & 0x03; }
  else if ((b0 & 0xfe) === 0xfc) { extra = 5; val = b0 & 0x01; }
  else throw new Error("Invalid UTF-8 frame number in FLAC header.");
  for (let i = 0; i < extra; i++) {
    const bx = br.readBits(8);
    if ((bx & 0xc0) !== 0x80) throw new Error("Invalid UTF-8 continuation byte in FLAC header.");
    val = val * 64 + (bx & 0x3f);
  }
  return val;
}

// ---------------------------------------------------------------------------
// Subframe Encoder (CONSTANT, VERBATIM, FIXED 0..4 with Rice2)
// ---------------------------------------------------------------------------
function computeFixedResiduals(samples, order) {
  const n = samples.length;
  const res = new Array(n - order);
  if (order === 0) {
    for (let i = 0; i < n; i++) res[i] = samples[i];
  } else if (order === 1) {
    for (let i = 1; i < n; i++) res[i - 1] = samples[i] - samples[i - 1];
  } else if (order === 2) {
    for (let i = 2; i < n; i++) res[i - 2] = samples[i] - 2 * samples[i - 1] + samples[i - 2];
  } else if (order === 3) {
    for (let i = 3; i < n; i++) res[i - 3] = samples[i] - 3 * samples[i - 1] + 3 * samples[i - 2] - samples[i - 3];
  } else {
    for (let i = 4; i < n; i++) res[i - 4] = samples[i] - 4 * samples[i - 1] + 6 * samples[i - 2] - 4 * samples[i - 3] + samples[i - 4];
  }
  return res;
}

function chooseRiceParam(residuals) {
  let sumU = 0;
  let maxU = 0;
  for (let i = 0; i < residuals.length; i++) {
    const r = residuals[i];
    const u = r >= 0 ? r * 2 : (-r * 2 - 1);
    sumU += u;
    if (u > maxU) maxU = u;
  }
  const mean = residuals.length > 0 ? (sumU / residuals.length) : 0;
  let p = mean > 1 ? Math.floor(Math.log2(mean)) : 0;
  if (p < 0) p = 0;
  if (p > 30) p = 30;
  while (p < 30 && Math.floor(maxU / Math.pow(2, p)) > 64) p++;
  // Estimate bit cost
  const div = Math.pow(2, p);
  let bits = 5; // 5-bit Rice2 param
  for (let i = 0; i < residuals.length; i++) {
    const r = residuals[i];
    const u = r >= 0 ? r * 2 : (-r * 2 - 1);
    bits += Math.floor(u / div) + 1 + p;
  }
  return { p, bits };
}



function chooseRiceParamSlice(residuals, start, end) {
  let sumAbs = 0;
  const count = end - start;
  for (let i = start; i < end; i++) sumAbs += Math.abs(residuals[i]);
  const mean = count > 0 ? sumAbs / count : 0;
  let estP = mean > 0.5 ? Math.max(0, Math.min(30, Math.floor(Math.log2(mean)))) : 0;
  let bestP = estP;
  let bestBits = Infinity;
  const lo = Math.max(0, estP - 1);
  const hi = Math.min(30, estP + 2);
  for (let p = lo; p <= hi; p++) {
    const div = Math.pow(2, p);
    let bits = 5; // 5-bit RICE2 parameter header
    for (let i = start; i < end; i++) {
      const r = residuals[i];
      const u = r >= 0 ? r * 2 : (-r * 2 - 1);
      bits += Math.floor(u / div) + 1 + p;
    }
    if (bits < bestBits) { bestBits = bits; bestP = p; }
  }
  return { p: bestP, bits: bestBits };
}

function choosePartitionedRice(residuals, blockSize, predictorOrder, maxPartitionOrder = 4) {
  const maxPO = Math.max(0, Math.min(4, maxPartitionOrder));
  let best = null;
  for (let pOrder = 0; pOrder <= maxPO; pOrder++) {
    const numParts = 1 << pOrder;
    if (blockSize % numParts !== 0) continue;
    const partSamples = blockSize / numParts;
    if (partSamples <= predictorOrder) continue;
    const params = new Array(numParts);
    let totalBits = 6; // 2-bit method (RICE2) + 4-bit partition order
    let offset = 0;
    for (let p = 0; p < numParts; p++) {
      const count = p === 0 ? (partSamples - predictorOrder) : partSamples;
      const res = chooseRiceParamSlice(residuals, offset, offset + count);
      params[p] = res.p;
      totalBits += res.bits;
      offset += count;
    }
    if (!best || totalBits < best.bits) {
      best = { pOrder, numParts, partSamples, params, bits: totalBits };
    }
  }
  return best;
}

function writePartitionedRice(bw, residuals, predictorOrder, plan) {
  bw.writeBits(1, 2); // RICE2 (5-bit param)
  bw.writeBits(plan.pOrder, 4);
  let offset = 0;
  for (let part = 0; part < plan.numParts; part++) {
    const count = part === 0 ? (plan.partSamples - predictorOrder) : plan.partSamples;
    const p = plan.params[part];
    bw.writeBits(p, 5);
    const div = Math.pow(2, p);
    for (let i = 0; i < count; i++) {
      const r = residuals[offset + i];
      const u = r >= 0 ? r * 2 : (-r * 2 - 1);
      const q = Math.floor(u / div);
      const rem = u - q * div;
      bw.writeUnary(q);
      if (p > 0) bw.writeBits(rem, p);
    }
    offset += count;
  }
}

function computeLpcCandidate(samples, order = 8, maxPartitionOrder = 4) {
  const n = samples.length;
  if (n <= order + 4) return null;
  const r = new Float64Array(order + 1);
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) w[i] = samples[i] * 0.5 * (1 - Math.cos((2 * Math.PI * i) / (n - 1)));
  for (let lag = 0; lag <= order; lag++) {
    let sum = 0;
    for (let i = lag; i < n; i++) sum += w[i] * w[i - lag];
    r[lag] = sum;
  }
  if (r[0] <= 1e-9) return null;

  const a = new Float64Array(order + 1);
  const aPrev = new Float64Array(order + 1);
  let err = r[0];
  for (let k = 1; k <= order; k++) {
    let acc = r[k];
    for (let j = 1; j < k; j++) acc -= aPrev[j] * r[k - j];
    const rc = acc / Math.max(1e-12, err);
    if (Math.abs(rc) >= 0.999) break;
    a[k] = rc;
    for (let j = 1; j < k; j++) a[j] = aPrev[j] - rc * aPrev[k - j];
    err *= (1 - rc * rc);
    for (let j = 1; j <= k; j++) aPrev[j] = a[j];
  }

  const prec = 12;
  const maxQ = (1 << (prec - 1)) - 1;
  let maxAbs = 0;
  for (let j = 1; j <= order; j++) maxAbs = Math.max(maxAbs, Math.abs(aPrev[j]));
  if (maxAbs < 1e-9) return null;
  const shift = Math.max(0, Math.min(15, Math.floor(Math.log2(maxQ / maxAbs))));
  const div = Math.pow(2, shift);
  const coeffs = new Array(order);
  for (let j = 0; j < order; j++) {
    coeffs[j] = Math.max(-maxQ - 1, Math.min(maxQ, Math.round(aPrev[j + 1] * div)));
  }

  const res = new Array(n - order);
  for (let i = order; i < n; i++) {
    let sum = 0;
    for (let j = 0; j < order; j++) sum += coeffs[j] * samples[i - 1 - j];
    res[i - order] = samples[i] - Math.floor(sum / div);
  }
  const ricePlan = choosePartitionedRice(res, n, order, maxPartitionOrder);
  if (!ricePlan) return null;
  return { order, prec, shift, coeffs, res, ricePlan };
}

function encodeSubframe(bw, samples, bps, useLpc = true, lpcOrders = [4, 8, 12], maxPartitionOrder = 4) {
  const n = samples.length;
  // 1. Check CONSTANT
  let isConst = true;
  const first = samples[0];
  for (let i = 1; i < n; i++) {
    if (samples[i] !== first) { isConst = false; break; }
  }
  if (isConst) {
    bw.writeBits(0, 1);
    bw.writeBits(0, 6);
    bw.writeBits(0, 1);
    bw.writeSignedBits(first, bps);
    return;
  }

  // 2. Evaluate FIXED orders 0..4 vs VERBATIM with partitioned Rice2
  const verbatimBits = n * bps;
  let bestOrder = -1;
  let bestCost = verbatimBits;
  let bestRes = null;
  let bestPlan = null;

  const maxOrder = Math.min(4, n - 1);
  for (let order = 0; order <= maxOrder; order++) {
    const res = computeFixedResiduals(samples, order);
    const ricePlan = choosePartitionedRice(res, n, order, maxPartitionOrder);
    if (!ricePlan) continue;
    const totalBits = order * bps + ricePlan.bits;
    if (totalBits < bestCost) {
      bestCost = totalBits;
      bestOrder = order;
      bestRes = res;
      bestPlan = ricePlan;
    }
  }

  // 3. Evaluate adaptive multi-order LPC (default 4 / 8 / 12)
  let bestLpc = null;
  if (useLpc && n > 32) {
    for (const order of lpcOrders) {
      if (order < 1 || order > 32 || n <= order + 4) continue;
      const cand = computeLpcCandidate(samples, order, maxPartitionOrder);
      if (!cand) continue;
      const lpcCost = cand.order * bps + 9 + cand.order * cand.prec + cand.ricePlan.bits;
      if (lpcCost < bestCost) {
        bestCost = lpcCost;
        bestLpc = cand;
      }
    }
  }

  if (bestLpc) {
    bw.writeBits(0, 1);
    bw.writeBits(31 + bestLpc.order, 6);
    bw.writeBits(0, 1);
    for (let i = 0; i < bestLpc.order; i++) bw.writeSignedBits(samples[i], bps);
    bw.writeBits(bestLpc.prec - 1, 4);
    bw.writeSignedBits(bestLpc.shift, 5);
    for (let i = 0; i < bestLpc.order; i++) bw.writeSignedBits(bestLpc.coeffs[i], bestLpc.prec);
    writePartitionedRice(bw, bestLpc.res, bestLpc.order, bestLpc.ricePlan);
    return;
  }

  if (bestOrder < 0) {
    bw.writeBits(0, 1);
    bw.writeBits(1, 6);
    bw.writeBits(0, 1);
    for (let i = 0; i < n; i++) bw.writeSignedBits(samples[i], bps);
    return;
  }

  bw.writeBits(0, 1);
  bw.writeBits(8 + bestOrder, 6);
  bw.writeBits(0, 1);
  for (let i = 0; i < bestOrder; i++) bw.writeSignedBits(samples[i], bps);
  writePartitionedRice(bw, bestRes, bestOrder, bestPlan);
}

const STD_SAMPLE_RATES = new Map([
  [88200, 1], [176400, 2], [192000, 3], [8000, 4], [16000, 5],
  [22050, 6], [24000, 7], [32000, 8], [44100, 9], [48000, 10], [96000, 11],
]);

const STD_BLOCK_SIZES = new Map([
  [192, 1], [576, 2], [1152, 3], [2304, 4], [4608, 5],
  [256, 8], [512, 9], [1024, 10], [2048, 11], [4096, 12], [8192, 13], [16384, 14], [32768, 15],
]);

/**
 * Encode exact signed integer PCM channels (Int32Array[]) into a valid RFC 9639 FLAC bitstream.
 */
export function encodeFlacInt(intChannels, sampleRate = 48000, bitsPerSample = 24, opts = {}) {
  if (!Array.isArray(intChannels) || intChannels.length === 0 || intChannels.length > 8) {
    throw new Error("FLAC supports 1 to 8 channels.");
  }
  if (bitsPerSample !== 16 && bitsPerSample !== 24) {
    throw new Error("FLAC encoder supports 16-bit or 24-bit PCM.");
  }
  const numCh = intChannels.length;
  const totalSamples = intChannels[0].length;
  const blockSize = Math.max(16, Math.min(65535, Number(opts.blockSize ?? 4096)));

  const md5 = computePcmMd5(intChannels, bitsPerSample);
  const bw = new BitWriter(Math.max(4096, totalSamples * numCh * (bitsPerSample / 8)));

  // 1. Magic "fLaC"
  bw.writeBytes(new Uint8Array([0x66, 0x4c, 0x61, 0x43]));

  // 2. STREAMINFO metadata block (last=1, type=0, length=34)
  bw.writeBits(1, 1);
  bw.writeBits(0, 7);
  bw.writeBits(34, 24);
  const streamInfoStart = bw.byteLen;
  bw.writeBits(blockSize, 16); // min block size
  bw.writeBits(blockSize, 16); // max block size
  bw.writeBits(0, 24);         // min frame size (patched after encoding)
  bw.writeBits(0, 24);         // max frame size (patched after encoding)
  bw.writeBits(sampleRate, 20);
  bw.writeBits(numCh - 1, 3);
  bw.writeBits(bitsPerSample - 1, 5);
  bw.writeBits(Math.floor(totalSamples / 0x100000000), 4);
  bw.writeBits(totalSamples >>> 0, 32);
  bw.writeBytes(md5);

  const bpsCode = bitsPerSample === 16 ? 4 : 6;
  let srCode = STD_SAMPLE_RATES.get(sampleRate);
  let srExtraMode = 0; // 0=std, 1=16-bit Hz, 2=16-bit decaHz
  if (!srCode) {
    if (sampleRate < 65536) { srCode = 13; srExtraMode = 1; }
    else if (sampleRate % 10 === 0 && sampleRate / 10 < 65536) { srCode = 14; srExtraMode = 2; }
    else { srCode = 0; } // use STREAMINFO
  }

  let minFrameSize = 0xffffff;
  let maxFrameSize = 0;
  let frameIndex = 0;

  for (let offset = 0; offset < totalSamples; offset += blockSize) {
    const n = Math.min(blockSize, totalSamples - offset);
    const frameStart = bw.byteLen;

    // Decide stereo decorrelation: use mid-side (10) for stereo when side variance is smaller
    let chAssign = numCh - 1;
    let subInputs;
    let subBps;
    if (numCh === 2) {
      const L = intChannels[0].subarray(offset, offset + n);
      const R = intChannels[1].subarray(offset, offset + n);
      const mid = new Array(n);
      const side = new Array(n);
      let energyIndep = 0, energyMs = 0;
      for (let i = 0; i < n; i++) {
        const l = L[i], r = R[i];
        const m = Math.floor((l + r) / 2);
        const s = l - r;
        mid[i] = m;
        side[i] = s;
        energyIndep += Math.abs(l) + Math.abs(r);
        energyMs += Math.abs(m) + Math.abs(s);
      }
      if (energyMs < energyIndep * 0.95) {
        chAssign = 10; // mid-side
        subInputs = [mid, side];
        subBps = [bitsPerSample, bitsPerSample + 1];
      } else {
        subInputs = [L, R];
        subBps = [bitsPerSample, bitsPerSample];
      }
    } else {
      subInputs = [];
      subBps = [];
      for (let c = 0; c < numCh; c++) {
        subInputs.push(intChannels[c].subarray(offset, offset + n));
        subBps.push(bitsPerSample);
      }
    }

    // Frame header
    bw.writeBits(0x3ffe, 14); // sync
    bw.writeBits(0, 1);       // reserved
    bw.writeBits(0, 1);       // fixed block size strategy

    let bsCode = STD_BLOCK_SIZES.get(n);
    let bsExtra = 0;
    if (!bsCode) {
      if (n <= 256) { bsCode = 6; bsExtra = 8; }
      else { bsCode = 7; bsExtra = 16; }
    }
    bw.writeBits(bsCode, 4);
    bw.writeBits(srCode, 4);
    bw.writeBits(chAssign, 4);
    bw.writeBits(bpsCode, 3);
    bw.writeBits(0, 1);       // reserved

    writeUtf8FrameNumber(bw, frameIndex++);
    if (bsExtra === 8) bw.writeBits(n - 1, 8);
    else if (bsExtra === 16) bw.writeBits(n - 1, 16);
    if (srExtraMode === 1) bw.writeBits(sampleRate, 16);
    else if (srExtraMode === 2) bw.writeBits(sampleRate / 10, 16);

    const crc8 = flacCrc8(bw.buf, frameStart, bw.byteLen);
    bw.writeBits(crc8, 8);

    // Subframes
    const useLpc = opts.useLpc !== false;
    const lpcOrders = Array.isArray(opts.lpcOrders) ? opts.lpcOrders : [4, 8, 12];
    const maxPartitionOrder = Number.isFinite(opts.maxPartitionOrder) ? opts.maxPartitionOrder : 4;
    for (let c = 0; c < numCh; c++) {
      encodeSubframe(bw, subInputs[c], subBps[c], useLpc, lpcOrders, maxPartitionOrder);
    }

    // Zero-pad & CRC-16 footer
    bw.alignToByte();
    const crc16 = flacCrc16(bw.buf, frameStart, bw.byteLen);
    bw.writeBits(crc16, 16);

    const frameSize = bw.byteLen - frameStart;
    if (frameSize < minFrameSize) minFrameSize = frameSize;
    if (frameSize > maxFrameSize) maxFrameSize = frameSize;
  }

  const out = bw.toUint8Array();
  // Patch min/max frame size into STREAMINFO
  if (totalSamples > 0) {
    out[streamInfoStart + 4] = (minFrameSize >>> 16) & 0xff;
    out[streamInfoStart + 5] = (minFrameSize >>> 8) & 0xff;
    out[streamInfoStart + 6] = minFrameSize & 0xff;
    out[streamInfoStart + 7] = (maxFrameSize >>> 16) & 0xff;
    out[streamInfoStart + 8] = (maxFrameSize >>> 8) & 0xff;
    out[streamInfoStart + 9] = maxFrameSize & 0xff;
  }
  return out;
}

/**
 * Encode a Web Audio AudioBuffer (or channel record) into FLAC bytes.
 */
export function encodeFlac(buffer, opts = {}) {
  const bitsPerSample = Number(opts.bitsPerSample ?? 24);
  const numCh = buffer.numberOfChannels || (buffer.channels ? buffer.channels.length : 1);
  const len = buffer.length;
  const sr = buffer.sampleRate || 48000;
  const scale = bitsPerSample === 16 ? 32767 : 8388607;
  const minVal = bitsPerSample === 16 ? -32768 : -8388608;
  const maxVal = scale;

  const intChannels = [];
  for (let c = 0; c < numCh; c++) {
    const f = typeof buffer.getChannelData === "function" ? buffer.getChannelData(c) : buffer.channels[c];
    const arr = new Int32Array(len);
    for (let i = 0; i < len; i++) {
      const clamped = Math.max(-1, Math.min(1, f[i] || 0));
      arr[i] = Math.max(minVal, Math.min(maxVal, Math.round(clamped * scale)));
    }
    intChannels.push(arr);
  }
  return encodeFlacInt(intChannels, sr, bitsPerSample, opts);
}

// ---------------------------------------------------------------------------
// FLAC Decoder (CONSTANT, VERBATIM, FIXED 0..4, LPC 1..32, Rice & Rice2)
// ---------------------------------------------------------------------------
const DEC_SAMPLE_RATES = [0, 88200, 176400, 192000, 8000, 16000, 22050, 24000, 32000, 44100, 48000, 96000];
const DEC_BPS = [0, 8, 12, 0, 16, 20, 24, 32];

function decodeResiduals(br, blockSize, predOrder, out) {
  const codingMethod = br.readBits(2);
  if (codingMethod !== 0 && codingMethod !== 1) {
    throw new Error("Unsupported FLAC residual coding method: " + codingMethod);
  }
  const paramBits = codingMethod === 0 ? 4 : 5;
  const escapeCode = codingMethod === 0 ? 15 : 31;
  const partOrder = br.readBits(4);
  const numParts = 1 << partOrder;
  const baseCount = blockSize >> partOrder;
  let idx = predOrder;

  for (let part = 0; part < numParts; part++) {
    const count = part === 0 ? (baseCount - predOrder) : baseCount;
    const param = br.readBits(paramBits);
    if (param === escapeCode) {
      const rawBits = br.readBits(5);
      for (let i = 0; i < count; i++) {
        out[idx++] = rawBits === 0 ? 0 : br.readSignedBits(rawBits);
      }
    } else {
      const mult = Math.pow(2, param);
      for (let i = 0; i < count; i++) {
        const q = br.readUnary();
        const rem = param > 0 ? br.readBits(param) : 0;
        const u = q * mult + rem;
        out[idx++] = (u & 1) ? -((u + 1) / 2) : (u / 2);
      }
    }
  }
}

function decodeSubframe(br, blockSize, bps) {
  const zero = br.readBits(1);
  if (zero !== 0) throw new Error("Invalid FLAC subframe padding bit.");
  const type = br.readBits(6);
  let wasted = 0;
  if (br.readBits(1) === 1) {
    wasted = br.readUnary() + 1;
  }
  const effBps = bps - wasted;
  const out = new Array(blockSize);

  if (type === 0) {
    // CONSTANT
    const v = br.readSignedBits(effBps);
    out.fill(v);
  } else if (type === 1) {
    // VERBATIM
    for (let i = 0; i < blockSize; i++) out[i] = br.readSignedBits(effBps);
  } else if (type >= 8 && type <= 12) {
    // FIXED
    const order = type - 8;
    for (let i = 0; i < order; i++) out[i] = br.readSignedBits(effBps);
    decodeResiduals(br, blockSize, order, out);
    if (order === 1) {
      for (let i = 1; i < blockSize; i++) out[i] += out[i - 1];
    } else if (order === 2) {
      for (let i = 2; i < blockSize; i++) out[i] += 2 * out[i - 1] - out[i - 2];
    } else if (order === 3) {
      for (let i = 3; i < blockSize; i++) out[i] += 3 * out[i - 1] - 3 * out[i - 2] + out[i - 3];
    } else if (order === 4) {
      for (let i = 4; i < blockSize; i++) out[i] += 4 * out[i - 1] - 6 * out[i - 2] + 4 * out[i - 3] - out[i - 4];
    }
  } else if (type >= 32 && type <= 63) {
    // LPC
    const order = type - 31;
    for (let i = 0; i < order; i++) out[i] = br.readSignedBits(effBps);
    const prec = br.readBits(4) + 1;
    const shift = br.readSignedBits(5);
    const coeffs = new Array(order);
    for (let i = 0; i < order; i++) coeffs[i] = br.readSignedBits(prec);
    decodeResiduals(br, blockSize, order, out);
    const div = Math.pow(2, shift);
    for (let i = order; i < blockSize; i++) {
      let sum = 0;
      for (let j = 0; j < order; j++) sum += coeffs[j] * out[i - 1 - j];
      out[i] += Math.floor(sum / div);
    }
  } else {
    throw new Error("Unsupported FLAC subframe type: " + type);
  }

  if (wasted > 0) {
    const mult = Math.pow(2, wasted);
    for (let i = 0; i < blockSize; i++) out[i] *= mult;
  }
  return out;
}

/**
 * Decode a FLAC bitstream, verifying sync, CRC-8, CRC-16, and STREAMINFO MD5.
 */
export function decodeFlac(bytes, opts = {}) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (data.length < 42 || data[0] !== 0x66 || data[1] !== 0x4c || data[2] !== 0x61 || data[3] !== 0x43) {
    throw new Error("Invalid FLAC stream: missing fLaC magic.");
  }
  const br = new BitReader(data, 4);

  // Parse metadata blocks
  let streamInfo = null;
  let lastMeta = false;
  while (!lastMeta) {
    lastMeta = br.readBits(1) === 1;
    const blockType = br.readBits(7);
    const blockLen = br.readBits(24);
    const blockEnd = br.pos + blockLen;
    if (blockEnd > data.length) throw new Error("Truncated FLAC metadata block.");
    if (blockType === 0) {
      if (blockLen !== 34) throw new Error("Invalid FLAC STREAMINFO length.");
      const minBlock = br.readBits(16);
      const maxBlock = br.readBits(16);
      br.readBits(24); // minFrame
      br.readBits(24); // maxFrame
      const sampleRate = br.readBits(20);
      const numberOfChannels = br.readBits(3) + 1;
      const bitsPerSample = br.readBits(5) + 1;
      const totalSamples = br.readBits(36);
      const expectedMd5 = data.slice(br.pos, br.pos + 16);
      br.pos += 16;
      streamInfo = { minBlock, maxBlock, sampleRate, numberOfChannels, bitsPerSample, totalSamples, expectedMd5 };
    } else {
      br.pos = blockEnd;
    }
  }
  if (!streamInfo) throw new Error("FLAC stream missing STREAMINFO block.");

  const { sampleRate, numberOfChannels, bitsPerSample, totalSamples, expectedMd5 } = streamInfo;
  if (!Number.isFinite(sampleRate) || sampleRate <= 0 || sampleRate > 655350) {
    throw new Error("Invalid FLAC sampleRate in STREAMINFO.");
  }
  const maxPlausibleSamples = Math.min(100_000_000, Math.max(65536, data.length * 1024));
  if (!Number.isFinite(totalSamples) || totalSamples < 0 || totalSamples > maxPlausibleSamples) {
    throw new Error("FLAC STREAMINFO totalSamples exceeds safe bounds for input size.");
  }
  const intChannels = Array.from({ length: numberOfChannels }, () => new Int32Array(totalSamples));
  let sampleOffset = 0;

  while (sampleOffset < totalSamples && br.pos < data.length) {
    const frameStart = br.pos;
    const sync = br.readBits(14);
    if (sync !== 0x3ffe) throw new Error("Invalid FLAC frame sync code.");
    const res1 = br.readBits(1);
    if (res1 !== 0) throw new Error("Invalid FLAC frame header reserved bit.");
    const blockingStrategy = br.readBits(1);
    const bsCode = br.readBits(4);
    const srCode = br.readBits(4);
    const chAssign = br.readBits(4);
    const bpsCode = br.readBits(3);
    const res2 = br.readBits(1);
    if (res2 !== 0) throw new Error("Invalid FLAC frame header trailing reserved bit.");

    readUtf8Number(br); // frame or sample number

    let blockSize;
    if (bsCode === 1) blockSize = 192;
    else if (bsCode >= 2 && bsCode <= 5) blockSize = 576 << (bsCode - 2);
    else if (bsCode === 6) blockSize = br.readBits(8) + 1;
    else if (bsCode === 7) blockSize = br.readBits(16) + 1;
    else if (bsCode >= 8) blockSize = 256 << (bsCode - 8);
    else throw new Error("Reserved FLAC block size code.");

    if (srCode === 12) br.readBits(8);
    else if (srCode === 13) br.readBits(16);
    else if (srCode === 14) br.readBits(16);
    else if (srCode === 15) throw new Error("Invalid FLAC sample rate code.");

    const frameBps = bpsCode === 0 ? bitsPerSample : DEC_BPS[bpsCode];
    const headerEnd = br.pos;
    const expectedCrc8 = br.readBits(8);
    const actualCrc8 = flacCrc8(data, frameStart, headerEnd);
    if (actualCrc8 !== expectedCrc8) {
      throw new Error("FLAC frame header CRC-8 mismatch.");
    }

    const subCh = [];
    for (let c = 0; c < numberOfChannels; c++) {
      let sBps = frameBps;
      if ((chAssign === 8 && c === 1) || (chAssign === 9 && c === 0) || (chAssign === 10 && c === 1)) {
        sBps = frameBps + 1;
      }
      subCh.push(decodeSubframe(br, blockSize, sBps));
    }

    br.alignToByte();
    const bodyEnd = br.pos;
    const expectedCrc16 = br.readBits(16);
    const actualCrc16 = flacCrc16(data, frameStart, bodyEnd);
    if (actualCrc16 !== expectedCrc16) {
      throw new Error("FLAC frame footer CRC-16 mismatch.");
    }

    // Undo stereo decorrelation
    if (chAssign === 8) {
      // left-side
      const L = subCh[0], S = subCh[1];
      for (let i = 0; i < blockSize; i++) S[i] = L[i] - S[i];
    } else if (chAssign === 9) {
      // right-side (subCh[0]=side, subCh[1]=right)
      const S = subCh[0], R = subCh[1];
      for (let i = 0; i < blockSize; i++) S[i] = S[i] + R[i];
    } else if (chAssign === 10) {
      // mid-side
      const M = subCh[0], S = subCh[1];
      for (let i = 0; i < blockSize; i++) {
        const s = S[i];
        const m = M[i] * 2 + (s & 1);
        M[i] = (m + s) / 2;
        S[i] = (m - s) / 2;
      }
    }

    if (sampleOffset + blockSize > totalSamples) {
      throw new Error("FLAC frame exceeds STREAMINFO totalSamples.");
    }
    for (let c = 0; c < numberOfChannels; c++) {
      const dst = intChannels[c];
      const src = subCh[c];
      for (let i = 0; i < blockSize; i++) dst[sampleOffset + i] = src[i];
    }
    sampleOffset += blockSize;
    void blockingStrategy;
  }

  if (sampleOffset !== totalSamples) {
    throw new Error("Truncated FLAC audio: decoded " + sampleOffset + " of " + totalSamples + " samples.");
  }

  // Verify MD5 signature if non-zero in STREAMINFO
  const hasMd5 = expectedMd5.some((b) => b !== 0);
  const actualMd5 = computePcmMd5(intChannels, bitsPerSample);
  if (hasMd5 && opts.verifyMd5 !== false) {
    for (let i = 0; i < 16; i++) {
      if (actualMd5[i] !== expectedMd5[i]) {
        throw new Error("FLAC MD5 signature mismatch: decoded PCM is corrupted.");
      }
    }
  }

  const scale = bitsPerSample === 16 ? 32767 : 8388607;
  const channels = intChannels.map((arr) => {
    const f = new Float32Array(totalSamples);
    for (let i = 0; i < totalSamples; i++) f[i] = arr[i] / scale;
    return f;
  });
  const md5Hex = Array.from(actualMd5, (b) => b.toString(16).padStart(2, "0")).join("");

  return {
    sampleRate,
    numberOfChannels,
    bitsPerSample,
    length: totalSamples,
    channels,
    intChannels,
    md5Hex,
  };
}

/**
 * Streaming RFC 9639 FLAC encoder generator (V21-3).
 * Yields header chunk first, then one Uint8Array chunk per encoded FLAC frame,
 * keeping peak memory bounded while emitting a valid, bit-exact fLaC bitstream.
 */
export function* encodeFlacStream(intChannels, sampleRate = 48000, bitsPerSample = 24, opts = {}) {
  if (!Array.isArray(intChannels) || intChannels.length === 0 || intChannels.length > 8) {
    throw new Error("FLAC supports 1 to 8 channels.");
  }
  if (bitsPerSample !== 16 && bitsPerSample !== 24) {
    throw new Error("FLAC encoder supports 16-bit or 24-bit PCM.");
  }
  const numCh = intChannels.length;
  const totalSamples = intChannels[0].length;
  const blockSize = Math.max(16, Math.min(65535, Number(opts.blockSize ?? 4096)));
  const useLpc = opts.useLpc !== false;
  const lpcOrders = Array.isArray(opts.lpcOrders) ? opts.lpcOrders : [4, 8, 12];
  const maxPartitionOrder = Number.isFinite(opts.maxPartitionOrder) ? opts.maxPartitionOrder : 4;
  const md5 = opts.skipMd5 ? new Uint8Array(16) : computePcmMd5(intChannels, bitsPerSample);

  // Chunk 0: fLaC magic + STREAMINFO (42 bytes)
  const hdr = new BitWriter(64);
  hdr.writeBytes(new Uint8Array([0x66, 0x4c, 0x61, 0x43]));
  hdr.writeBits(1, 1);
  hdr.writeBits(0, 7);
  hdr.writeBits(34, 24);
  hdr.writeBits(blockSize, 16);
  hdr.writeBits(blockSize, 16);
  hdr.writeBits(0, 24);
  hdr.writeBits(0, 24);
  hdr.writeBits(sampleRate, 20);
  hdr.writeBits(numCh - 1, 3);
  hdr.writeBits(bitsPerSample - 1, 5);
  hdr.writeBits(Math.floor(totalSamples / 0x100000000), 4);
  hdr.writeBits(totalSamples >>> 0, 32);
  hdr.writeBytes(md5);
  yield hdr.toUint8Array();

  const stdSrCode = STD_SAMPLE_RATES.get(sampleRate) ?? 0;
  const bpsCode = bitsPerSample === 16 ? 4 : 6;
  const numFrames = Math.ceil(totalSamples / blockSize);

  for (let frameIdx = 0; frameIdx < numFrames; frameIdx++) {
    const start = frameIdx * blockSize;
    const len = Math.min(blockSize, totalSamples - start);
    const fbw = new BitWriter(Math.max(512, len * numCh * 4));
    const bsCode = STD_BLOCK_SIZES.get(len) ?? (len <= 256 ? 6 : 7);

    fbw.writeBits(0x3ffe, 14);
    fbw.writeBits(0, 1);
    fbw.writeBits(0, 1);
    fbw.writeBits(bsCode, 4);
    let srCode = stdSrCode;
    if (srCode === 0) srCode = (sampleRate % 1000 === 0 && sampleRate / 1000 < 256) ? 12 : (sampleRate < 65536 ? 13 : 14);
    fbw.writeBits(srCode, 4);

    let chAssign = numCh - 1;
    let subInputs, subBps;
    if (numCh === 2) {
      const L = intChannels[0].subarray(start, start + len);
      const R = intChannels[1].subarray(start, start + len);
      const M = new Int32Array(len);
      const S = new Int32Array(len);
      let lrAbs = 0, msAbs = 0;
      for (let i = 0; i < len; i++) {
        const l = L[i], r = R[i];
        const m = Math.floor((l + r) / 2);
        const s = l - r;
        M[i] = m; S[i] = s;
        lrAbs += Math.abs(l) + Math.abs(r);
        msAbs += Math.abs(m) + Math.abs(s);
      }
      if (msAbs < lrAbs) { chAssign = 10; subInputs = [M, S]; subBps = [bitsPerSample, bitsPerSample + 1]; }
      else { chAssign = 1; subInputs = [L, R]; subBps = [bitsPerSample, bitsPerSample]; }
    } else {
      subInputs = []; subBps = [];
      for (let c = 0; c < numCh; c++) { subInputs.push(intChannels[c].subarray(start, start + len)); subBps.push(bitsPerSample); }
    }

    fbw.writeBits(chAssign, 4);
    fbw.writeBits(bpsCode, 3);
    fbw.writeBits(0, 1);
    writeUtf8FrameNumber(fbw, frameIdx);
    if (bsCode === 6) fbw.writeBits(len - 1, 8);
    else if (bsCode === 7) fbw.writeBits(len - 1, 16);
    if (srCode === 12) fbw.writeBits(sampleRate / 1000, 8);
    else if (srCode === 13) fbw.writeBits(sampleRate, 16);
    else if (srCode === 14) fbw.writeBits(Math.round(sampleRate / 10), 16);

    const hCrc = flacCrc8(fbw.buf, 0, fbw.byteLen);
    fbw.writeBits(hCrc, 8);

    for (let c = 0; c < numCh; c++) {
      encodeSubframe(fbw, subInputs[c], subBps[c], useLpc, lpcOrders, maxPartitionOrder);
    }
    fbw.alignToByte();
    const fCrc = flacCrc16(fbw.buf, 0, fbw.byteLen);
    fbw.writeBits(fCrc, 16);
    const frameChunk = fbw.toUint8Array();
    if (typeof opts.onChunk === "function") opts.onChunk(frameChunk, frameIdx);
    yield frameChunk;
  }
}

/**
 * Incremental O(blockSize)-memory RFC 9639 FLAC stream encoder (V23-6).
 * Supports full 36-bit totalSamples (> 16 days @ 48 kHz) and multi-byte UTF-8 frame numbers
 * so long-form renders (> 1 hour) stream with zero duration caps or memory blow-up.
 */
export function createIncrementalFlacEncoder({
  sampleRate = 48000,
  channels = 2,
  bitsPerSample = 24,
  blockSize = 4096,
  totalSamples = 0,
  useLpc = true,
  lpcOrders = [4, 8, 12],
  maxPartitionOrder = 4,
  md5 = null,
} = {}) {
  const numCh = Math.max(1, Math.min(8, Math.round(channels)));
  const bps = bitsPerSample === 16 ? 16 : 24;
  const bs = Math.max(16, Math.min(65535, Math.round(blockSize)));
  const stdSrCode = STD_SAMPLE_RATES.get(sampleRate) ?? 0;
  const bpsCode = bps === 16 ? 4 : 6;
  const md5Bytes = md5 && md5.length === 16 ? md5 : new Uint8Array(16);

  let frameIdx = 0;
  let samplesEncoded = 0;

  return {
    get framesEncoded() { return frameIdx; },
    get samplesEncoded() { return samplesEncoded; },

    headerChunk() {
      const hdr = new BitWriter(64);
      hdr.writeBytes(new Uint8Array([0x66, 0x4c, 0x61, 0x43]));
      hdr.writeBits(1, 1);
      hdr.writeBits(0, 7);
      hdr.writeBits(34, 24);
      hdr.writeBits(bs, 16);
      hdr.writeBits(bs, 16);
      hdr.writeBits(0, 24);
      hdr.writeBits(0, 24);
      hdr.writeBits(sampleRate, 20);
      hdr.writeBits(numCh - 1, 3);
      hdr.writeBits(bps - 1, 5);
      hdr.writeBits(Math.floor(totalSamples / 0x100000000), 4);
      hdr.writeBits(totalSamples >>> 0, 32);
      hdr.writeBytes(md5Bytes);
      return hdr.toUint8Array();
    },

    encodeBlock(blockChannels) {
      const len = blockChannels[0].length;
      const fbw = new BitWriter(Math.max(512, len * numCh * 4));
      const bsCode = STD_BLOCK_SIZES.get(len) ?? (len <= 256 ? 6 : 7);

      fbw.writeBits(0x3ffe, 14);
      fbw.writeBits(0, 1);
      fbw.writeBits(0, 1);
      fbw.writeBits(bsCode, 4);
      let srCode = stdSrCode;
      if (srCode === 0) srCode = (sampleRate % 1000 === 0 && sampleRate / 1000 < 256) ? 12 : (sampleRate < 65536 ? 13 : 14);
      fbw.writeBits(srCode, 4);

      let chAssign = numCh - 1;
      let subInputs, subBps;
      if (numCh === 2) {
        const L = blockChannels[0], R = blockChannels[1];
        const M = new Int32Array(len), S = new Int32Array(len);
        let lrAbs = 0, msAbs = 0;
        for (let i = 0; i < len; i++) {
          const l = L[i], r = R[i];
          const m = Math.floor((l + r) / 2);
          const s = l - r;
          M[i] = m; S[i] = s;
          lrAbs += Math.abs(l) + Math.abs(r);
          msAbs += Math.abs(m) + Math.abs(s);
        }
        if (msAbs < lrAbs) { chAssign = 10; subInputs = [M, S]; subBps = [bps, bps + 1]; }
        else { chAssign = 1; subInputs = [L, R]; subBps = [bps, bps]; }
      } else {
        subInputs = blockChannels;
        subBps = new Array(numCh).fill(bps);
      }

      fbw.writeBits(chAssign, 4);
      fbw.writeBits(bpsCode, 3);
      fbw.writeBits(0, 1);
      writeUtf8FrameNumber(fbw, frameIdx);
      if (bsCode === 6) fbw.writeBits(len - 1, 8);
      else if (bsCode === 7) fbw.writeBits(len - 1, 16);
      if (srCode === 12) fbw.writeBits(sampleRate / 1000, 8);
      else if (srCode === 13) fbw.writeBits(sampleRate, 16);
      else if (srCode === 14) fbw.writeBits(Math.round(sampleRate / 10), 16);

      const hCrc = flacCrc8(fbw.buf, 0, fbw.byteLen);
      fbw.writeBits(hCrc, 8);

      for (let c = 0; c < numCh; c++) {
        encodeSubframe(fbw, subInputs[c], subBps[c], useLpc, lpcOrders, maxPartitionOrder);
      }
      fbw.alignToByte();
      const fCrc = flacCrc16(fbw.buf, 0, fbw.byteLen);
      fbw.writeBits(fCrc, 16);

      frameIdx++;
      samplesEncoded += len;
      return fbw.toUint8Array();
    },
  };
}
