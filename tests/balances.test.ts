// Balances on servers that refuse to list token accounts, and network detection.
import { suite } from "./helpers";
import { randomKeypair } from "../src/lib/keyring";
import { PublicKey } from "@solana/web3.js";
import { fetchPrices } from "../src/lib/prices";
import { fetchActivity, fetchKnownHoldings, fetchTokenHoldings, isMainnet, waitForSignature } from "../src/lib/rpc";
import { readAccounts } from "../src/lib/accounts";
import { getAssociatedTokenAddress, TOKEN_PROGRAM_ID } from "../src/lib/spl";
import { KNOWN_TOKENS, WSOL_MINT } from "../src/lib/tokens";

const t = suite("BALANCES");
const me = randomKeypair().publicKey;
const USDC = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
let ata = "";
const data = new Uint8Array(165);
new DataView(data.buffer).setBigUint64(64, 842_150_000n, true);
const limited = (owner = TOKEN_PROGRAM_ID) =>
  ({
    getParsedTokenAccountsByOwner: async () => {
      throw new Error("Request blocked");
    },
    getMultipleAccountsInfo: async (ks: PublicKey[]) => ks.map((k) => (k.toBase58() === ata ? { owner, data, lamports: 1 } : null)),
  }) as any;

(async () => {
  ata = (await getAssociatedTokenAddress(USDC, me, TOKEN_PROGRAM_ID)).toBase58();
  const r = await fetchTokenHoldings(limited(), me.toBase58());
  t.check(!r.complete && r.holdings.length === 1, "a refusing server still yields the well-known tokens, marked incomplete");
  t.check(r.holdings[0].symbol === "USDC" && r.holdings[0].rawAmount === "842150000" && r.holdings[0].ata === ata, "amount and account are right");
  t.check((await fetchKnownHoldings(limited(me), me.toBase58())).length === 0, "an account of another program is not counted");

  const many = Array.from({ length: 23 }, () => randomKeypair().publicKey);
  const small = {
    getMultipleAccountsInfo: async (ks: PublicKey[]) => {
      if (ks.length > 10) throw new Error("A maximum of 10 accounts is allowed");
      return ks.map((k) => ({ owner: k }));
    },
  } as any;
  t.check((await readAccounts(small, many)).map((a) => String(a!.owner)).join() === many.join(), "23 accounts are read in parts the default server allows, in order");

  let polls = 0;
  const flaky = {
    getSignatureStatuses: async () => {
      if (polls++ === 0) throw new Error("fetch failed");
      return { value: [{ err: null, confirmationStatus: "confirmed" }] };
    },
  } as any;
  t.check((await waitForSignature(flaky, "x", 10_000)) === "confirmed", "one failed poll does not turn a sent transfer into an error");

  t.check((await isMainnet("mainnet-beta", "")) && !(await isMainnet("devnet", "")), "built-in networks need no request");
  t.check(!(await isMainnet("custom", "http://127.0.0.1:9/dead")), "an own server that doesn't answer is not treated as mainnet");
  // A stranger can pay you with a transaction of a version the server won't send.
  const asked: unknown[] = [];
  const history = {
    getSignaturesForAddress: async () => ["new", "old"].map((signature) => ({ signature, blockTime: 1, err: null })),
    getParsedTransactions: async (_: string[], o: { maxSupportedTransactionVersion: number }) => {
      asked.push(o.maxSupportedTransactionVersion);
      throw new Error("Transaction version (2) is not supported");
    },
    getParsedTransaction: async (s: string) => {
      if (s === "new") throw new Error("Transaction version (2) is not supported");
      return { meta: { fee: 5000, preBalances: [], postBalances: [] }, transaction: { message: { accountKeys: [], instructions: [] } } };
    },
  } as any;
  const items = await fetchActivity(history, me.toBase58());
  t.check(asked[0] === 1, "version 1 payments are read");
  t.check(items.length === 2 && items[0].fee === 0 && items[1].fee === 0.000005, "one unreadable transaction doesn't blank the rest of the history");

  // Tokens you bought are yours, the same tokens from a stranger are spam.
  const strange = randomKeypair().publicKey.toBase58();
  const incoming = (signer: boolean, token: boolean) =>
    ({
      getSignaturesForAddress: async () => [{ signature: "s", blockTime: 1, err: null }],
      getParsedTransactions: async () => [
        {
          meta: {
            fee: 5000,
            preBalances: [1e9, 0],
            postBalances: signer ? [1e9 + 2_039_280, 0] : [1e9 - 5000, 1000],
            postTokenBalances: token ? [{ accountIndex: 1, mint: strange, owner: me.toBase58(), uiTokenAmount: { uiAmount: 5 } }] : [],
          },
          transaction: { message: { accountKeys: signer ? [{ pubkey: me, signer: true }] : [{ pubkey: USDC, signer: true }, { pubkey: me, signer: false }], instructions: [] } },
        },
      ],
    }) as any;
  const spam = async (signer: boolean, token: boolean) => (await fetchActivity(incoming(signer, token), me.toBase58()))[0].isSpam;
  t.check((await spam(false, true)) && (await spam(false, false)), "ATTACK unknown tokens and dust from a stranger are hidden");
  t.check(!(await spam(true, true)) && !(await spam(true, false)), "what this account signed itself is never hidden");

  const usdc = Object.values(KNOWN_TOKENS).find((k) => k.symbol === "USDC")!.mint;
  const asks: string[] = [];
  globalThis.fetch = (async (u: string) => {
    asks.push(String(u));
    return { ok: true, json: async () => ({ [WSOL_MINT]: { usdPrice: 150, priceChange24h: -100 }, [usdc]: { usdPrice: 1, priceChange24h: 0.5 }, stranger: { usdPrice: 9e5 } }) };
  }) as any;
  const p = await fetchPrices([WSOL_MINT, usdc, "stranger"]);
  t.check(p[WSOL_MINT].usd === 150 && p[WSOL_MINT].change === null, "an impossible 24-hour change is dropped, the price stays");
  t.check(p[usdc].change === 0.5 && !p.stranger, "known tokens get their change, strangers get no price");
  t.check(asks.length === 1 && Object.keys(KNOWN_TOKENS).every((m) => asks[0].includes(m)) && !asks[0].includes("stranger"), "PRIVACY the price request is the same for everyone");
  t.done();
})();
