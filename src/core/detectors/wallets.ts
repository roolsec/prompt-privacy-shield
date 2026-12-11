import { execGlobal, extractCaptureSpan } from "../regex-utils.js";
import type { DetectionCandidate } from "../types.js";

const BTC_BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const XRP_BASE58_ALPHABET = "rpshnaf39wBUDNEGHJKLM4PQRST7VWXYZ2bcdeCg65jkm8oFqi1tuvAxyz";
const BECH32_CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";

function buildCharMap(alphabet: string): ReadonlyMap<number, number> {
  const map = new Map<number, number>();
  for (let i = 0; i < alphabet.length; i += 1) {
    map.set(alphabet.charCodeAt(i), i);
  }
  return map;
}

const BTC_BASE58_MAP = buildCharMap(BTC_BASE58_ALPHABET);
const XRP_BASE58_MAP = buildCharMap(XRP_BASE58_ALPHABET);
const BECH32_MAP = buildCharMap(BECH32_CHARSET);

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr32(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

export function sha256(data: Uint8Array): Uint8Array {
  const bitLen = data.length * 8;
  const paddedLen = (data.length + 9 + 63) & ~63;
  const padded = new Uint8Array(paddedLen);
  padded.set(data, 0);
  padded[data.length] = 0x80;

  const hiBits = Math.floor(bitLen / 0x100000000);
  const loBits = bitLen >>> 0;
  padded[paddedLen - 8] = (hiBits >>> 24) & 0xff;
  padded[paddedLen - 7] = (hiBits >>> 16) & 0xff;
  padded[paddedLen - 6] = (hiBits >>> 8) & 0xff;
  padded[paddedLen - 5] = hiBits & 0xff;
  padded[paddedLen - 4] = (loBits >>> 24) & 0xff;
  padded[paddedLen - 3] = (loBits >>> 16) & 0xff;
  padded[paddedLen - 2] = (loBits >>> 8) & 0xff;
  padded[paddedLen - 1] = loBits & 0xff;

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      const idx = offset + i * 4;
      w[i] =
        (((padded[idx] ?? 0) << 24) |
          ((padded[idx + 1] ?? 0) << 16) |
          ((padded[idx + 2] ?? 0) << 8) |
          (padded[idx + 3] ?? 0)) >>>
        0;
    }
    for (let i = 16; i < 64; i += 1) {
      const w15 = w[i - 15] ?? 0;
      const w2 = w[i - 2] ?? 0;
      const s0 = (rotr32(w15, 7) ^ rotr32(w15, 18) ^ (w15 >>> 3)) >>> 0;
      const s1 = (rotr32(w2, 17) ^ rotr32(w2, 19) ^ (w2 >>> 10)) >>> 0;
      w[i] = ((w[i - 16] ?? 0) + s0 + (w[i - 7] ?? 0) + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const S1 = (rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25)) >>> 0;
      const ch = ((e & f) ^ (~e & g)) >>> 0;
      const temp1 = (h + S1 + ch + (SHA256_K[i] ?? 0) + (w[i] ?? 0)) >>> 0;
      const S0 = (rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22)) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const words = [h0, h1, h2, h3, h4, h5, h6, h7];
  for (let i = 0; i < 8; i += 1) {
    const word = words[i] ?? 0;
    out[i * 4] = (word >>> 24) & 0xff;
    out[i * 4 + 1] = (word >>> 16) & 0xff;
    out[i * 4 + 2] = (word >>> 8) & 0xff;
    out[i * 4 + 3] = word & 0xff;
  }
  return out;
}

function doubleSha256(data: Uint8Array): Uint8Array {
  return sha256(sha256(data));
}

// Keccak-f[1600] lanes are held as (lo, hi) 32-bit pairs to stay within ES2022 without BigInt in the hot loop.
const KECCAK_ROUND_LO = new Uint32Array([
  0x00000001, 0x00008082, 0x0000808a, 0x80008000, 0x0000808b, 0x80000001, 0x80008081, 0x00008009,
  0x0000008a, 0x00000088, 0x80008009, 0x8000000a, 0x8000808b, 0x0000008b, 0x00008089, 0x00008003,
  0x00008002, 0x00000080, 0x0000800a, 0x8000000a, 0x80008081, 0x00008080, 0x80000001, 0x80008008,
]);
const KECCAK_ROUND_HI = new Uint32Array([
  0x00000000, 0x00000000, 0x80000000, 0x80000000, 0x00000000, 0x00000000, 0x80000000, 0x80000000,
  0x00000000, 0x00000000, 0x00000000, 0x00000000, 0x00000000, 0x80000000, 0x80000000, 0x80000000,
  0x80000000, 0x80000000, 0x00000000, 0x80000000, 0x80000000, 0x80000000, 0x00000000, 0x80000000,
]);
const KECCAK_ROTATIONS = [
  0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43, 25, 39, 41, 45, 15, 21, 8, 18, 2, 61, 56, 14,
];
const KECCAK_PI_TARGET = Array.from({ length: 25 }, (_, i) => {
  const x = i % 5;
  const y = Math.floor(i / 5);
  return y + 5 * ((2 * x + 3 * y) % 5);
});
const KECCAK256_RATE = 136;

function keccakF1600(lo: Uint32Array, hi: Uint32Array): void {
  const cLo = new Uint32Array(5);
  const cHi = new Uint32Array(5);
  const bLo = new Uint32Array(25);
  const bHi = new Uint32Array(25);

  for (let round = 0; round < 24; round += 1) {
    for (let x = 0; x < 5; x += 1) {
      cLo[x] =
        (lo[x] ?? 0) ^ (lo[x + 5] ?? 0) ^ (lo[x + 10] ?? 0) ^ (lo[x + 15] ?? 0) ^ (lo[x + 20] ?? 0);
      cHi[x] =
        (hi[x] ?? 0) ^ (hi[x + 5] ?? 0) ^ (hi[x + 10] ?? 0) ^ (hi[x + 15] ?? 0) ^ (hi[x + 20] ?? 0);
    }
    for (let x = 0; x < 5; x += 1) {
      const nLo = cLo[(x + 1) % 5] ?? 0;
      const nHi = cHi[(x + 1) % 5] ?? 0;
      const dLo = (cLo[(x + 4) % 5] ?? 0) ^ ((nLo << 1) | (nHi >>> 31));
      const dHi = (cHi[(x + 4) % 5] ?? 0) ^ ((nHi << 1) | (nLo >>> 31));
      for (let y = 0; y < 25; y += 5) {
        lo[x + y] = (lo[x + y] ?? 0) ^ dLo;
        hi[x + y] = (hi[x + y] ?? 0) ^ dHi;
      }
    }

    for (let i = 0; i < 25; i += 1) {
      const aLo = lo[i] ?? 0;
      const aHi = hi[i] ?? 0;
      const n = KECCAK_ROTATIONS[i] ?? 0;
      const target = KECCAK_PI_TARGET[i] ?? 0;
      if (n === 0) {
        bLo[target] = aLo;
        bHi[target] = aHi;
      } else if (n < 32) {
        bLo[target] = (aLo << n) | (aHi >>> (32 - n));
        bHi[target] = (aHi << n) | (aLo >>> (32 - n));
      } else if (n === 32) {
        bLo[target] = aHi;
        bHi[target] = aLo;
      } else {
        const m = n - 32;
        bLo[target] = (aHi << m) | (aLo >>> (32 - m));
        bHi[target] = (aLo << m) | (aHi >>> (32 - m));
      }
    }

    for (let y = 0; y < 25; y += 5) {
      for (let x = 0; x < 5; x += 1) {
        const i1 = ((x + 1) % 5) + y;
        const i2 = ((x + 2) % 5) + y;
        lo[x + y] = (bLo[x + y] ?? 0) ^ (~(bLo[i1] ?? 0) & (bLo[i2] ?? 0));
        hi[x + y] = (bHi[x + y] ?? 0) ^ (~(bHi[i1] ?? 0) & (bHi[i2] ?? 0));
      }
    }

    lo[0] = (lo[0] ?? 0) ^ (KECCAK_ROUND_LO[round] ?? 0);
    hi[0] = (hi[0] ?? 0) ^ (KECCAK_ROUND_HI[round] ?? 0);
  }
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] ?? 0) |
      ((bytes[offset + 1] ?? 0) << 8) |
      ((bytes[offset + 2] ?? 0) << 16) |
      ((bytes[offset + 3] ?? 0) << 24)) >>>
    0
  );
}

/** Original Keccak-256 (0x01 domain padding) as used by Ethereum EIP-55 and Monero, not NIST SHA3-256. */
export function keccak256(data: Uint8Array): Uint8Array {
  const lo = new Uint32Array(25);
  const hi = new Uint32Array(25);
  const padded = new Uint8Array((Math.floor(data.length / KECCAK256_RATE) + 1) * KECCAK256_RATE);
  padded.set(data, 0);
  padded[data.length] = 0x01;
  padded[padded.length - 1] = (padded[padded.length - 1] ?? 0) | 0x80;

  for (let offset = 0; offset < padded.length; offset += KECCAK256_RATE) {
    for (let lane = 0; lane < KECCAK256_RATE / 8; lane += 1) {
      const p = offset + lane * 8;
      lo[lane] = (lo[lane] ?? 0) ^ readUint32LE(padded, p);
      hi[lane] = (hi[lane] ?? 0) ^ readUint32LE(padded, p + 4);
    }
    keccakF1600(lo, hi);
  }

  const out = new Uint8Array(32);
  for (let lane = 0; lane < 4; lane += 1) {
    const l = lo[lane] ?? 0;
    const h = hi[lane] ?? 0;
    for (let b = 0; b < 4; b += 1) {
      out[lane * 8 + b] = (l >>> (8 * b)) & 0xff;
      out[lane * 8 + 4 + b] = (h >>> (8 * b)) & 0xff;
    }
  }
  return out;
}

function asciiBytes(value: string): Uint8Array {
  const bytes = new Uint8Array(value.length);
  for (let i = 0; i < value.length; i += 1) {
    bytes[i] = value.charCodeAt(i) & 0xff;
  }
  return bytes;
}

function decodeBase58(input: string, map: ReadonlyMap<number, number>, zeroCharCode: number): Uint8Array | null {
  if (input.length === 0) return null;

  let leadingZeros = 0;
  while (leadingZeros < input.length && input.charCodeAt(leadingZeros) === zeroCharCode) {
    leadingZeros += 1;
  }

  const bytes: number[] = [];
  for (let i = 0; i < input.length; i += 1) {
    const digit = map.get(input.charCodeAt(i));
    if (digit === undefined) return null;

    let carry = digit;
    for (let j = 0; j < bytes.length; j += 1) {
      carry += (bytes[j] ?? 0) * 58;
      bytes[j] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }

  for (let i = 0; i < leadingZeros; i += 1) {
    bytes.push(0);
  }

  bytes.reverse();
  return new Uint8Array(bytes);
}

function verifyBase58Check(
  input: string,
  map: ReadonlyMap<number, number>,
  zeroCharCode: number,
  expectedLength: number,
  allowedVersions: ReadonlySet<number>,
  versionLength: 1 | 2 = 1
): boolean {
  const bytes = decodeBase58(input, map, zeroCharCode);
  if (!bytes || bytes.length !== expectedLength) return false;
  const version =
    versionLength === 2 ? ((bytes[0] ?? 0) << 8) | (bytes[1] ?? 0) : (bytes[0] ?? -1);
  if (!allowedVersions.has(version)) return false;

  const payloadEnd = expectedLength - 4;
  const checksum = doubleSha256(bytes.subarray(0, payloadEnd));
  for (let i = 0; i < 4; i += 1) {
    if (checksum[i] !== bytes[payloadEnd + i]) {
      return false;
    }
  }
  return true;
}

function isSingleCase(str: string): boolean {
  return str === str.toLowerCase() || str === str.toUpperCase();
}

function bech32Polymod(values: readonly number[]): number {
  const GEN0 = 0x3b6a57b2;
  const GEN1 = 0x26508e6d;
  const GEN2 = 0x1ea119fa;
  const GEN3 = 0x3d4233dd;
  const GEN4 = 0x2a1462b3;

  let chk = 1;
  for (let idx = 0; idx < values.length; idx += 1) {
    const v = values[idx] ?? 0;
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    if ((top & 1) !== 0) chk ^= GEN0;
    if ((top & 2) !== 0) chk ^= GEN1;
    if ((top & 4) !== 0) chk ^= GEN2;
    if ((top & 8) !== 0) chk ^= GEN3;
    if ((top & 16) !== 0) chk ^= GEN4;
  }
  return chk >>> 0;
}

function hrpExpand(hrp: string): number[] {
  const ret: number[] = [];
  for (let i = 0; i < hrp.length; i += 1) {
    ret.push(hrp.charCodeAt(i) >>> 5);
  }
  ret.push(0);
  for (let i = 0; i < hrp.length; i += 1) {
    ret.push(hrp.charCodeAt(i) & 31);
  }
  return ret;
}

function convertBits(
  data: readonly number[],
  fromBits: number,
  toBits: number,
  pad: boolean
): number[] | null {
  let acc = 0;
  let bits = 0;
  const maxv = (1 << toBits) - 1;
  const result: number[] = [];

  for (let i = 0; i < data.length; i += 1) {
    const value = data[i];
    if (value === undefined || value < 0 || (value >> fromBits) !== 0) {
      return null;
    }
    acc = (acc << fromBits) | value;
    bits += fromBits;
    while (bits >= toBits) {
      bits -= toBits;
      result.push((acc >> bits) & maxv);
    }
  }

  if (pad) {
    if (bits > 0) {
      result.push((acc << (toBits - bits)) & maxv);
    }
  } else if (bits >= fromBits || ((acc << (toBits - bits)) & maxv) !== 0) {
    return null;
  }

  return result;
}

interface VerifiedBech32 {
  hrp: string;
  data: number[];
  encoding: "bech32" | "bech32m";
}

function verifyBech32(
  input: string,
  mode: "bech32" | "bech32m" | "either"
): VerifiedBech32 | null {
  if (!isSingleCase(input)) return null;
  const lower = input.toLowerCase();
  const sepIdx = lower.lastIndexOf("1");
  if (sepIdx < 1 || sepIdx + 7 > lower.length) return null;

  const hrp = lower.slice(0, sepIdx);
  for (let i = 0; i < hrp.length; i += 1) {
    const code = hrp.charCodeAt(i);
    if (code < 33 || code > 126) return null;
  }

  const dataPart = lower.slice(sepIdx + 1);
  const data: number[] = [];
  for (let i = 0; i < dataPart.length; i += 1) {
    const val = BECH32_MAP.get(dataPart.charCodeAt(i));
    if (val === undefined) return null;
    data.push(val);
  }

  const polymod = bech32Polymod([...hrpExpand(hrp), ...data]);
  const encoding =
    polymod === 1 ? "bech32" : polymod === 0x2bc830a3 ? "bech32m" : null;
  if (!encoding) return null;
  if (mode !== "either" && encoding !== mode) return null;

  return {
    hrp,
    data: data.slice(0, -6),
    encoding,
  };
}

const SEGWIT_HRPS = new Set(["bc", "tb", "ltc"]);

function isValidKnownBech32Address(input: string): boolean {
  const verified = verifyBech32(input, "either");
  if (!verified) return false;

  if (verified.hrp === "zs") {
    // Zcash Sapling: 11-byte diversifier + 32-byte pk_d.
    if (verified.encoding !== "bech32") return false;
    const payload = convertBits(verified.data, 5, 8, false);
    return payload !== null && payload.length === 43;
  }

  if (SEGWIT_HRPS.has(verified.hrp)) {
    const version = verified.data[0];
    if (version === undefined || version > 16) return false;
    if (version === 0 && verified.encoding !== "bech32") return false;
    if (version >= 1 && verified.encoding !== "bech32m") return false;

    const program = convertBits(verified.data.slice(1), 5, 8, false);
    if (!program || program.length < 2 || program.length > 40) return false;
    if (version === 0 && program.length !== 20 && program.length !== 32) {
      return false;
    }
    return true;
  }

  // Non-SegWit Bech32 ecosystem chains (Cardano, Cosmos SDK, etc.).
  return verified.encoding === "bech32" && verified.data.length >= 32;
}

function isValidZcashUnifiedAddress(input: string): boolean {
  const verified = verifyBech32(input, "bech32m");
  if (!verified || verified.hrp !== "u") return false;
  const payload = convertBits(verified.data, 5, 8, false);
  return payload !== null && payload.length >= 48;
}

function isValidEvmAddress(value: string): boolean {
  if (ALL_SAME_EVM_RE.test(value)) return false;
  const hex = value.slice(2);
  const lower = hex.toLowerCase();
  if (hex === lower || hex === hex.toUpperCase()) return true;

  // Mixed case is an EIP-55 checksum claim and must verify exactly.
  const hash = keccak256(asciiBytes(lower));
  for (let i = 0; i < 40; i += 1) {
    const code = hex.charCodeAt(i);
    const isUpper = code >= 65 && code <= 70;
    const isLower = code >= 97 && code <= 102;
    if (!isUpper && !isLower) continue;
    const byte = hash[i >> 1] ?? 0;
    const nibble = i % 2 === 0 ? byte >>> 4 : byte & 0x0f;
    if ((nibble >= 8) !== isUpper) return false;
  }
  return true;
}

const MONERO_ENCODED_BLOCK_SIZES = [0, 2, 3, 5, 6, 7, 9, 10, 11];

function decodeMoneroBase58(input: string): Uint8Array | null {
  const fullBlocks = Math.floor(input.length / 11);
  const lastLen = input.length % 11;
  const lastBytes = MONERO_ENCODED_BLOCK_SIZES.indexOf(lastLen);
  if (lastBytes < 0) return null;

  const out = new Uint8Array(fullBlocks * 8 + lastBytes);
  for (let block = 0; block <= fullBlocks; block += 1) {
    const isFull = block < fullBlocks;
    const len = isFull ? 11 : lastLen;
    const byteCount = isFull ? 8 : lastBytes;
    if (len === 0) continue;

    let num = 0n;
    for (let i = block * 11; i < block * 11 + len; i += 1) {
      const digit = BTC_BASE58_MAP.get(input.charCodeAt(i));
      if (digit === undefined) return null;
      num = num * 58n + BigInt(digit);
    }
    if (num >> BigInt(byteCount * 8) !== 0n) return null;

    for (let b = byteCount - 1; b >= 0; b -= 1) {
      out[block * 8 + b] = Number(num & 0xffn);
      num >>= 8n;
    }
  }
  return out;
}

// Mainnet network bytes: 18 standard and 42 subaddress (69 bytes), 19 integrated (77 bytes).
const MONERO_NETWORK_BYTES_BY_LENGTH = new Map<number, ReadonlySet<number>>([
  [69, new Set([18, 42])],
  [77, new Set([19])],
]);

function verifyMoneroAddress(input: string): boolean {
  const bytes = decodeMoneroBase58(input);
  if (!bytes) return false;
  const allowed = MONERO_NETWORK_BYTES_BY_LENGTH.get(bytes.length);
  if (!allowed || !allowed.has(bytes[0] ?? -1)) return false;

  const payloadEnd = bytes.length - 4;
  const checksum = keccak256(bytes.subarray(0, payloadEnd));
  for (let i = 0; i < 4; i += 1) {
    if (checksum[i] !== bytes[payloadEnd + i]) return false;
  }
  return true;
}

function verifyCashAddr(input: string): boolean {
  if (!isSingleCase(input)) return false;
  const lower = input.toLowerCase();
  const colonIdx = lower.indexOf(":");
  if (colonIdx !== 11 || lower.slice(0, colonIdx) !== "bitcoincash") {
    return false;
  }

  const payload = lower.slice(colonIdx + 1);
  if (payload.length !== 42) return false;

  const prefixValues: number[] = [];
  for (let i = 0; i < 11; i += 1) {
    prefixValues.push(lower.charCodeAt(i) & 0x1f);
  }
  prefixValues.push(0);

  const values: number[] = [...prefixValues];
  for (let i = 0; i < payload.length; i += 1) {
    const val = BECH32_MAP.get(payload.charCodeAt(i));
    if (val === undefined) return false;
    values.push(val);
  }

  let c = 1n;
  for (let i = 0; i < values.length; i += 1) {
    const d = values[i] ?? 0;
    const c0 = c >> 35n;
    c = ((c & 0x07ffffffffn) << 5n) ^ BigInt(d);
    if ((c0 & 0x01n) !== 0n) c ^= 0x98f2bc8e61n;
    if ((c0 & 0x02n) !== 0n) c ^= 0x79b76d99e2n;
    if ((c0 & 0x04n) !== 0n) c ^= 0xf33e5fb3c4n;
    if ((c0 & 0x08n) !== 0n) c ^= 0xae2eabe2a8n;
    if ((c0 & 0x10n) !== 0n) c ^= 0x1e4f43e470n;
  }

  return (c ^ 1n) === 0n;
}

function decodeBase64Unit(code: number): number {
  if (code >= 65 && code <= 90) return code - 65;
  if (code >= 97 && code <= 122) return code - 71;
  if (code >= 48 && code <= 57) return code + 4;
  if (code === 43 || code === 45) return 62;
  if (code === 47 || code === 95) return 63;
  return -1;
}

const TON_VALID_TAGS = new Set([0x11, 0x51, 0x91, 0xd1]);

function verifyTonFriendly(input: string): boolean {
  if (input.length !== 48) return false;
  const hasStd = input.includes("+") || input.includes("/");
  const hasUrl = input.includes("-") || input.includes("_");
  if (hasStd && hasUrl) return false;

  const bytes = new Uint8Array(36);
  for (let i = 0, outIdx = 0; i < 48; i += 4, outIdx += 3) {
    const c0 = decodeBase64Unit(input.charCodeAt(i));
    const c1 = decodeBase64Unit(input.charCodeAt(i + 1));
    const c2 = decodeBase64Unit(input.charCodeAt(i + 2));
    const c3 = decodeBase64Unit(input.charCodeAt(i + 3));
    if (c0 < 0 || c1 < 0 || c2 < 0 || c3 < 0) return false;

    const triple = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    bytes[outIdx] = (triple >>> 16) & 0xff;
    bytes[outIdx + 1] = (triple >>> 8) & 0xff;
    bytes[outIdx + 2] = triple & 0xff;
  }

  const tag = bytes[0] ?? -1;
  const workchain = bytes[1] ?? -1;
  if (!TON_VALID_TAGS.has(tag)) return false;
  if (workchain !== 0x00 && workchain !== 0xff) return false;

  let crc = 0;
  for (let i = 0; i < 34; i += 1) {
    crc ^= (bytes[i] ?? 0) << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  const expected = ((bytes[34] ?? 0) << 8) | (bytes[35] ?? 0);
  return crc === expected;
}

const EVM_RE = /(?<![\p{L}\p{N}_])0x[0-9a-fA-F]{40}(?![\p{L}\p{N}_])/gu;
const ALL_SAME_EVM_RE = /^0x([0-9a-fA-F])\1{39}$/;

const BECH32_RE =
  /(?<![\p{L}\p{N}_])(?:bc|tb|ltc|zs|addr_test|addr|stake_test|stake|cosmos|osmo|celestia|inj|sei|terra|juno|stars|akash)1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{25,103}(?![\p{L}\p{N}_])/giu;

const ZCASH_UNIFIED_RE =
  /(?<![\p{L}\p{N}_])u1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{100,1500}(?![\p{L}\p{N}_])/giu;

const ZCASH_TRANSPARENT_RE =
  /(?<![\p{L}\p{N}_])(t[13][1-9A-HJ-NP-Za-km-z]{33})(?![\p{L}\p{N}_])/gu;

// Two-byte Base58Check versions: t1 (P2PKH 0x1CB8) and t3 (P2SH 0x1CBD).
const ZCASH_TRANSPARENT_VERSIONS: ReadonlySet<number> = new Set([0x1cb8, 0x1cbd]);

const BASE58CHECK_RE =
  /(?<![\p{L}\p{N}_])([13TLMDX][1-9A-HJ-NP-Za-km-z]{24,34})(?![\p{L}\p{N}_])/gu;

const XRP_BASE58_RE =
  /(?<![\p{L}\p{N}_])(r[rpshnaf39wBUDNEGHJKLM4PQRST7VWXYZ2bcdeCg65jkm8oFqi1tuvAxyz]{24,34})(?![\p{L}\p{N}_])/gu;

const TON_FRIENDLY_RE =
  /(?<![\p{L}\p{N}_+/-])[EUk0][Qf][A-Za-z0-9+/_-]{46}(?![\p{L}\p{N}_+/-])/gu;

const TON_RAW_RE =
  /(?<![\p{L}\p{N}_-])(?:-1|0):[0-9a-fA-F]{64}(?![\p{L}\p{N}_])/gu;

const CASHADDR_RE =
  /(?<![\p{L}\p{N}_])bitcoincash:[qp][qpzry9x8gf2tvdw0s3jn54khce6mua7l]{41}(?![\p{L}\p{N}_])/giu;

const MONERO_RE =
  /(?<![\p{L}\p{N}_])[48][1-9A-HJ-NP-Za-km-z]{94}(?:[1-9A-HJ-NP-Za-km-z]{11})?(?![\p{L}\p{N}_])/gu;

const SOLANA_LABELED_RE =
  /(?<![\p{L}\p{N}_])(?:solana|sol|phantom|solflare|spl|wallet|кошел[её]к|адрес[ \t]+кошелька)(?:[ \t]+(?:address|wallet|is))?[ \t]*[:=—–-][ \t]*([1-9A-HJ-NP-Za-km-z]{32,44})(?![\p{L}\p{N}_])/gidu;

const SOLANA_STANDALONE_RE =
  /(?<![\p{L}\p{N}_/+=:-])([1-9A-HJ-NP-Za-km-z]{43,44})(?![\p{L}\p{N}_/+=:-])/gu;

const BASE58_VERSION_BY_PREFIX = new Map<string, ReadonlySet<number>>([
  ["1", new Set([0x00])],
  ["3", new Set([0x05])],
  ["T", new Set([0x41])],
  ["L", new Set([0x30])],
  ["M", new Set([0x32])],
  ["D", new Set([0x1e])],
  ["X", new Set([0x4c])],
]);

const XRP_ALLOWED_VERSIONS: ReadonlySet<number> = new Set([0x00]);
const ALL_ZERO_64_HEX_RE = /:0{64}$/;

interface CharStats {
  digits: number;
  upper: number;
  lower: number;
  hasNonHexLetter: boolean;
}

function analyzeAsciiChars(str: string): CharStats {
  let digits = 0;
  let upper = 0;
  let lower = 0;
  let hasNonHexLetter = false;

  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (code >= 48 && code <= 57) {
      digits += 1;
    } else if (code >= 65 && code <= 90) {
      upper += 1;
      if (code > 70) hasNonHexLetter = true;
    } else if (code >= 97 && code <= 122) {
      lower += 1;
      if (code > 102) hasNonHexLetter = true;
    }
  }

  return { digits, upper, lower, hasNonHexLetter };
}

export function detectWallets(text: string): DetectionCandidate[] {
  const out: DetectionCandidate[] = [];
  const hasDigit = /\d/.test(text);

  if (text.includes("0x")) {
    execGlobal(EVM_RE, text, (match) => {
      const value = match[0];
      if (!value || !isValidEvmAddress(value)) return;
      out.push({
        start: match.index,
        end: match.index + value.length,
        category: "WALLET",
        value,
        priority: 74,
        rule: "wallet.evm",
      });
    });
  }

  if (text.includes("1")) {
    execGlobal(BECH32_RE, text, (match) => {
      const value = match[0];
      if (!value || !isValidKnownBech32Address(value)) return;
      out.push({
        start: match.index,
        end: match.index + value.length,
        category: "WALLET",
        value,
        priority: 74,
        rule: "wallet.bech32",
      });
    });
  }

  if (hasDigit) {
    execGlobal(BASE58CHECK_RE, text, (match) => {
      const value = match[1];
      if (!value) return;
      const stats = analyzeAsciiChars(value);
      if (stats.digits === 0 || stats.upper + stats.lower === 0) return;

      const prefix = value[0];
      const versions = prefix ? BASE58_VERSION_BY_PREFIX.get(prefix) : undefined;
      if (!versions) return;

      if (!verifyBase58Check(value, BTC_BASE58_MAP, 49, 25, versions)) return;

      out.push({
        start: match.index,
        end: match.index + value.length,
        category: "WALLET",
        value,
        priority: 74,
        rule: "wallet.base58check",
      });
    });

    if (text.includes("r")) {
      execGlobal(XRP_BASE58_RE, text, (match) => {
        const value = match[1];
        if (!value) return;
        const stats = analyzeAsciiChars(value);
        if (stats.digits === 0 || stats.upper + stats.lower === 0) return;
        if (!verifyBase58Check(value, XRP_BASE58_MAP, 114, 25, XRP_ALLOWED_VERSIONS)) {
          return;
        }
        out.push({
          start: match.index,
          end: match.index + value.length,
          category: "WALLET",
          value,
          priority: 74,
          rule: "wallet.xrp",
        });
      });
    }

    if (text.includes("t1") || text.includes("t3")) {
      execGlobal(ZCASH_TRANSPARENT_RE, text, (match) => {
        const value = match[1];
        if (
          !value ||
          !verifyBase58Check(value, BTC_BASE58_MAP, 49, 26, ZCASH_TRANSPARENT_VERSIONS, 2)
        ) {
          return;
        }
        out.push({
          start: match.index,
          end: match.index + value.length,
          category: "WALLET",
          value,
          priority: 74,
          rule: "wallet.zcash.transparent",
        });
      });
    }

    if (/[48]/.test(text)) {
      execGlobal(MONERO_RE, text, (match) => {
        const value = match[0];
        if (!value || !verifyMoneroAddress(value)) return;
        out.push({
          start: match.index,
          end: match.index + value.length,
          category: "WALLET",
          value,
          priority: 74,
          rule: "wallet.monero",
        });
      });
    }
  }

  if (text.includes("u1") || text.includes("U1")) {
    execGlobal(ZCASH_UNIFIED_RE, text, (match) => {
      const value = match[0];
      if (!value || !isValidZcashUnifiedAddress(value)) return;
      out.push({
        start: match.index,
        end: match.index + value.length,
        category: "WALLET",
        value,
        priority: 74,
        rule: "wallet.zcash.unified",
      });
    });
  }

  if (/[EUk0][Qf]/.test(text)) {
    execGlobal(TON_FRIENDLY_RE, text, (match) => {
      const value = match[0];
      if (!value || !verifyTonFriendly(value)) return;
      out.push({
        start: match.index,
        end: match.index + value.length,
        category: "WALLET",
        value,
        priority: 74,
        rule: "wallet.ton.friendly",
      });
    });
  }

  if (text.includes("0:") || text.includes("-1:")) {
    execGlobal(TON_RAW_RE, text, (match) => {
      const value = match[0];
      if (!value || ALL_ZERO_64_HEX_RE.test(value)) return;
      out.push({
        start: match.index,
        end: match.index + value.length,
        category: "WALLET",
        value,
        priority: 74,
        rule: "wallet.ton.raw",
      });
    });
  }

  if (/bitcoincash:/i.test(text)) {
    execGlobal(CASHADDR_RE, text, (match) => {
      const value = match[0];
      if (!value || !verifyCashAddr(value)) return;
      out.push({
        start: match.index,
        end: match.index + value.length,
        category: "WALLET",
        value,
        priority: 74,
        rule: "wallet.bch.cashaddr",
      });
    });
  }

  if (
    hasDigit &&
    (text.includes(":") ||
      text.includes("=") ||
      text.includes("-") ||
      text.includes("—") ||
      text.includes("–"))
  ) {
    execGlobal(SOLANA_LABELED_RE, text, (match) => {
      const cap = extractCaptureSpan(match, 1);
      if (!cap) return;
      const decoded = decodeBase58(cap.value, BTC_BASE58_MAP, 49);
      if (!decoded || decoded.length !== 32) return;
      out.push({
        start: cap.start,
        end: cap.end,
        category: "WALLET",
        value: cap.value,
        priority: 73,
        rule: "wallet.solana.labeled",
      });
    });
  }

  if (hasDigit) {
    execGlobal(SOLANA_STANDALONE_RE, text, (match) => {
      const value = match[1];
      if (!value) return;
      const stats = analyzeAsciiChars(value);
      if (
        stats.digits < 3 ||
        stats.upper < 3 ||
        stats.lower < 3 ||
        !stats.hasNonHexLetter
      ) {
        return;
      }
      const decoded = decodeBase58(value, BTC_BASE58_MAP, 49);
      if (!decoded || decoded.length !== 32) return;

      out.push({
        start: match.index,
        end: match.index + value.length,
        category: "WALLET",
        value,
        priority: 73,
        rule: "wallet.solana.standalone",
      });
    });
  }

  return out;
}
