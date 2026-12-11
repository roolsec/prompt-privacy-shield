import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { keccak256, sha256 } from "../../src/core/detectors/wallets.js";
import { detectPrivacyMatches, redactText, unmaskText } from "../../src/core/index.js";

const BTC_BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const XRP_BASE58 = "rpshnaf39wBUDNEGHJKLM4PQRST7VWXYZ2bcdeCg65jkm8oFqi1tuvAxyz";
const BECH32_CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";

function encodeBase58(bytes: Uint8Array, alphabet: string): string {
  let leadingZeros = 0;
  while (leadingZeros < bytes.length && bytes[leadingZeros] === 0) {
    leadingZeros += 1;
  }

  const digits: number[] = [];
  for (let i = leadingZeros; i < bytes.length; i += 1) {
    let carry = bytes[i]!;
    for (let j = 0; j < digits.length; j += 1) {
      carry += digits[j]! << 8;
      digits[j] = carry % 58;
      carry = Math.floor(carry / 58);
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = Math.floor(carry / 58);
    }
  }

  let out = alphabet[0]!.repeat(leadingZeros);
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    out += alphabet[digits[i]!];
  }
  return out;
}

function makeBase58Check(version: number, hash20: Uint8Array, alphabet: string): string {
  const payload = new Uint8Array(21);
  payload[0] = version;
  payload.set(hash20, 1);

  const first = createHash("sha256").update(payload).digest();
  const second = createHash("sha256").update(first).digest();

  const full = new Uint8Array(25);
  full.set(payload, 0);
  full.set(second.subarray(0, 4), 21);
  return encodeBase58(full, alphabet);
}

function makeBase58Check2Byte(versionHi: number, versionLo: number, hash20: Uint8Array): string {
  const payload = new Uint8Array(22);
  payload[0] = versionHi;
  payload[1] = versionLo;
  payload.set(hash20, 2);

  const first = createHash("sha256").update(payload).digest();
  const second = createHash("sha256").update(first).digest();

  const full = new Uint8Array(26);
  full.set(payload, 0);
  full.set(second.subarray(0, 4), 22);
  return encodeBase58(full, BTC_BASE58);
}

function encodeMoneroAddress(networkByte: number, payloadBytes: Uint8Array): string {
  const raw = new Uint8Array(1 + payloadBytes.length + 4);
  raw[0] = networkByte;
  raw.set(payloadBytes, 1);
  const checksum = keccak256(raw.subarray(0, 1 + payloadBytes.length));
  raw.set(checksum.subarray(0, 4), 1 + payloadBytes.length);

  const BLOCK_SIZES = [0, 2, 3, 5, 6, 7, 9, 10, 11];
  let out = "";
  for (let offset = 0; offset < raw.length; offset += 8) {
    const slice = raw.subarray(offset, Math.min(offset + 8, raw.length));
    const encodedLen = BLOCK_SIZES[slice.length]!;
    const encoded = encodeBase58(slice, BTC_BASE58);
    out += encoded.padStart(encodedLen, BTC_BASE58[0]!);
  }
  return out;
}

function makeTonFriendly(tag: number, workchain: number, hash32: Uint8Array, urlSafe: boolean): string {
  const raw = new Uint8Array(36);
  raw[0] = tag;
  raw[1] = workchain & 0xff;
  raw.set(hash32, 2);

  let crc = 0;
  for (let i = 0; i < 34; i += 1) {
    crc ^= raw[i]! << 8;
    for (let b = 0; b < 8; b += 1) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  raw[34] = (crc >>> 8) & 0xff;
  raw[35] = crc & 0xff;

  const b64 = Buffer.from(raw).toString("base64");
  return urlSafe ? b64.replace(/\+/g, "-").replace(/\//g, "_") : b64;
}

function encodeBech32(hrp: string, data5: number[], encoding: "bech32" | "bech32m"): string {
  const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  const polymod = (vals: number[]): number => {
    let chk = 1;
    for (const v of vals) {
      const top = chk >>> 25;
      chk = ((chk & 0x1ffffff) << 5) ^ v;
      for (let i = 0; i < 5; i += 1) {
        if ((top >>> i) & 1) chk ^= GEN[i]!;
      }
    }
    return chk >>> 0;
  };
  const hrpExpand = [...hrp].map((c) => c.charCodeAt(0) >>> 5).concat([0], [...hrp].map((c) => c.charCodeAt(0) & 31));
  const specConst = encoding === "bech32" ? 1 : 0x2bc830a3;
  const mod = polymod([...hrpExpand, ...data5, 0, 0, 0, 0, 0, 0]) ^ specConst;
  const checksum = Array.from({ length: 6 }, (_, p) => (mod >>> (5 * (5 - p))) & 31);
  return `${hrp}1${[...data5, ...checksum].map((v) => BECH32_CHARSET[v]).join("")}`;
}

function toFiveBit(bytes: Uint8Array): number[] {
  const out: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const byte of bytes) {
    acc = (acc << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out.push((acc >>> bits) & 31);
    }
  }
  if (bits > 0) {
    out.push((acc << (5 - bits)) & 31);
  }
  return out;
}

function mutateLastChar(addr: string): string {
  const last = addr[addr.length - 1]!;
  const replacement = last === "a" ? "b" : "a";
  return `${addr.slice(0, -1)}${replacement}`;
}

describe("core cryptocurrency wallet detection and checksum verification", () => {
  it("matches Node OpenSSL SHA-256 bit-for-bit", () => {
    for (const sample of ["", "abc", "PromptPrivacyShield wallet checksum check 2026"]) {
      const input = new Uint8Array(Buffer.from(sample, "utf8"));
      const expected = new Uint8Array(createHash("sha256").update(input).digest());
      assert.deepEqual(sha256(input), expected);
    }
  });

  it("matches official Keccak-256 reference vectors", () => {
    const toHex = (bytes: Uint8Array): string => Buffer.from(bytes).toString("hex");
    assert.equal(
      toHex(keccak256(new Uint8Array(0))),
      "c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470"
    );
    assert.equal(
      toHex(keccak256(new Uint8Array(Buffer.from("abc", "utf8")))),
      "4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45"
    );
  });

  it("detects EVM (EIP-55/lower/upper), BTC, BCH, TRON, LTC, DOGE, XRP, TON, Cardano, Cosmos, Zcash, Monero, and Solana", () => {
    const hash20 = new Uint8Array(20);
    for (let i = 0; i < 20; i += 1) hash20[i] = (i * 17 + 5) & 0xff;
    const hash32 = new Uint8Array(32);
    for (let i = 0; i < 32; i += 1) hash32[i] = (i * 29 + 11) & 0xff;
    const keys64 = new Uint8Array(64);
    for (let i = 0; i < 64; i += 1) keys64[i] = (i * 13 + 7) & 0xff;
    const keys72 = new Uint8Array(72);
    keys72.set(keys64, 0);
    for (let i = 64; i < 72; i += 1) keys72[i] = (i * 7 + 3) & 0xff;

    const evmMixed = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
    const evmLower = "0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed";
    const evmUpper = "0x5AAEB6053F3E94C9B9A09F33669435E7EF1BEAED";
    const btcP2pkh = "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa";
    const btcP2sh = "3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy";
    const btcBech32 = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4";
    const btcTaproot = "bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0";
    const bchCashAddr = "bitcoincash:qpm2qsznhks23z7629mms6s4cwef74vcwvy22gdx6a";
    const tronAddr = makeBase58Check(0x41, hash20, BTC_BASE58);
    const ltcLegacy = makeBase58Check(0x30, hash20, BTC_BASE58);
    const ltcBech32 = encodeBech32("ltc", [0, ...toFiveBit(hash20)], "bech32");
    const dogeAddr = makeBase58Check(0x1e, hash20, BTC_BASE58);
    const xrpAddr = makeBase58Check(0x00, hash20, XRP_BASE58);
    const tonFriendly = makeTonFriendly(0x51, 0x00, hash32, true);
    const tonRaw = `0:${Buffer.from(hash32).toString("hex")}`;
    const cardanoAddr = encodeBech32("addr", toFiveBit(new Uint8Array(29).fill(0x2a)), "bech32");
    const cosmosAddr = encodeBech32("cosmos", toFiveBit(hash20), "bech32");
    const zcashT1 = makeBase58Check2Byte(0x1c, 0xb8, hash20);
    const zcashT3 = makeBase58Check2Byte(0x1c, 0xbd, hash20);
    const zcashSapling = encodeBech32("zs", toFiveBit(new Uint8Array(43).fill(0x4b)), "bech32");
    const zcashUnified = encodeBech32("u", toFiveBit(new Uint8Array(64).fill(0x5c)), "bech32m");
    const xmrStandard = encodeMoneroAddress(18, keys64);
    const xmrSubaddress = encodeMoneroAddress(42, keys64);
    const xmrIntegrated = encodeMoneroAddress(19, keys72);
    const solStandalone = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
    const solLabeled = "So11111111111111111111111111111111111111112";

    assert.equal(xmrStandard.length, 95);
    assert.equal(xmrSubaddress.length, 95);
    assert.equal(xmrIntegrated.length, 106);

    const text = [
      `EVM: ${evmMixed}, ${evmLower}, ${evmUpper}`,
      `BTC: ${btcP2pkh}, ${btcP2sh}, ${btcBech32}, ${btcTaproot}`,
      `BCH: ${bchCashAddr}`,
      `TRON: ${tronAddr}`,
      `LTC: ${ltcLegacy}, ${ltcBech32}`,
      `DOGE: ${dogeAddr}`,
      `XRP: ${xrpAddr}`,
      `TON: ${tonFriendly} and raw ${tonRaw}`,
      `ADA: ${cardanoAddr}`,
      `ATOM: ${cosmosAddr}`,
      `ZEC: ${zcashT1}, ${zcashT3}, ${zcashSapling}, ${zcashUnified}`,
      `XMR: ${xmrStandard}, ${xmrSubaddress}, ${xmrIntegrated}`,
      `SOL standalone: ${solStandalone}`,
      `Solana wallet: ${solLabeled}`,
    ].join("\n");

    const { maskedText, entries } = redactText(text);
    const entryValues = new Set(entries.map((e) => e.original));

    for (const expected of [
      evmMixed,
      evmLower,
      evmUpper,
      btcP2pkh,
      btcP2sh,
      btcBech32,
      btcTaproot,
      bchCashAddr,
      tronAddr,
      ltcLegacy,
      ltcBech32,
      dogeAddr,
      xrpAddr,
      tonFriendly,
      tonRaw,
      cardanoAddr,
      cosmosAddr,
      zcashT1,
      zcashT3,
      zcashSapling,
      zcashUnified,
      xmrStandard,
      xmrSubaddress,
      xmrIntegrated,
      solStandalone,
      solLabeled,
    ]) {
      assert.equal(entryValues.has(expected), true, `Expected wallet match for ${expected}`);
      assert.equal(maskedText.includes(expected), false, `Expected redacted text not to leak ${expected}`);
    }

    assert.equal(entries.every((e) => e.category === "WALLET"), true);
    assert.match(maskedText, /MASK-WALLET-[A-Z2-7]{12}/);

    const lookup = new Map(entries.map((e) => [e.token, e]));
    assert.equal(unmaskText(maskedText, lookup), text);
  });

  it("rejects corrupted checksums, burn addresses, tx hashes, and mixed-case Bech32/CashAddr", () => {
    const hash20 = new Uint8Array(20).fill(0x33);
    const hash32 = new Uint8Array(32).fill(0x44);
    const keys64 = new Uint8Array(64).fill(0x55);
    const keys72 = new Uint8Array(72).fill(0x66);

    const invalidSamples = [
      mutateLastChar("1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa"),
      mutateLastChar("3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy"),
      mutateLastChar("bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4"),
      mutateLastChar("bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0"),
      mutateLastChar("bitcoincash:qpm2qsznhks23z7629mms6s4cwef74vcwvy22gdx6a"),
      mutateLastChar(makeBase58Check(0x41, hash20, BTC_BASE58)),
      mutateLastChar(makeBase58Check(0x00, hash20, XRP_BASE58)),
      mutateLastChar(makeTonFriendly(0x51, 0x00, hash32, true)),
      "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeD",
      mutateLastChar(makeBase58Check2Byte(0x1c, 0xb8, hash20)),
      mutateLastChar(makeBase58Check2Byte(0x1c, 0xbd, hash20)),
      mutateLastChar(encodeBech32("zs", toFiveBit(new Uint8Array(43).fill(0x4b)), "bech32")),
      mutateLastChar(encodeBech32("u", toFiveBit(new Uint8Array(64).fill(0x5c)), "bech32m")),
      mutateLastChar(encodeMoneroAddress(18, keys64)),
      mutateLastChar(encodeMoneroAddress(42, keys64)),
      mutateLastChar(encodeMoneroAddress(19, keys72)),
      "Bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4",
      "bitcoincash:Qpm2qsznhks23z7629mms6s4cwef74vcwvy22gdx6a",
      "0x0000000000000000000000000000000000000000",
      "0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef",
      "0:0000000000000000000000000000000000000000000000000000000000000000",
      "550e8400-e29b-41d4-a716-446655440000",
    ];

    for (const bad of invalidSamples) {
      const matches = detectPrivacyMatches(bad).filter((m) => m.category === "WALLET");
      assert.equal(matches.length, 0, `Expected invalid sample not to match WALLET: ${bad}`);
    }
  });

  it("preserves URL/KEY priorities and respects disabledCategories and excludedValues", () => {
    const evm = "0xAb5801a7D398351b8bE11C439e05C5B3259aeC9B";
    const sol = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";

    const urlMatches = detectPrivacyMatches(`Check https://explorer.acme.internal/address/${evm}`);
    assert.deepEqual(
      urlMatches.map((m) => [m.category, m.value]),
      [["URL", `https://explorer.acme.internal/address/${evm}`]]
    );

    const keyMatches = detectPrivacyMatches(`api_key=${sol}`);
    assert.deepEqual(
      keyMatches.map((m) => [m.category, m.value]),
      [["KEY", sol]]
    );

    const disabled = detectPrivacyMatches(`${evm} ${sol}`, {
      disabledCategories: ["WALLET"],
    });
    assert.equal(disabled.length, 0);

    const excluded = detectPrivacyMatches(`${evm} ${sol}`, {
      excludedValues: [evm],
    });
    assert.deepEqual(
      excluded.map((m) => [m.category, m.value]),
      [["WALLET", sol]]
    );
  });
});
