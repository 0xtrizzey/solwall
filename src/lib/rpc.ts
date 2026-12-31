// Read-side RPC layer used by the popup (no secrets touch this module).

import {
  Connection,
  PublicKey,
  SystemProgram,
  Transaction,
  type ParsedTransactionWithMeta,
} from "@solana/web3.js";
import { readAccounts } from "./accounts";
import { NETWORKS, type NetworkId } from "./types";
import {
  TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  getAssociatedTokenAddress,
  createAtaIdempotentInstruction,
  transferCheckedInstruction,
} from "./spl";
import { KNOWN_TOKENS, fetchOnchainMeta, imitatedToken } from "./tokens";

/** https anywhere, http only on this machine. Returns the clean URL or null. */
export function parseRpcUrl(input: string): string | null {
  try {
    const u = new URL(input.trim());
    const local = u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1");
    if ((u.protocol !== "https:" && !local) || u.username || u.password || input.length > 512) return null;
    return u.href;
  } catch {
    return null;
  }
}

export function rpcUrl(network: NetworkId, customRpcUrl: string): string {
  // Never fall back to mainnet: someone testing on their own node must not end
  // up signing real transactions because the address was missing.
  if (network === "custom") {
    const url = parseRpcUrl(customRpcUrl);
    if (!url) throw new Error("The custom RPC address is missing or invalid");
    return url;
  }
  return NETWORKS[network].rpcUrl;
}

export function makeConnection(network: NetworkId, customRpcUrl: string): Connection {
  return new Connection(rpcUrl(network, customRpcUrl), { commitment: "confirmed" });
}

const MAINNET_GENESIS = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const genesis = new Map<string, boolean>();

/**
 * Real money or not? Someone's own server can run any network, so ask it for the
 * genesis hash. No answer counts as "no": no prices and no swaps on a guess.
 */
export async function isMainnet(network: NetworkId, customRpcUrl: string): Promise<boolean> {
  if (network !== "custom") return network === "mainnet-beta";
  const url = rpcUrl(network, customRpcUrl);
  const known = genesis.get(url);
  if (known !== undefined) return known;
  try {
    const answer = (await makeConnection(network, customRpcUrl).getGenesisHash()) === MAINNET_GENESIS;
    genesis.set(url, answer);
    return answer;
  } catch {
    return false;
  }
}

export interface TokenHolding {
  mint: string;
  amount: number; // ui amount
  rawAmount: string;
  decimals: number;
  symbol: string;
  name: string;
  tokenProgram: string;
  ata: string;
  isNft: boolean;
  unverified?: boolean;
  /** symbol of the well-known token this one pretends to be */
  imitates?: string;
}

export async function fetchSolBalance(conn: Connection, owner: string): Promise<number> {
  return Number(await conn.getBalance(new PublicKey(owner)));
}

/**
 * Free public servers refuse "list all token accounts". Reading single accounts
 * is allowed, so work out where the well-known tokens live and read those.
 */
export async function fetchKnownHoldings(conn: Connection, owner: string): Promise<TokenHolding[]> {
  const ownerPk = new PublicKey(owner);
  const known = Object.values(KNOWN_TOKENS);
  const atas = await Promise.all(known.map((t) => getAssociatedTokenAddress(new PublicKey(t.mint), ownerPk, TOKEN_PROGRAM_ID)));
  const infos = await readAccounts(conn, atas);
  return infos.flatMap((info, i) => {
    if (!info?.owner.equals(TOKEN_PROGRAM_ID) || info.data.length !== 165) return [];
    const raw = new DataView(info.data.buffer, info.data.byteOffset, info.data.byteLength).getBigUint64(64, true);
    if (raw === 0n) return [];
    const t = known[i];
    return [
      {
        ...t,
        amount: Number(raw) / 10 ** t.decimals,
        rawAmount: raw.toString(),
        tokenProgram: TOKEN_PROGRAM_ID.toBase58(),
        ata: atas[i].toBase58(),
        isNft: false,
        unverified: false,
      },
    ];
  });
}

/** `complete` is false if the server only let us look up the well-known tokens. */
export async function fetchTokenHoldings(conn: Connection, owner: string): Promise<{ holdings: TokenHolding[]; complete: boolean }> {
  // The built-in mainnet server always refuses the full list, after a 3 s wait.
  if (conn.rpcEndpoint === NETWORKS["mainnet-beta"].rpcUrl) {
    return { holdings: await fetchKnownHoldings(conn, owner), complete: false };
  }
  const ownerPk = new PublicKey(owner);
  const results = await Promise.allSettled([
    conn.getParsedTokenAccountsByOwner(ownerPk, { programId: TOKEN_PROGRAM_ID }),
    conn.getParsedTokenAccountsByOwner(ownerPk, { programId: TOKEN_2022_PROGRAM_ID }),
  ]);
  if (results[0].status === "rejected") return { holdings: await fetchKnownHoldings(conn, owner), complete: false };
  const accounts = results.flatMap((r, i) =>
    r.status === "fulfilled"
      ? r.value.value.map((v) => ({ ...v, program: i === 0 ? TOKEN_PROGRAM_ID : TOKEN_2022_PROGRAM_ID }))
      : [],
  );

  const holdings: TokenHolding[] = [];
  for (const acc of accounts) {
    const info = acc.account.data.parsed?.info;
    if (!info) continue;
    const amt = info.tokenAmount;
    if (!amt || amt.amount === "0") continue;
    const mint: string = info.mint;
    const known = KNOWN_TOKENS[mint];
    holdings.push({
      mint,
      amount: amt.uiAmount ?? 0,
      rawAmount: amt.amount,
      decimals: amt.decimals,
      symbol: known?.symbol ?? mint.slice(0, 4),
      name: known?.name ?? "Unknown token",
      tokenProgram: acc.program.toBase58(),
      ata: acc.pubkey.toBase58(),
      isNft: amt.decimals === 0 && amt.amount === "1",
      unverified: !known,
    });
  }

  // Resolve names for unknown fungible tokens from on-chain metadata (best effort).
  await Promise.allSettled(
    holdings
      .filter((h) => !KNOWN_TOKENS[h.mint] && !h.isNft)
      .slice(0, 12)
      .map(async (h) => {
        const meta = await fetchOnchainMeta(conn, h.mint);
        if (meta?.symbol) h.symbol = meta.symbol;
        if (meta?.name) h.name = meta.name;
        h.imitates = imitatedToken(h.mint, h.symbol, h.name) ?? undefined;
      }),
  );

  return { holdings, complete: results[1].status === "fulfilled" };
}

// ---- Activity ----

export interface ActivityItem {
  signature: string;
  time: number | null;
  err: boolean;
  kind: "sent" | "received" | "app" | "unknown";
  label: string;
  delta: string; // signed display amount, e.g. "-0.5 SOL"
  counterparty?: string;
  unverified?: boolean;
  fee?: number;
  isSpam?: boolean;
}

export async function fetchActivity(conn: Connection, owner: string, limit = 15): Promise<ActivityItem[]> {
  const ownerPk = new PublicKey(owner);
  const sigs = await conn.getSignaturesForAddress(ownerPk, { limit });
  if (sigs.length === 0) return [];

  // Version 1 is only read here, never signed. Without it, one v1 payment from
  // somebody else would make the server refuse the whole list.
  const read = { maxSupportedTransactionVersion: 1 } as const;
  const list = sigs.map((s) => s.signature);
  const parsed: (ParsedTransactionWithMeta | null)[] = await conn
    .getParsedTransactions(list, read)
    .catch(() => Promise.all(list.map((s) => conn.getParsedTransaction(s, read).catch(() => null))));

  return sigs.map((sig, i) => {
    const base: ActivityItem = {
      signature: sig.signature,
      time: sig.blockTime == null ? null : Number(sig.blockTime),
      err: sig.err != null,
      kind: "unknown",
      label: "Transaction",
      delta: "",
      fee: 0,
    };
    const tx = parsed[i];
    if (!tx || !tx.meta) {
      base.label = "Transaction";
      return base;
    }
    base.fee = Number(tx.meta.fee ?? 0) / 1e9;
    try {
      return classify(tx, owner, base);
    } catch {
      return base;
    }
  });
}

function classify(tx: ParsedTransactionWithMeta, owner: string, base: ActivityItem): ActivityItem {
  const keys = tx.transaction.message.accountKeys;
  const idx = keys.findIndex((k) => k.pubkey.toBase58() === owner);
  const meta = tx.meta!;
  // Whole lamports are subtracted before converting, so nothing gets rounded away.
  const solDiff = (i: number) => Number(BigInt(meta.postBalances[i]) - BigInt(meta.preBalances[i])) / 1e9;
  // Spam is what strangers send. Whatever this account signed is its own doing.
  const signedByOwner = idx >= 0 && keys[idx].signer;

  // Token balance change for owner?
  const preTok = (meta.preTokenBalances ?? []).filter((b) => b.owner === owner);
  const postTok = (meta.postTokenBalances ?? []).filter((b) => b.owner === owner);
  
  const tokenMints = Array.from(new Set([...preTok.map((b) => b.mint), ...postTok.map((b) => b.mint)]));
  for (const mint of tokenMints) {
    const pre = preTok.find((p) => p.mint === mint);
    const post = postTok.find((p) => p.mint === mint);
    const preAmt = pre?.uiTokenAmount.uiAmount ?? 0;
    const postAmt = post?.uiTokenAmount.uiAmount ?? 0;
    const diff = postAmt - preAmt;
    if (Math.abs(diff) > 1e-9) {
      const known = KNOWN_TOKENS[mint];
      const sym = known?.symbol ?? mint.slice(0, 4);
      const sign = diff > 0 ? "+" : "−";
      
      let counterparty: string | undefined;
      const otherPost = (meta.postTokenBalances ?? []).filter((b) => b.owner !== owner && b.mint === mint);
      const otherPre = (meta.preTokenBalances ?? []).filter((b) => b.owner !== owner && b.mint === mint);
      
      const otherOwners = Array.from(new Set([...otherPre.map(b => b.owner), ...otherPost.map(b => b.owner)]));
      for (const opOwner of otherOwners) {
        if (!opOwner) continue;
        const opPostAmt = otherPost.find(p => p.owner === opOwner)?.uiTokenAmount.uiAmount ?? 0;
        const opPreAmt = otherPre.find(p => p.owner === opOwner)?.uiTokenAmount.uiAmount ?? 0;
        const oDiff = opPostAmt - opPreAmt;
        if ((diff < 0 && oDiff > 0) || (diff > 0 && oDiff < 0)) {
          counterparty = opOwner;
          break;
        }
      }

      return {
        ...base,
        kind: diff > 0 ? "received" : "sent",
        label: diff > 0 ? `Received` : `Sent`,
        delta: `${sign}${Math.abs(diff).toLocaleString("en-US", { maximumFractionDigits: 6 })} ${sym}`,
        unverified: !known,
        isSpam: !known && diff > 0 && !signedByOwner,
        counterparty,
      };
    }
  }

  // SOL delta (net of fee if we were the fee payer).
  if (idx >= 0) {
    let diff = solDiff(idx);
    if (idx === 0) diff += base.fee ?? 0; // ignore pure fee spend for classification
    if (Math.abs(diff) > 1e-9) {
      const sign = diff > 0 ? "+" : "−";
      const label = diff > 0 ? "Received" : "Sent";
      
      let counterparty: string | undefined;
      for (const ix of tx.transaction.message.instructions) {
        if ("parsed" in ix && ix.program === "system" && ix.parsed.type === "transfer") {
          const info = ix.parsed.info;
          if (info.source === owner) counterparty = info.destination;
          else if (info.destination === owner) counterparty = info.source;
          if (counterparty) break;
        }
      }
      if (!counterparty) {
        // Fallback to balance differences
        for (let i = 0; i < meta.postBalances.length; i++) {
          if (i === idx) continue;
          let cDiff = solDiff(i);
          if (i === 0) cDiff += base.fee ?? 0;
          if ((diff < 0 && cDiff > 0) || (diff > 0 && cDiff < 0)) {
            let address = keys[i]?.pubkey?.toBase58();
            if (!address && meta.loadedAddresses) {
                const writable = meta.loadedAddresses.writable ?? [];
                const readonly = meta.loadedAddresses.readonly ?? [];
                const altIndex = i - keys.length;
                if (altIndex >= 0) {
                    if (altIndex < writable.length) {
                        address = writable[altIndex].toBase58();
                    } else {
                        address = readonly[altIndex - writable.length].toBase58();
                    }
                }
            }
            
            // If this account is a token account, resolve to its actual owner wallet
            const tb = meta.postTokenBalances?.find(b => b.accountIndex === i);
            if (tb && tb.owner) {
              counterparty = tb.owner;
            } else {
              counterparty = address;
            }
            
            if (counterparty) break;
          }
        }
      }

      const isSpam = diff > 0 && Math.abs(diff) < 0.005 && !signedByOwner;

      return {
        ...base,
        kind: diff > 0 ? "received" : "sent",
        label,
        delta: `${sign}${Math.abs(diff).toLocaleString("en-US", { maximumFractionDigits: 6 })} SOL`,
        counterparty,
        isSpam,
      };
    }
  }

  const progs = tx.transaction.message.instructions.map((ix) => ("program" in ix ? ix.program : "")).filter(Boolean);
  return { ...base, kind: "app", label: progs.includes("vote") ? "Vote" : "App interaction", delta: "" };
}

// ---- Transfer building (unsigned; the background signs) ----

export async function buildSolTransfer(
  conn: Connection,
  from: string,
  to: string,
  lamports: number | bigint,
): Promise<Transaction> {
  const fromPk = new PublicKey(from);
  const tx = new Transaction().add(
    SystemProgram.transfer({ fromPubkey: fromPk, toPubkey: new PublicKey(to), lamports }),
  );
  const { blockhash } = await conn.getLatestBlockhash("confirmed");
  tx.recentBlockhash = blockhash;
  tx.feePayer = fromPk;
  return tx;
}

export async function buildTokenTransfer(
  conn: Connection,
  from: string,
  to: string,
  holding: TokenHolding,
  rawAmount: bigint,
): Promise<Transaction> {
  const fromPk = new PublicKey(from);
  const toPk = new PublicKey(to);
  const mintPk = new PublicKey(holding.mint);
  const program = new PublicKey(holding.tokenProgram);
  const destAta = await getAssociatedTokenAddress(mintPk, toPk, program);

  const tx = new Transaction()
    .add(createAtaIdempotentInstruction(fromPk, destAta, toPk, mintPk, program))
    .add(transferCheckedInstruction(new PublicKey(holding.ata), mintPk, destAta, fromPk, rawAmount, holding.decimals, program));
  const { blockhash } = await conn.getLatestBlockhash("confirmed");
  tx.recentBlockhash = blockhash;
  tx.feePayer = fromPk;
  return tx;
}

/** Lamports for opening the recipient's token account, 0n if it exists, null if unknown. */
export async function newTokenAccountCost(conn: Connection, to: string, holding: TokenHolding): Promise<bigint | null> {
  try {
    const ata = await getAssociatedTokenAddress(new PublicKey(holding.mint), new PublicKey(to), new PublicKey(holding.tokenProgram));
    return (await conn.getAccountInfo(ata, "confirmed")) ? 0n : 2_039_280n;
  } catch {
    return null;
  }
}

export async function estimateFee(conn: Connection, tx: Transaction): Promise<bigint | null> {
  try {
    const fee = await conn.getFeeForMessage(tx.compileMessage(), "confirmed");
    return fee.value == null ? null : BigInt(fee.value);
  } catch {
    return null;
  }
}

export async function waitForSignature(conn: Connection, signature: string, timeoutMs = 45_000): Promise<"confirmed" | "failed" | "timeout"> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    // A failed poll says nothing about the transaction, which is already out.
    // Reporting it as "not sent" would make people send twice.
    const st = await conn.getSignatureStatuses([signature]).catch(() => null);
    const s = st?.value[0];
    if (s) {
      if (s.err) return "failed";
      if (s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized") return "confirmed";
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  return "timeout";
}

export function explorerTxUrl(signature: string, network: NetworkId): string {
  const cluster = network === "mainnet-beta" || network === "custom" ? "" : `?cluster=${network}`;
  return `https://solscan.io/tx/${signature}${cluster}`;
}

export function explorerAddressUrl(addr: string, network: NetworkId): string {
  const cluster = network === "mainnet-beta" || network === "custom" ? "" : `?cluster=${network}`;
  return `https://solscan.io/account/${addr}${cluster}`;
}

