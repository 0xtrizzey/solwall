// Transaction preview: turns blind signing into informed signing.
//
// Two independent signals per transaction:
//   1) static decode of every instruction (works offline, cannot be faked by an RPC)
//   2) simulation, comparing the user's accounts before and after
//
// Rules this module must keep:
// - Every transaction of a batch is examined. One failing transaction must never
//   hide the ones behind it.
// - "Could not check" is its own result. It is never reported as harmless.
// - A failing simulation proves nothing about later: the site can change on-chain
//   state after the signature, so it is a warning and not a reassurance.

import { PublicKey, VersionedTransaction, type AddressLookupTableAccount, type Connection } from "@solana/web3.js";
import { readAccounts } from "./accounts";
import { bytesFromB64, formatRaw, truncateAddress } from "./format";
import { TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from "./spl";
import { KNOWN_TOKENS, WSOL_MINT } from "./tokens";

export interface TxLine {
  label: string;
  tone: "neutral" | "warn" | "danger";
}

export interface BalanceChange {
  /** "SOL" for native, otherwise the mint address */
  mint: string;
  /** null when a token's mint is not one of the known tokens */
  symbol: string | null;
  raw: bigint;
  decimals: number;
}

export interface TxReview {
  /** ok: simulated. fails: simulation returned an error. unknown: could not be simulated. */
  status: "ok" | "fails" | "unknown";
  err?: string;
  changes: BalanceChange[];
  /** things that can cost the user more than the visible amounts */
  dangers: string[];
  /** the owner's lamports before this transaction, once known */
  solBefore?: number;
  /** lamports newly locked in the owner's own token accounts; closing one gives them back */
  rent?: bigint;
  lines: TxLine[];
  programs: string[];
  unknownPrograms: number;
  /** base + priority fee, only when the user pays it */
  feeLamports: bigint;
}

export interface TxAnalysis {
  txs: TxReview[];
  /** sum over all simulated transactions */
  changes: BalanceChange[];
  dangers: string[];
  /** false if at least one transaction could not be simulated successfully */
  verified: boolean;
  feeLamports: bigint;
  /** sum of `rent` over all transactions */
  rent: bigint;
}

const SYSTEM = "11111111111111111111111111111111";
const TOKEN = TOKEN_PROGRAM_ID.toBase58();
const TOKEN22 = TOKEN_2022_PROGRAM_ID.toBase58();
const BUDGET = "ComputeBudget111111111111111111111111111111";
const STAKE = "Stake11111111111111111111111111111111111111";
const LOADER = "BPFLoaderUpgradeab1e11111111111111111111111";

const KNOWN_PROGRAMS: Record<string, string> = {
  [SYSTEM]: "System",
  [TOKEN]: "Token",
  [TOKEN22]: "Token-2022",
  [BUDGET]: "Compute Budget",
  [STAKE]: "Stake",
  ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL: "Associated Token",
  MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr: "Memo",
  JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4: "Jupiter",
  whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc: "Orca",
};

const HIGH_FEE = 10_000_000n; // 0.01 SOL
const DEFAULT_CU_PER_IX = 200_000;
const MAX_CU = 1_400_000;

interface Ix {
  programId: string;
  keys: string[];
  data: Uint8Array;
}

// ---- static decode ----

function u64(d: Uint8Array, off: number): bigint {
  return d.length >= off + 8 ? new DataView(d.buffer, d.byteOffset, d.byteLength).getBigUint64(off, true) : 0n;
}
function u32(d: Uint8Array, off: number): number {
  return d.length >= off + 4 ? new DataView(d.buffer, d.byteOffset, d.byteLength).getUint32(off, true) : -1;
}
const sol = (lamports: bigint) => `${formatRaw(lamports, 9)} SOL`;
const short = (k?: string) => (k && k !== "?" ? truncateAddress(k) : "an address that couldn't be loaded");

function decodeInstructions(tx: VersionedTransaction, tables: AddressLookupTableAccount[] | null): Ix[] {
  const msg = tx.message;
  // Without the lookup tables the extra accounts stay "?" and never get guessed.
  let keyAt = (i: number): string => msg.staticAccountKeys[i]?.toBase58() ?? "?";
  if (tables) {
    const all = msg.getAccountKeys({ addressLookupTableAccounts: tables });
    keyAt = (i) => all.get(i)?.toBase58() ?? "?";
  }
  return msg.compiledInstructions.map((ci) => ({
    programId: keyAt(ci.programIdIndex),
    keys: Array.from(ci.accountKeyIndexes, keyAt),
    data: Uint8Array.from(ci.data),
  }));
}

/** The token program can run a batch (tag 255) of instructions hidden inside one. */
function unbatch(ix: Ix): Ix[] {
  if ((ix.programId !== TOKEN && ix.programId !== TOKEN22) || ix.data[0] !== 255) return [ix];
  const out: Ix[] = [];
  let off = 1;
  let acc = 0;
  while (off + 2 <= ix.data.length) {
    const accounts = ix.data[off];
    const len = ix.data[off + 1];
    out.push({ programId: ix.programId, keys: ix.keys.slice(acc, acc + accounts), data: ix.data.slice(off + 2, off + 2 + len) });
    acc += accounts;
    off += 2 + len;
  }
  return out;
}

export function describe(ixs: Ix[], owner: string): { lines: TxLine[]; dangers: string[]; programs: string[]; unknownPrograms: number } {
  const lines: TxLine[] = [];
  const dangers: string[] = [];
  const programs = new Set<string>();
  const unknown = new Set<string>();
  const danger = (line: string, why: string) => {
    lines.push({ label: line, tone: "danger" });
    dangers.push(why);
  };

  for (const { programId, keys, data: d } of ixs.flatMap(unbatch)) {
    const name = KNOWN_PROGRAMS[programId];
    programs.add(name ?? truncateAddress(programId));
    if (!name) unknown.add(programId);
    const mine = (i: number) => keys[i] === owner;

    if (programId === SYSTEM) {
      switch (u32(d, 0)) {
        case 0:
        case 3:
          lines.push({ label: `Create an account${mine(0) ? ` with ${sol(u32(d, 0) === 0 ? u64(d, 4) : u64(d, 44 + Number(u64(d, 36))))}` : ""}`, tone: "neutral" });
          break;
        case 1:
        case 10:
          if (mine(0)) danger("Hand your account to another program", "Gives control of your whole account to another program. You could lose access to all SOL in it.");
          else lines.push({ label: "Assign an account to a program", tone: "neutral" });
          break;
        case 2:
          lines.push({ label: `${mine(0) ? "Send" : "Transfer"} ${sol(u64(d, 4))} to ${short(keys[1])}`, tone: mine(0) ? "warn" : "neutral" });
          break;
        case 11:
          lines.push({ label: `Transfer ${sol(u64(d, 4))} to ${short(keys[2])}`, tone: mine(1) ? "warn" : "neutral" });
          break;
        case 4:
          danger("Uses a durable nonce", "This signature does not expire. The site can hold it and submit it days later.");
          break;
        case 7:
          if (mine(1)) danger("Change who controls a nonce account", "Hands control of a nonce account to someone else.");
          break;
      }
    } else if (programId === TOKEN || programId === TOKEN22) {
      const t = d[0];
      if (t === 3 || t === 12) lines.push({ label: "Transfer tokens", tone: keys[t === 12 ? 3 : 2] === owner ? "warn" : "neutral" });
      else if (t === 4 || t === 13) {
        const delegate = keys[t === 13 ? 2 : 1];
        const max = u64(d, 1) >= 2n ** 63n;
        danger(`Let ${short(delegate)} spend your tokens`, `Lets ${short(delegate)} take ${max ? "an unlimited amount of" : ""} your tokens later, without asking again.`.replace("  ", " "));
      } else if (t === 6) danger("Change who controls a token account", "Hands control of a token account to someone else.");
      else if (t === 8 || t === 15) lines.push({ label: "Burn tokens", tone: "warn" });
      else if (t > 22 && t !== 35 && t !== 38) lines.push({ label: "Other token operation", tone: "warn" });
      else if (t === 9) lines.push({ label: `Close a token account${keys[1] && keys[1] !== owner ? ` and send its rent to ${short(keys[1])}` : ""}`, tone: keys[1] !== owner ? "warn" : "neutral" });
    } else if (programId === STAKE) {
      const t = u32(d, 0);
      if (t === 1 || t === 8 || t === 10 || t === 11) danger("Change who controls a stake account", "Hands control of staked SOL to someone else.");
      else if (t === 4) lines.push({ label: `Withdraw stake to ${short(keys[1])}`, tone: keys[1] === owner ? "neutral" : "warn" });
    } else if (programId === LOADER) {
      const t = u32(d, 0);
      if (t === 4 || t === 7) danger("Change a program's upgrade authority", "Hands control of an on-chain program to someone else.");
    }
  }
  return { lines, dangers, programs: [...programs], unknownPrograms: unknown.size };
}

function feeOf(tx: VersionedTransaction, ixs: Ix[], owner: string): bigint {
  if (tx.message.staticAccountKeys[0]?.toBase58() !== owner) return 0n;
  let price = 0n;
  let limit = -1;
  let work = 0;
  for (const ix of ixs) {
    if (ix.programId !== BUDGET) {
      work++;
      continue;
    }
    if (ix.data[0] === 2) limit = u32(ix.data, 1);
    if (ix.data[0] === 3) price = u64(ix.data, 1);
  }
  const units = BigInt(Math.min(limit >= 0 ? limit : work * DEFAULT_CU_PER_IX, MAX_CU));
  return BigInt(tx.message.header.numRequiredSignatures) * 5000n + (price * units + 999_999n) / 1_000_000n;
}

// ---- before/after comparison ----

interface RawAccount {
  lamports: bigint;
  owner: string;
  data: Uint8Array;
}
interface TokenState {
  mint: string;
  owner: string;
  amount: bigint;
  delegate: string | null;
  delegated: bigint;
  closeAuthority: string | null;
}

/** SPL token account layout (165 bytes, Token-2022 appends a type byte of 2). */
function readToken(acc: RawAccount | null): TokenState | null {
  if (!acc || (acc.owner !== TOKEN && acc.owner !== TOKEN22)) return null;
  const d = acc.data;
  if (d.length !== 165 && !(d.length > 165 && d[165] === 2)) return null;
  const key = (o: number) => new PublicKey(d.slice(o, o + 32)).toBase58();
  return {
    mint: key(0),
    owner: key(32),
    amount: u64(d, 64),
    delegate: u32(d, 72) === 1 ? key(76) : null,
    delegated: u64(d, 121),
    closeAuthority: u32(d, 129) === 1 ? key(133) : null,
  };
}

export function compareAccounts(
  owner: string,
  addresses: string[],
  before: (RawAccount | null)[],
  after: (RawAccount | null)[],
): { sol: bigint; rent: bigint; tokens: Map<string, bigint>; dangers: string[] } {
  let solChange = 0n;
  let rent = 0n;
  // Wrapped SOL is counted as a token, so only the rest of its lamports is rent.
  const locked = (acc: RawAccount, t: TokenState) => acc.lamports - (t.mint === WSOL_MINT ? t.amount : 0n);
  const tokens = new Map<string, bigint>();
  const dangers: string[] = [];
  const add = (mint: string, v: bigint) => tokens.set(mint, (tokens.get(mint) ?? 0n) + v);

  addresses.forEach((address, i) => {
    const pre = before[i];
    const post = after[i];
    if (address === owner) {
      solChange = (post?.lamports ?? 0n) - (pre?.lamports ?? 0n);
      if (post && post.owner !== SYSTEM && post.lamports > 0n) {
        dangers.push("Gives control of your whole account to another program. You could lose access to all SOL in it.");
      }
      return;
    }
    const a = readToken(pre);
    const b = readToken(post);
    if (a?.owner === owner) {
      add(a.mint, -a.amount);
      rent -= locked(pre!, a);
    }
    if (b?.owner === owner) {
      add(b.mint, b.amount);
      rent += locked(post!, b);
    }
    if (a?.owner === owner && b && b.owner !== owner) dangers.push("Hands one of your token accounts to someone else.");
    if (b?.owner === owner) {
      if (b.delegate && b.delegate !== owner && b.delegated > 0n && (a?.delegate !== b.delegate || b.delegated > a.delegated)) {
        dangers.push(`Lets ${short(b.delegate)} take your tokens later, without asking again.`);
      }
      if (b.closeAuthority && b.closeAuthority !== owner && a?.closeAuthority !== b.closeAuthority) {
        dangers.push("Lets someone else close one of your token accounts.");
      }
    }
  });
  for (const [m, v] of tokens) if (v === 0n) tokens.delete(m);
  return { sol: solChange, rent, tokens, dangers };
}

async function loadTables(conn: Connection, tx: VersionedTransaction): Promise<AddressLookupTableAccount[]> {
  const lookups = "addressTableLookups" in tx.message ? tx.message.addressTableLookups : [];
  return Promise.all(
    lookups.map(async (l) => {
      const table = (await conn.getAddressLookupTable(l.accountKey)).value;
      if (!table) throw new Error("lookup table missing");
      return table;
    }),
  );
}

async function decimalsOf(conn: Connection, mint: string): Promise<number> {
  const known = KNOWN_TOKENS[mint];
  if (known) return known.decimals;
  const info = await conn.getAccountInfo(new PublicKey(mint));
  if (!info || info.data.length < 45) throw new Error("mint missing");
  return info.data[44];
}

async function reviewOne(conn: Connection, bytes: Uint8Array, owner: string): Promise<TxReview> {
  const review: TxReview = { status: "unknown", changes: [], dangers: [], lines: [], programs: [], unknownPrograms: 0, feeLamports: 0n };
  let tx: VersionedTransaction;
  try {
    tx = VersionedTransaction.deserialize(bytes);
  } catch {
    review.dangers.push("This transaction can't be read.");
    return review;
  }

  let tables: AddressLookupTableAccount[] | null = null;
  try {
    tables = await loadTables(conn, tx);
  } catch {
    /* decoded with "?" below, and left unverified */
  }
  let ixs: Ix[];
  try {
    ixs = decodeInstructions(tx, tables);
  } catch {
    // An index outside its lookup table. Decode what is certain, verify nothing.
    tables = null;
    ixs = decodeInstructions(tx, null);
  }
  const d = describe(ixs, owner);
  review.lines = d.lines;
  review.programs = d.programs;
  review.unknownPrograms = d.unknownPrograms;
  review.dangers.push(...d.dangers);
  review.feeLamports = feeOf(tx, ixs, owner);
  if (review.feeLamports > HIGH_FEE) review.dangers.push(`Sets an unusually high network fee of ${sol(review.feeLamports)}.`);
  if (!tables) return review;

  try {
    const keys = tx.message.getAccountKeys({ addressLookupTableAccounts: tables });
    const writable: string[] = [];
    for (let i = 0; i < keys.length; i++) {
      const k = keys.get(i)!.toBase58();
      if (tx.message.isAccountWritable(i) || k === owner) writable.push(k);
    }
    if (writable.length > 100) return review;
    const [before, sim] = await Promise.all([
      readAccounts(conn, writable.map((k) => new PublicKey(k))),
      conn.simulateTransaction(tx, {
        sigVerify: false,
        replaceRecentBlockhash: true,
        commitment: "confirmed",
        accounts: { encoding: "base64", addresses: writable },
      }),
    ]);
    if (sim.value.err) {
      review.status = "fails";
      review.err = (typeof sim.value.err === "string" ? sim.value.err : JSON.stringify(sim.value.err, (_, v) => (typeof v === "bigint" ? String(v) : v))).slice(0, 120);
      return review;
    }
    const post = sim.value.accounts;
    if (!post || post.length !== writable.length || before.length !== writable.length) return review;
    const diff = compareAccounts(
      owner,
      writable,
      before.map((a) => a && { lamports: BigInt(a.lamports), owner: a.owner.toBase58(), data: new Uint8Array(a.data) }),
      post.map((a) => a && { lamports: BigInt(a.lamports), owner: String(a.owner), data: bytesFromB64(a.data[0] ?? "") }),
    );
    review.solBefore = Number(before[writable.indexOf(owner)]?.lamports ?? 0);
    review.rent = diff.rent;
    if (diff.sol !== 0n) review.changes.push({ mint: "SOL", symbol: "SOL", raw: diff.sol, decimals: 9 });
    for (const [mint, raw] of diff.tokens) {
      review.changes.push({ mint, symbol: KNOWN_TOKENS[mint]?.symbol ?? null, raw, decimals: await decimalsOf(conn, mint) });
    }
    // The same allowance can show up in both signals; report it once.
    const who = (t: string) => /^Lets (\S+) take/.exec(t)?.[1];
    review.dangers.push(...diff.dangers.filter((x) => !who(x) || !review.dangers.some((y) => who(y) === who(x))));
    review.status = "ok";
  } catch {
    review.changes = [];
    review.status = "unknown";
  }
  return review;
}

export async function analyzeTransactions(conn: Connection, txs: Uint8Array[], owner: string): Promise<TxAnalysis> {
  const reviews: TxReview[] = [];
  // Small groups: a public RPC throttles 50 parallel simulations.
  for (let i = 0; i < txs.length; i += 5) {
    reviews.push(...(await Promise.all(txs.slice(i, i + 5).map((b) => reviewOne(conn, b, owner)))));
  }
  const sum = new Map<string, BalanceChange>();
  for (const c of reviews.flatMap((r) => r.changes)) {
    const prev = sum.get(c.mint);
    sum.set(c.mint, prev ? { ...prev, raw: prev.raw + c.raw } : { ...c });
  }
  const changes = [...sum.values()].filter((c) => c.raw !== 0n);
  const dangers = new Set(reviews.flatMap((r) => r.dangers));
  // A plain transfer is all a drainer needs, so size alone has to be a warning.
  const had = Math.max(0, ...reviews.map((r) => r.solBefore ?? 0));
  const out = -Number(sum.get("SOL")?.raw ?? 0n);
  if (had > 10_000_000 && out >= had * 0.9 && !changes.some((c) => c.raw > 0n)) {
    dangers.add("Takes almost all SOL in this account and gives nothing back.");
  }
  return {
    txs: reviews,
    changes,
    dangers: [...dangers],
    verified: reviews.length > 0 && reviews.every((r) => r.status === "ok"),
    feeLamports: reviews.reduce((n, r) => n + r.feeLamports, 0n),
    rent: reviews.reduce((n, r) => n + (r.rent ?? 0n), 0n),
  };
}

// ---- swap guard ----


export class SecurityError extends Error {}

/**
 * The swap transaction is built by a third party. It is signed only if the
 * simulation proves it does what the user was shown. Anything unproven stops
 * the swap (fails closed).
 */
export function assertSwapMatches(a: TxAnalysis, want: { inMint: string; outMint: string; inRaw: bigint; minOutRaw: bigint }): void {
  if (a.txs.length !== 1 || !a.verified) {
    throw new SecurityError("This swap couldn't be checked before signing, so it was stopped. Nothing was sent.");
  }
  if (a.dangers.length > 0) {
    throw new SecurityError(`Stopped: the swap transaction does more than swap. ${a.dangers[0]} Nothing was sent.`);
  }
  const raw = (mint: string) => a.changes.find((c) => c.mint === mint)?.raw ?? 0n;
  // Swaps wrap and unwrap SOL on the way, so native and wrapped count as one sum.
  // Looking at native SOL alone would let wrapped SOL leave the wallet unnoticed.
  // The network fee and the rent locked in the user's own accounts are measured and
  // added back. A flat allowance would let a small swap pay out nothing at all.
  const change = (mint: string) => (mint === WSOL_MINT ? raw("SOL") + raw(WSOL_MINT) + a.feeLamports + a.rent : raw(mint));
  const solIn = want.inMint === WSOL_MINT ? want.inRaw : 0n;
  if (-change(WSOL_MINT) > solIn || (want.inMint !== WSOL_MINT && -change(want.inMint) > want.inRaw)) {
    throw new SecurityError("Stopped: the swap would take more than the amount you entered. Nothing was sent.");
  }
  if (change(want.outMint) < want.minOutRaw) {
    throw new SecurityError("Stopped: you would receive less than quoted. Nothing was sent.");
  }
  const allowed = new Set(["SOL", want.inMint, want.outMint]);
  if (a.changes.some((c) => c.raw < 0n && !allowed.has(c.mint))) {
    throw new SecurityError("Stopped: the swap would take other tokens from your wallet. Nothing was sent.");
  }
}
