// Amounts, recipients, untrusted labels, and a time-boxed fuzz run over parsers.
import { mockChrome, suite } from "./helpers";
mockChrome();
import { randomKeypair } from "../src/lib/keyring";
import { PublicKey, SystemProgram } from "@solana/web3.js";
import { formatRaw, parseAmount, rawToText } from "../src/lib/format";
import { checkRecipient, classifyRecipient, findLookalike, parseAddress } from "../src/lib/recipient";
import { cleanLabel, hasUnsafeChars } from "../src/lib/text";
import { imitatedToken, KNOWN_TOKENS, parseMetadataAccount } from "../src/lib/tokens";
import { TOKEN_PROGRAM_ID } from "../src/lib/spl";
import { parseSignInInput, buildSignInMessage } from "../src/lib/siws";
import { looksLikeTransactionPayload, parseTransaction } from "../src/lib/txbytes";
import { analyzeTransactions } from "../src/lib/txanalyze";
import { route } from "../src/background/router";

const t = suite("INPUT");
(async () => {
  // ---- amounts ----
  t.check(parseAmount("1,5", 9) === 1_500_000_000n, 'BUG "1,5" is one and a half, not fifteen');
  t.check(parseAmount("0.000000001", 9) === 1n && parseAmount(".5", 6) === 500_000n && parseAmount("2.", 6) === 2_000_000n, "exact small amounts");
  for (const s of ["", ".", ",", "1,000", "1,000.5", "1.2.3", "1e5", "-1", "+1", "0x10", "٣", "1 000", "Infinity", "0.0000000001"]) {
    t.check(parseAmount(s, 9) === null, `ambiguous or invalid amount "${s}" is refused`);
  }
  t.check(rawToText(1n, 9) === "0.000000001" && formatRaw(123456789012345678n, 9) === "123,456,789.012345678", "no exponents, no rounding");
  let ok = true;
  for (let i = 0; i < 20_000; i++) {
    const raw = BigInt(Math.floor(Math.random() * 2 ** 50)) * BigInt(1 + Math.floor(Math.random() * 1000));
    const d = Math.floor(Math.random() * 13);
    if (parseAmount(rawToText(raw, d), d) !== raw) ok = false;
  }
  t.check(ok, "20,000 random amounts survive text and back unchanged");

  // ---- recipients ----
  const a = randomKeypair().publicKey.toBase58();
  t.check(parseAddress(` ${a} `)?.toBase58() === a && !parseAddress(a.slice(1) + "0") && !parseAddress("1".repeat(44)) && !parseAddress(""), "only canonical addresses parse");
  const book = [{ address: a, name: "Kim" }];
  const poison = a.slice(0, 4) + randomKeypair().publicKey.toBase58().slice(4, -4) + a.slice(-4);
  const i = [...a].findIndex((c) => /[a-km-z]/.test(c) && !/[OIl]/.test(c.toUpperCase()));
  const swapped = a.slice(0, i) + a[i].toUpperCase() + a.slice(i + 1);
  t.check(findLookalike(poison, book)?.name === "Kim", "ATTACK address with the same ends is flagged");
  t.check(findLookalike(swapped, book)?.name === "Kim", "ATTACK address differing only in letter case is flagged");
  t.check(!findLookalike(a, book) && !findLookalike(randomKeypair().publicKey.toBase58(), book), "the real contact and strangers are not flagged");
  const pk = new PublicKey(a);
  const acc = (owner: PublicKey, len = 0, executable = false) => ({ owner, data: new Uint8Array(len), executable, lamports: 1 }) as any;
  t.check(classifyRecipient(pk, acc(TOKEN_PROGRAM_ID, 82))[0].level === "block", "sending to a token contract is blocked");
  t.check(classifyRecipient(pk, acc(TOKEN_PROGRAM_ID, 165))[0].level === "block", "sending to a token account is blocked");
  t.check(classifyRecipient(pk, acc(TOKEN_PROGRAM_ID, 0, true))[0].level === "block" && classifyRecipient(SystemProgram.programId, null)[0].level === "block", "programs and burn addresses are blocked");
  t.check(classifyRecipient(pk, acc(SystemProgram.programId)).length === 0, "a normal wallet has no warning");
  t.check((await checkRecipient({ getAccountInfo: async () => { throw 1; } } as any, a, []))[0].level === "danger", "unreachable network is a warning, not silence");

  // ---- labels ----
  const usdc = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
  t.check(imitatedToken(a, "USDC", "USD Coin") === "USDC" && imitatedToken(a, "UЅDС", "x") === "USDC" && imitatedToken(a, "U S D C", "") === "USDC" && imitatedToken(a, "S0L", "") === "SOL", "ATTACK fake USDC and SOL are unmasked, also with Cyrillic letters");
  t.check(!imitatedToken(usdc, "USDC", "USD Coin") && !imitatedToken(a, "POPCAT", "Popcat"), "real USDC and ordinary tokens are not flagged");
  t.check(cleanLabel("A\u202eB\u200bC\n\nD\0") === "ABCD" && cleanLabel("x".repeat(500)).length === 32 && cleanLabel({}) === "", "hidden characters are removed and length is capped");
  t.check(Object.keys(KNOWN_TOKENS).every((m) => parseAddress(m)), "known token list holds valid addresses");

  // ---- fuzz, fixed time budget ----
  const rnd = (n: number) => Math.floor(Math.random() * n);
  const bytes = () => Uint8Array.from({ length: rnd(400) }, () => (rnd(4) ? rnd(256) : [0, 1, 0x80, 0x81, 0xff][rnd(5)]));
  const values = ["", "a\nb", "\u2028", "\u202e", null, 1, NaN, [], ["a\nb"], {}, { toString: () => "\n" }, "x".repeat(3000), true, "https://a.b", undefined];
  const conn = { getMultipleAccountsInfo: async (k: any[]) => k.map(() => null), getAccountInfo: async () => null, getAddressLookupTable: async () => ({ value: null }), simulateTransaction: async (_: any, c: any) => ({ value: { err: null, accounts: c.accounts.addresses.map(() => ({ lamports: 1, owner: a, data: [Buffer.from(bytes()).toString("base64"), "base64"] })) } }) } as any;
  let runs = 0;
  let bad = "";
  const end = Date.now() + 8000;
  while (Date.now() < end && !bad) {
    runs++;
    const b = bytes();
    try {
      parseMetadataAccount(b);
      looksLikeTransactionPayload(b);
      cleanLabel(new TextDecoder().decode(b));
      const r = await analyzeTransactions(conn, [b], a);
      if (r.txs.length !== 1) bad = "analysis lost a transaction";
    } catch (e) {
      bad = `parser threw on ${Buffer.from(b).toString("hex")}: ${e}`;
    }
    try {
      parseTransaction(b);
    } catch (e) {
      if (!/transaction|version/i.test(String(e))) bad = `unclear error: ${e}`;
    }
    const input = Object.fromEntries(["domain", "statement", "uri", "nonce", "resources", "version", "__proto__x"].map((k) => [k, values[rnd(values.length)]]));
    try {
      const p = parseSignInInput(input);
      const text = buildSignInMessage(p, "d.example", a);
      const expected = 2 + (p.statement ? 2 : 0) + (p.uri || p.nonce || p.version || p.resources?.length ? 1 : 0) + [p.uri, p.nonce, p.version].filter(Boolean).length + (p.resources?.length ? 1 + p.resources.length : 0);
      if (text.split(/\r\n|[\n\r\u2028\u2029\u0085]/).length !== expected) bad = `forged line: ${JSON.stringify(input)}`;
    } catch (e) {
      if (!String(e).includes("Refused")) bad = `sign-in parser: ${e}`;
    }
    route(values[rnd(values.length)], { id: "s", origin: values[rnd(values.length)] as any }, { id: "s", origin: "x" });
  }
  t.check(!bad, `fuzz: ${runs.toLocaleString("en-US")} rounds in 8 s ${bad}`);
  t.check(hasUnsafeChars("\u2066") && !hasUnsafeChars("Größe 日本"), "unsafe character test is precise");
  t.done();
})();
