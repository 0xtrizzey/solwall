// What the user is shown before signing, and what a swap may do.
import { suite } from "./helpers";
import { randomKeypair } from "../src/lib/keyring";
import { NONCE_ACCOUNT_LENGTH, PublicKey, SystemProgram, TransactionInstruction, TransactionMessage, VersionedTransaction, ComputeBudgetProgram } from "@solana/web3.js";
import { analyzeTransactions, assertSwapMatches, SecurityError, type TxAnalysis } from "../src/lib/txanalyze";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID, transferCheckedInstruction } from "../src/lib/spl";
import { WSOL_MINT } from "../src/lib/tokens";
import { impactAccepted, parseQuote } from "../src/lib/jupiter";

const t = suite("PREVIEW");
const me = randomKeypair().publicKey;
const thief = randomKeypair().publicKey;
const ata = randomKeypair().publicKey;
const USDC = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const build = (...instructions: TransactionInstruction[]) =>
  new VersionedTransaction(new TransactionMessage({ payerKey: me, recentBlockhash: USDC.toBase58(), instructions }).compileToV0Message()).serialize();
const token = (data: number[], keys: PublicKey[]) =>
  new TransactionInstruction({ programId: TOKEN_PROGRAM_ID, data: Buffer.from(data), keys: keys.map((pubkey) => ({ pubkey, isSigner: pubkey.equals(me), isWritable: true })) });

type Acc = { lamports: number; owner: PublicKey; data: Uint8Array } | null;
const wallet = (lamports: number, owner = SystemProgram.programId): Acc => ({ lamports, owner, data: new Uint8Array() });
function tokenAcc(mint: PublicKey, owner: PublicKey, amount: bigint, o: { delegate?: PublicKey; delegated?: bigint; close?: PublicKey } = {}): Acc {
  const d = new Uint8Array(165);
  const v = new DataView(d.buffer);
  d.set(mint.toBytes(), 0);
  d.set(owner.toBytes(), 32);
  v.setBigUint64(64, amount, true);
  if (o.delegate) (v.setUint32(72, 1, true), d.set(o.delegate.toBytes(), 76), v.setBigUint64(121, o.delegated ?? 1n, true));
  if (o.close) (v.setUint32(129, 1, true), d.set(o.close.toBytes(), 133));
  return { lamports: 2039280, owner: TOKEN_PROGRAM_ID, data: d };
}
/** RPC double: account states before and after, per address. */
const rpc = (before: Record<string, Acc>, after: Record<string, Acc>, err: (n: number) => unknown = () => null) => {
  let calls = 0;
  return {
    getMultipleAccountsInfo: async (ks: PublicKey[]) => {
      if (ks.length > 10) throw new Error("A maximum of 10 accounts is allowed"); // as the default server does
      return ks.map((k) => before[k.toBase58()] ?? null);
    },
    getAccountInfo: async () => null,
    getAddressLookupTable: async () => ({ value: null }),
    simulateTransaction: async (_: unknown, c: any) => {
      const e = err(calls++);
      return { value: { err: e, accounts: e ? null : c.accounts.addresses.map((a: string) => { const x = after[a]; return x ? { lamports: x.lamports, owner: x.owner.toBase58(), data: [Buffer.from(x.data).toString("base64"), "base64"] } : null; }) } };
    },
  } as any;
};
const flat = { [me.toBase58()]: wallet(5e9) };
const run = (txs: Uint8Array[], conn = rpc(flat, flat)) => analyzeTransactions(conn, txs, me.toBase58());
const has = (a: TxAnalysis, re: RegExp) => a.dangers.some((d) => re.test(d));

(async () => {
  const send = (n: number) => SystemProgram.transfer({ fromPubkey: me, toPubkey: thief, lamports: n });
  let a = await run([build(send(1)), build(send(4.9e9))], rpc(flat, flat, () => "boom"));
  t.check(a.txs.length === 2 && a.txs[1].lines[0].label.includes("4.9 SOL"), "ATTACK drain behind a failing transaction is still shown");
  t.check(!a.verified && a.txs[0].status === "fails", "a failing simulation never counts as verified");
  a = await run([build(send(1))], { ...rpc(flat, flat), simulateTransaction: async () => { throw new Error("rpc down"); } } as any);
  t.check(!a.verified && a.txs[0].status === "unknown" && a.txs[0].lines.length === 1, "dead RPC: unverified, but still decoded");

  a = await run([build(send(4.6e9))], rpc(flat, { [me.toBase58()]: wallet(0.4e9) }));
  t.check(has(a, /almost all SOL/), "ATTACK plain transfer that empties the account is flagged");
  a = await run([build(send(2.4e9)), build(send(2.4e9))], rpc(flat, { [me.toBase58()]: wallet(2.6e9) }));
  t.check(has(a, /almost all SOL/), "ATTACK the same, split over two transactions");
  a = await run([build(send(1e9))], rpc(flat, { [me.toBase58()]: wallet(4e9) }));
  t.check(!has(a, /almost all SOL/), "an ordinary payment is not flagged");

  // Real swaps touch 12 to 40 accounts, more than the default server reads at once.
  const crowd = new TransactionInstruction({ programId: new PublicKey(JUP), data: Buffer.from([1]), keys: Array.from({ length: 23 }, () => ({ pubkey: randomKeypair().publicKey, isSigner: false, isWritable: true })) });
  a = await run([build(crowd)], rpc(flat, { [me.toBase58()]: wallet(4e9) }));
  t.check(a.txs[0].status === "ok" && a.changes[0].raw === -1000000000n, "a transaction with 24 writable accounts can be checked on the default server");

  a = await run([build(SystemProgram.assign({ accountPubkey: me, programId: thief }))]);
  t.check(has(a, /control of your whole account/), "ATTACK System Assign is flagged");
  a = await run([build(send(1))], rpc(flat, { [me.toBase58()]: wallet(5e9, thief) }));
  t.check(has(a, /control of your whole account/), "ATTACK Assign hidden inside another program is flagged from the result");
  a = await run([build(SystemProgram.nonceAdvance({ noncePubkey: ata, authorizedPubkey: me }))]);
  t.check(has(a, /does not expire/), "durable nonce is flagged");
  void NONCE_ACCOUNT_LENGTH;
  a = await run([build(token([4, 255, 255, 255, 255, 255, 255, 255, 255], [ata, thief, me]))]);
  t.check(has(a, /unlimited/), "ATTACK unlimited token approval is flagged");
  a = await run([build(token([6, 2, 1, ...thief.toBytes()], [ata, me]))]);
  t.check(has(a, /control of a token account/), "ATTACK token account takeover is flagged");
  a = await run([build(token([255, 3, 9, 4, 255, 255, 255, 255, 255, 255, 255, 255], [ata, thief, me]))]);
  t.check(has(a, /unlimited/), "ATTACK approval hidden in a token batch is flagged");
  a = await run([build(ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 2_000_000_000 }), send(1))]);
  t.check(has(a, /network fee of 2\.800005 SOL/), "ATTACK drain through the network fee is flagged");

  const mine = { [me.toBase58()]: wallet(5e9), [ata.toBase58()]: tokenAcc(USDC, me, 250_000_000n) };
  const xfer = build(transferCheckedInstruction(ata, USDC, thief, me, 250_000_000n, 6));
  a = await run([xfer], rpc(mine, { ...mine, [ata.toBase58()]: tokenAcc(USDC, me, 0n) }));
  t.check(a.verified && a.changes.length === 1 && a.changes[0].symbol === "USDC" && a.changes[0].raw === -250_000_000n, "outgoing tokens are shown with exact amount and name");
  a = await run([xfer], rpc(mine, { ...mine, [ata.toBase58()]: tokenAcc(USDC, me, 250_000_000n, { delegate: thief, delegated: 9n }) }));
  t.check(has(a, /take your tokens later/), "ATTACK approval made by an unknown program is flagged");
  a = await run([xfer], rpc(mine, { ...mine, [ata.toBase58()]: tokenAcc(USDC, thief, 250_000_000n) }));
  t.check(has(a, /someone else/) && a.changes[0].raw === -250_000_000n, "ATTACK token account changing hands counts as loss");
  a = await run([Uint8Array.from([1, 2, 3])]);
  t.check(!a.verified && has(a, /can't be read/), "unreadable bytes are flagged");

  a = await run([xfer], rpc(flat, { [me.toBase58()]: wallet(5e9 - 2_039_280), [ata.toBase58()]: tokenAcc(USDC, me, 7n) }));
  t.check(a.rent === 2_039_280n, "rent of a new account of the user is measured");
  a = await run([xfer], rpc(mine, flat));
  t.check(a.rent === -2_039_280n, "ATTACK rent of a closed account that goes elsewhere shows up as a loss");
  const wrapped = { ...tokenAcc(new PublicKey(WSOL_MINT), me, 3_000_000_000n)!, lamports: 3_002_039_280 };
  a = await run([xfer], rpc(flat, { ...flat, [ata.toBase58()]: wrapped }));
  t.check(a.rent === 2_039_280n, "wrapped SOL itself is not counted as rent");

  // ---- swap guard ----
  const base: TxAnalysis = { txs: [{} as any], changes: [], dangers: [], verified: true, feeLamports: 5000n, rent: 0n };
  const ch = (mint: string, raw: bigint) => ({ mint, raw, symbol: null, decimals: 6 });
  const usdc = USDC.toBase58();
  const stopped = (over: Partial<TxAnalysis>, want: any) => {
    try {
      assertSwapMatches({ ...base, ...over }, want);
      return false;
    } catch (e) {
      return e instanceof SecurityError;
    }
  };
  const buy = { inMint: WSOL_MINT, outMint: usdc, inRaw: 1_000_000_000n, minOutRaw: 58_000_000n };
  const good = [ch("SOL", -1_000_005_000n), ch(usdc, 58_100_000n)];
  t.check(!stopped({ changes: good }, buy), "honest SOL to USDC swap passes");
  t.check(!stopped({ rent: 2_039_280n, changes: [ch("SOL", 988_955_720n), ch(usdc, -60_000_000n)] }, { inMint: usdc, outMint: WSOL_MINT, inRaw: 60_000_000n, minOutRaw: 991_000_000n }), "honest USDC to SOL swap passes");
  t.check(!stopped({ rent: 2_039_280n, changes: [ch("SOL", -1_002_044_280n), ch(usdc, 58_100_000n)] }, buy), "opening the user's own token account is allowed for");
  t.check(stopped({ changes: [ch("SOL", -1_014_000_000n), ch(usdc, 58_100_000n)] }, buy), "ATTACK swap that skims 0.014 SOL on top is stopped");
  t.check(stopped({ changes: [ch("SOL", -5000n), ch(usdc, -500_000n)] }, { inMint: usdc, outMint: WSOL_MINT, inRaw: 500_000n, minOutRaw: 8_000_000n }), "ATTACK small swap to SOL that pays out nothing is stopped");
  t.check(stopped({ changes: good, verified: false }, buy), "ATTACK unverifiable swap is stopped");
  t.check(stopped({ changes: [ch("SOL", -4_000_000_000n), ch(usdc, 58_100_000n)] }, buy), "ATTACK swap taking more SOL is stopped");
  t.check(stopped({ changes: [ch("SOL", -1_000_000_000n)] }, buy), "ATTACK swap that pays out nothing is stopped");
  t.check(stopped({ changes: [ch("SOL", -1_000_000_000n), ch(usdc, 5n)] }, buy), "ATTACK swap that pays out dust is stopped");
  t.check(stopped({ changes: [...good, ch(JUP, -1n)] }, buy), "ATTACK swap taking a third token is stopped");
  t.check(stopped({ changes: good, dangers: ["x"] }, buy), "ATTACK swap that adds an approval is stopped");
  const sell = { inMint: usdc, outMint: WSOL_MINT, inRaw: 2_000_000n, minOutRaw: 33_083_190n };
  t.check(stopped({ changes: [...good, ch(WSOL_MINT, -20_000_000_000n)] }, buy), "ATTACK swap that also takes wrapped SOL is stopped");
  t.check(stopped({ changes: [ch("SOL", 34_000_000n), ch(WSOL_MINT, -20_000_000_000n), ch(usdc, -2_000_000n)] }, sell), "ATTACK selling for SOL while wrapped SOL is taken is stopped");
  t.check(stopped({ changes: [ch(usdc, -2_000_000n), ch(JUP, 9n), ch(WSOL_MINT, -1n)] }, { inMint: usdc, outMint: JUP, inRaw: 2_000_000n, minOutRaw: 9n }), "ATTACK token swap taking wrapped SOL is stopped");
  t.check(!stopped({ changes: [ch("SOL", 26_080_356_490n), ch(WSOL_MINT, -26_045_622_828n), ch(usdc, -2_000_000n)] }, sell), "honest swap that unwraps SOL the user held passes");
  const q = { inputMint: WSOL_MINT, outputMint: usdc, inAmount: "1000", outAmount: "60000", slippageBps: 50, otherAmountThreshold: "1" };
  t.check(parseQuote(q, WSOL_MINT, usdc, 1000n).minOutRaw === 59_700n, "minimum payout is computed here, not taken from the API");
  for (const [n, bad] of Object.entries({ "larger input": { inAmount: "9000" }, "other token": { outputMint: JUP }, "higher slippage": { slippageBps: 5000 }, "non-number": { outAmount: "1e9" } })) {
    let threw = false;
    try { parseQuote({ ...q, ...bad }, WSOL_MINT, usdc, 1000n); } catch { threw = true; }
    t.check(threw, `ATTACK quote with ${n} is refused`);
  }
  t.check(impactAccepted(3.1, 3.4) && !impactAccepted(3.1, 45) && !impactAccepted(0, 0), "consent to a 3% loss does not cover a 45% loss");
  void ASSOCIATED_TOKEN_PROGRAM_ID;
  t.done();
})();
