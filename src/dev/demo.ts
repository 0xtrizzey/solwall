// Demo data for looking at every screen without a wallet, money or network.
//   ?demo           an account with tokens, a scam token, an NFT and history
//   ?demo=empty     a new account          ?demo=limited  free server without token list
//   ?demo=offline   no network             ?demo=slow     never answers
//   &locked         start locked
//   &ask=connect|siws|message|swap|drain|broken   a request from a website
// All keys are created on the spot and thrown away with the page.

import { PublicKey, SystemProgram, TransactionInstruction, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { handleMessage } from "../background/handlers";
import { net } from "./net";
import { b64FromBytes, bytesFromB64 } from "../lib/format";
import { newMnemonic, randomKeypair } from "../lib/keyring";
import { getAssociatedTokenAddress, TOKEN_PROGRAM_ID } from "../lib/spl";
import { KNOWN_TOKENS, metadataPda, WSOL_MINT } from "../lib/tokens";
import type { Snapshot } from "../lib/types";

export const DEMO_PASSWORD = "demo-Harbor-Lantern-58";
const JUPITER = new PublicKey("JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4");
const mintOf = (s: string) => Object.values(KNOWN_TOKENS).find((t) => t.symbol === s)!.mint;
const PRICES: Record<string, number> = { [WSOL_MINT]: 148.2, [mintOf("USDC")]: 1, [mintOf("JitoSOL")]: 178.4, [mintOf("BONK")]: 0.0000214, [mintOf("JUP")]: 0.61 };
const CHANGES: Record<string, number> = { [WSOL_MINT]: 2.41, [mintOf("USDC")]: 0.01, [mintOf("JitoSOL")]: 2.44, [mintOf("BONK")]: -4.87, [mintOf("JUP")]: 1.12 };

interface Acc {
  lamports: number;
  owner: string;
  data: Uint8Array;
  token?: { mint: string; decimals: number; raw: bigint };
}
const SYSTEM = SystemProgram.programId.toBase58();
const TOKEN = TOKEN_PROGRAM_ID.toBase58();
const NO_KEY = SYSTEM;
const key = () => randomKeypair().publicKey;

function tokenData(mint: string, owner: PublicKey, raw: bigint): Uint8Array {
  const d = new Uint8Array(165);
  d.set(new PublicKey(mint).toBytes(), 0);
  d.set(owner.toBytes(), 32);
  new DataView(d.buffer).setBigUint64(64, raw, true);
  d[108] = 1;
  return d;
}
function mintData(decimals: number): Uint8Array {
  const d = new Uint8Array(82);
  d[44] = decimals;
  return d;
}
function metadata(name: string, symbol: string, uri: string): Uint8Array {
  const str = (s: string) => {
    const b = new TextEncoder().encode(s);
    return [...new Uint8Array(new Uint32Array([b.length]).buffer), ...b];
  };
  return new Uint8Array([...new Uint8Array(65), ...str(name), ...str(symbol), ...str(uri)]);
}

export async function startDemo(mode: string) {
  const params = new URLSearchParams(location.search);
  const call = async <T>(msg: object): Promise<T> => {
    const r = await handleMessage(msg as never, { origin: location.origin, trusted: true });
    if (!r.ok) throw new Error(r.error);
    return r.data as T;
  };
  await call({ type: "createVault", password: DEMO_PASSWORD, walletName: "Main wallet", mnemonic: newMnemonic(12), scheme: "bip44-change" });
  const snap = await call<Snapshot>({ type: "getSnapshot" });
  const me = new PublicKey(snap.pub.active!.pubkey);
  const friend = key();
  const exchange = key();
  await call({ type: "addAddress", name: "Mara", address: friend.toBase58() });
  await call({ type: "addAddress", name: "Kraken deposit", address: exchange.toBase58() });
  if (mode !== "limited") await call({ type: "setNetwork", network: "custom", customRpcUrl: "https://rpc.demo.invalid/" });

  // ---- ledger ----
  const accounts = new Map<string, Acc>();
  const put = (k: PublicKey, a: Acc) => accounts.set(k.toBase58(), a);
  const atas = new Map<string, PublicKey>();
  const hold = async (mint: string, decimals: number, raw: bigint, owner = me) => {
    const ata = await getAssociatedTokenAddress(new PublicKey(mint), owner, TOKEN_PROGRAM_ID);
    put(new PublicKey(mint), { lamports: 1e6, owner: TOKEN, data: mintData(decimals) });
    put(ata, { lamports: 2_039_280, owner: TOKEN, data: tokenData(mint, owner, raw), token: { mint, decimals, raw } });
    return ata;
  };
  const scam = key();
  const nft = key();
  if (mode !== "empty") {
    put(me, { lamports: 12_480_000_000, owner: SYSTEM, data: new Uint8Array() });
    await hold(mintOf("USDC"), 6, 842_150_000n);
    await hold(mintOf("JitoSOL"), 9, 3_200_000_000n);
    await hold(mintOf("JUP"), 6, 310_500_000n);
    await hold(mintOf("BONK"), 5, 184_220_000_000n);
    await hold(scam.toBase58(), 6, 25_000_000_000n);
    put(await metadataPda(scam), { lamports: 1e6, owner: SYSTEM, data: metadata("USD Coin", "USDC", "https://claim-usdc.example/x.json") });
    await hold(nft.toBase58(), 0, 1n);
    put(await metadataPda(nft), { lamports: 1e6, owner: SYSTEM, data: metadata("Harbor Lights #212", "HRBR", "https://media.example/212.json") });
  }
  for (const { mint } of Object.values(KNOWN_TOKENS)) atas.set(mint, await getAssociatedTokenAddress(new PublicKey(mint), me, TOKEN_PROGRAM_ID));
  put(friend, { lamports: 4e8, owner: SYSTEM, data: new Uint8Array() });

  // ---- history ----
  const now = Math.floor(Date.now() / 1000);
  const twin = key();
  const transfer = (from: PublicKey, to: PublicKey, sol: number, ago: number, err = false) => ({
    signature: b64FromBytes(crypto.getRandomValues(new Uint8Array(48))).replace(/[^1-9A-HJ-NP-Za-km-z]/g, "z"),
    blockTime: now - ago,
    err: err ? { InstructionError: [0, "Custom"] } : null,
    from,
    to,
    lamports: Math.round(sol * 1e9),
  });
  const history =
    mode === "empty"
      ? []
      : [
          transfer(me, friend, 0.35, 1900),
          transfer(exchange, me, 6, 9000),
          transfer(twin, me, 0.000001, 9400),
          transfer(me, exchange, 2.5, 90_000),
          transfer(me, friend, 1.2, 93_000, true),
          transfer(friend, me, 0.08, 180_000),
        ];
  const parsedTx = (h: (typeof history)[number]) => ({
    slot: 1,
    blockTime: h.blockTime,
    version: "legacy",
    transaction: {
      signatures: [h.signature],
      message: {
        accountKeys: [h.from, h.to].map((p, i) => ({ pubkey: p.toBase58(), signer: i === 0, writable: true })),
        recentBlockhash: NO_KEY,
        instructions: [{ program: "system", programId: SYSTEM, parsed: { type: "transfer", info: { source: h.from.toBase58(), destination: h.to.toBase58(), lamports: h.lamports } } }],
      },
    },
    meta: {
      err: h.err,
      fee: 5000,
      preBalances: [1e10, 1e10],
      postBalances: h.err ? [1e10 - 5000, 1e10] : [1e10 - h.lamports - 5000, 1e10 + h.lamports],
      preTokenBalances: [],
      postTokenBalances: [],
      innerInstructions: [],
      logMessages: [],
    },
  });

  // ---- execution: system transfers, SPL transfers and a scripted swap ----
  const demoSwap = { inMint: WSOL_MINT, outMint: mintOf("USDC"), inRaw: 1_500_000_000n, outRaw: 221_900_000n };
  const execute = (tx: VersionedTransaction) => {
    const after = new Map<string, Acc>([...accounts].map(([k, a]) => [k, { ...a, data: a.data.slice(), token: a.token && { ...a.token } }]));
    const lamports = (k: string, d: number) => {
      const a = after.get(k) ?? { lamports: 0, owner: SYSTEM, data: new Uint8Array() };
      after.set(k, { ...a, lamports: a.lamports + d });
    };
    const tokens = (k: string, d: bigint) => {
      const a = after.get(k);
      if (!a?.token) return;
      a.token.raw += d;
      new DataView(a.data.buffer).setBigUint64(64, a.token.raw, true);
    };
    const move = (mint: string, d: bigint) =>
      mint === WSOL_MINT ? lamports(me.toBase58(), Number(d)) : tokens(atas.get(mint)!.toBase58(), d);
    const keys = tx.message.staticAccountKeys;
    lamports(keys[0].toBase58(), -5000);
    for (const ix of tx.message.compiledInstructions) {
      const program = keys[ix.programIdIndex];
      const at = (i: number) => keys[ix.accountKeyIndexes[i]];
      const view = new DataView(ix.data.buffer, ix.data.byteOffset, ix.data.byteLength);
      if (program.equals(SystemProgram.programId) && view.getUint32(0, true) === 2) {
        const n = Number(view.getBigUint64(4, true));
        lamports(at(0).toBase58(), -n);
        lamports(at(1).toBase58(), n);
      } else if (program.equals(TOKEN_PROGRAM_ID) && ix.data[0] === 12) {
        const n = view.getBigUint64(1, true);
        tokens(at(0).toBase58(), -n);
        tokens(at(2).toBase58(), n);
      } else if (program.equals(JUPITER)) {
        move(demoSwap.inMint, -demoSwap.inRaw);
        move(demoSwap.outMint, demoSwap.outRaw);
      }
    }
    return after;
  };
  const swapTx = () => {
    const outAta = atas.get(demoSwap.outMint === WSOL_MINT ? mintOf("USDC") : demoSwap.outMint)!;
    const inAta = atas.get(demoSwap.inMint)!;
    return compile([
      new TransactionInstruction({
        programId: JUPITER,
        data: new Uint8Array([1, 2, 3]) as never,
        keys: [
          { pubkey: me, isSigner: true, isWritable: true },
          { pubkey: outAta, isSigner: false, isWritable: true },
          { pubkey: inAta, isSigner: false, isWritable: true },
        ],
      }),
    ]);
  };
  const compile = (instructions: TransactionInstruction[]) =>
    b64FromBytes(new VersionedTransaction(new TransactionMessage({ payerKey: me, recentBlockhash: key().toBase58() as string as never, instructions }).compileToV0Message()).serialize());

  // ---- network ----
  const raw = (a?: Acc) => (a ? { lamports: a.lamports, owner: a.owner, data: [b64FromBytes(a.data), "base64"], executable: false, rentEpoch: 0 } : null);
  const ctx = (value: unknown) => ({ context: { slot: 1 }, value });
  const sent = new Map<string, number>();
  const rpc = (method: string, p: any[]): unknown => {
    switch (method) {
      case "getGenesisHash":
        return "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
      case "getBalance":
        return ctx(accounts.get(p[0])?.lamports ?? 0);
      case "getAccountInfo":
        return ctx(raw(accounts.get(p[0])));
      case "getMultipleAccounts":
        return ctx(p[0].map((k: string) => raw(accounts.get(k))));
      case "getTokenAccountsByOwner":
        if (mode === "limited") throw new Error("Request blocked");
        return ctx(
          p[1].programId !== TOKEN
            ? []
            : [...accounts].flatMap(([pubkey, a]) =>
                a.token && a.token.raw > 0n
                  ? [
                      {
                        pubkey,
                        account: {
                          lamports: a.lamports,
                          owner: TOKEN,
                          executable: false,
                          rentEpoch: 0,
                          data: {
                            program: "spl-token",
                            space: 165,
                            parsed: { type: "account", info: { mint: a.token.mint, owner: me.toBase58(), tokenAmount: { amount: String(a.token.raw), decimals: a.token.decimals, uiAmount: Number(a.token.raw) / 10 ** a.token.decimals } } },
                          },
                        },
                      },
                    ]
                  : [],
              ),
        );
      case "getLatestBlockhash":
        return ctx({ blockhash: key().toBase58(), lastValidBlockHeight: 1000 });
      case "getFeeForMessage":
        return ctx(5000);
      case "getSignaturesForAddress":
        return history.map((h) => ({ signature: h.signature, slot: 1, err: h.err, memo: null, blockTime: h.blockTime }));
      case "getTransaction":
        return parsedTx(history.find((h) => h.signature === p[0])!);
      case "simulateTransaction": {
        if (params.get("ask") === "broken") throw new Error("busy");
        const after = execute(VersionedTransaction.deserialize(bytesFromB64(p[0])));
        return ctx({ err: null, logs: [], accounts: (p[1]?.accounts?.addresses ?? []).map((k: string) => raw(after.get(k))) });
      }
      case "sendTransaction": {
        const tx = VersionedTransaction.deserialize(bytesFromB64(p[0]));
        for (const [k, a] of execute(tx)) accounts.set(k, a);
        const sig = new PublicKey(tx.signatures[0].slice(0, 32)).toBase58();
        sent.set(sig, Date.now());
        return sig;
      }
      case "getSignatureStatuses":
        return ctx(p[0].map((s: string) => (Date.now() - (sent.get(s) ?? 0) > 2500 ? { slot: 1, confirmations: 1, err: null, confirmationStatus: "confirmed" } : null)));
    }
    throw new Error(`demo: ${method} missing`);
  };

  const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
  net.fetch = async (input, init) => {
    const url = new URL(String(input instanceof Request ? input.url : input), location.href);
    if (mode === "slow") return new Promise(() => {});
    if (mode === "offline") throw new TypeError("Failed to fetch");
    await new Promise((r) => setTimeout(r, 120));
    if (url.pathname.startsWith("/price/")) return json(Object.fromEntries(Object.entries(PRICES).map(([m, usdPrice]) => [m, { usdPrice, priceChange24h: CHANGES[m] ?? 0 }])));
    if (url.host === "open.er-api.com") return json({ rates: { USD: 1, EUR: 0.92, JPY: 151, GBP: 0.79 } });
    if (url.pathname.endsWith("/quote")) {
      const q = url.searchParams;
      const dec = (m: string) => (m === WSOL_MINT ? 9 : KNOWN_TOKENS[m].decimals);
      demoSwap.inMint = q.get("inputMint")!;
      demoSwap.outMint = q.get("outputMint")!;
      demoSwap.inRaw = BigInt(q.get("amount")!);
      const out = ((Number(demoSwap.inRaw) / 10 ** dec(demoSwap.inMint)) * (PRICES[demoSwap.inMint] ?? 1)) / (PRICES[demoSwap.outMint] ?? 1);
      demoSwap.outRaw = BigInt(Math.floor(out * 10 ** dec(demoSwap.outMint)));
      const impact = Number(demoSwap.inRaw) > 10e9 ? "0.052" : "0.0003";
      return json({
        inputMint: demoSwap.inMint,
        outputMint: demoSwap.outMint,
        inAmount: String(demoSwap.inRaw),
        outAmount: String(demoSwap.outRaw),
        otherAmountThreshold: String((demoSwap.outRaw * 995n) / 1000n),
        swapMode: "ExactIn",
        slippageBps: 50,
        priceImpactPct: impact,
        routePlan: [{ swapInfo: { label: "Raydium" } }],
      });
    }
    if (url.pathname.endsWith("/swap")) return json({ swapTransaction: swapTx() });
    const body = JSON.parse(String(init?.body ?? "null"));
    const answer = (r: { id: unknown; method: string; params: any[] }) => {
      try {
        return { jsonrpc: "2.0", id: r.id, result: rpc(r.method, r.params ?? []) };
      } catch (e) {
        return { jsonrpc: "2.0", id: r.id, error: { code: -32000, message: (e as Error).message } };
      }
    };
    return json(Array.isArray(body) ? body.map(answer) : answer(body));
  };

  if (params.has("locked")) await call({ type: "lock" });

  // ---- requests from a website ----
  const ask = params.get("ask");
  if (!ask) return;
  const site = ask === "drain" ? "https://jup-airdrop.example" : "https://app.tensor.example";
  const dapp = (method: string, p: object = {}) => handleMessage({ type: "dapp", method, params: p } as never, { origin: site, trusted: false } as never);
  if (ask === "connect") return void dapp("connect");
  const connecting = dapp("connect");
  while (!location.hash.startsWith("#/approve/")) await new Promise((r) => setTimeout(r, 5));
  await call({ type: "resolveApproval", id: location.hash.split("/").pop(), approved: true, pubkey: me.toBase58() });
  await connecting;
  location.hash = "";
  if (ask === "siws") void dapp("signIn", { signInInput: { statement: "Sign in to Tensor", nonce: "k3J9sPq2vB", uri: site, issuedAt: new Date().toISOString() } });
  if (ask === "message") void dapp("signMessage", { messageB64: b64FromBytes(new TextEncoder().encode("Confirm your profile name: harbor\nTime: 14:20")) });
  if (ask === "swap" || ask === "broken") void dapp("signAndSendTransaction", { txsB64: [swapTx()] });
  if (ask === "drain") {
    const thief = key();
    void dapp("signTransaction", {
      txsB64: [
        compile([
          SystemProgram.transfer({ fromPubkey: me, toPubkey: thief, lamports: 12_400_000_000 }),
          SystemProgram.assign({ accountPubkey: me, programId: thief }),
        ]),
      ],
    });
  }
  while (!location.hash.startsWith("#/approve/")) await new Promise((r) => setTimeout(r, 5));
}
