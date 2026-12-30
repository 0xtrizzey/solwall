// All secret-touching logic lives here, in the background service worker.
// The popup is pure UI; content scripts only relay. Decrypted secrets exist
// only in chrome.storage.session (memory-only) and are wiped on lock,
// auto-lock alarm, or browser exit.

import { Connection, Keypair, PublicKey, SendTransactionError, Transaction, VersionedTransaction } from "@solana/web3.js";
import {
  createEncryptedVault,
  openVault,
  reencryptVault,
  exportSessionKey,
  importSessionKey,
  verifyPassword as cryptoVerifyPassword,
  type EncryptedVault,
} from "../lib/crypto";
import {
  deriveForScheme,
  deriveFromSeed,
  keypairFromSecretInput,
  newMnemonic,
  isValidMnemonic,
  normalizeMnemonic,
  secretKeyToBase58,
  seedFor,
  SOLANA_SCHEMES,
  type SchemeId,
} from "../lib/keyring";
import { localGet, localSet, sessionGet, sessionRemove, sessionSet, clearAll } from "../lib/storage";
import { b64FromBytes, bytesFromB64, truncateAddress, uid } from "../lib/format";
import { parseRpcUrl, rpcUrl } from "../lib/rpc";
import { parseAddress } from "../lib/recipient";
import { cleanLabel } from "../lib/text";
import { FIAT_CURRENCIES } from "../lib/prices";
import { friendlyTxError } from "../lib/errors";
import {
  AUTO_LOCK_MINUTES,
  NETWORKS,
  STORAGE_KEYS,
  type ApprovalRequest,
  type BgRequest,
  type BgResponse,
  type DappMethod,
  type DappParams,
  type NetworkId,
  type Preferences,
  type Snapshot,
  type VaultMeta,
  type VaultSecrets,
  type VaultWallet,
  type WalletMeta,
} from "../lib/types";
import bs58 from "bs58";
import nacl from "tweetnacl";
import { isVersionedTransaction, looksLikeTransactionPayload, parseTransaction } from "../lib/txbytes";
import { buildSignInMessage, checkSignInInput, domainAllowed, parseSignInInput, signInDomainsIn, type SolanaSignInInput } from "../lib/siws";
import { assertPasswordPolicy } from "../lib/password";
import { isPageOrigin } from "./router";

export { newMnemonic, isValidMnemonic };

interface SessionData {
  secrets: VaultSecrets & { meta: VaultMeta };
  /** raw AES key (memory-only session storage) so mutations re-encrypt without the password */
  keyB64: string;
}

const DEFAULT_PREFS: Preferences = {
  network: "mainnet-beta",
  customRpcUrl: "",
  autoLockMinutes: 15,
  fiat: "USD",
};

// ---- ordering ----
// Every read-modify-write of the vault runs alone. Without this, two messages
// that overlap overwrite each other's changes.
let queue: Promise<unknown> = Promise.resolve();
function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}
// Locking never waits in that queue. It bumps this counter, and a write that
// started before the lock may not put the session back.
let lockEpoch = 0;

function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    let done = false;
    const t = setTimeout(() => {
      if (!done) {
        done = true;
        resolve(fallback);
      }
    }, ms);
    p.then((v) => {
      if (!done) {
        done = true;
        clearTimeout(t);
        resolve(v);
      }
    }).catch(() => {
      if (!done) {
        done = true;
        clearTimeout(t);
        resolve(fallback);
      }
    });
  });
}

// ---- import: derivation-path discovery ----
// Different Solana wallets use different derivation paths. On import we scan the
// known schemes for the one that actually holds funds/history, so any Solana
// recovery phrase lands on the user's real accounts (not an empty address).

async function accountActive(conn: Connection, pubkey: PublicKey): Promise<boolean> {
  const [bal, sigs] = await Promise.all([
    conn.getBalance(pubkey).catch(() => 0),
    conn.getSignaturesForAddress(pubkey, { limit: 1 }).catch(() => [] as unknown[]),
  ]);
  return bal > 0 || sigs.length > 0;
}

async function discoverMnemonic(mnemonic: string): Promise<{ scheme: SchemeId; indices: number[] }> {
  const fallback = { scheme: "bip44-change" as SchemeId, indices: [0] };
  try {
    const conn = await activeConnection();
    // Pick the scheme whose first account shows on-chain activity.
    let chosen: SchemeId | null = null;
    for (const s of SOLANA_SCHEMES) {
      const kp = deriveForScheme(mnemonic, s.id, 0);
      if (await withTimeout(accountActive(conn, kp.publicKey), 3000, false)) {
        chosen = s.id;
        break;
      }
    }
    if (!chosen) return fallback; // nothing funded anywhere → standard, account 0
    if (chosen === "bip44-root") return { scheme: chosen, indices: [0] };
    // Gap-limit scan for additional active accounts in the chosen scheme.
    const indices: number[] = [];
    let empty = 0;
    for (let i = 0; i < 10 && empty < 3; i++) {
      const kp = deriveForScheme(mnemonic, chosen, i);
      if (await withTimeout(accountActive(conn, kp.publicKey), 3000, false)) {
        indices.push(i);
        empty = 0;
      } else {
        empty++;
      }
    }
    return { scheme: chosen, indices: indices.length ? indices : [0] };
  } catch {
    return fallback;
  }
}

// Import must NEVER hang on the network. If the user forces a scheme we use it
// directly (instant, offline). Otherwise auto-detect runs under a hard total
// time budget and falls back to the standard path if the RPC is slow.
async function buildMnemonicWallet(
  id: string,
  mnemonic: string,
  walletName: string,
  forcedScheme?: SchemeId,
): Promise<{ vw: VaultWallet; mw: WalletMeta; active: string }> {
  const normalized = normalizeMnemonic(mnemonic);
  const { scheme, indices } = forcedScheme
    ? { scheme: forcedScheme, indices: [0] }
    : await withTimeout(discoverMnemonic(normalized), 7000, { scheme: "bip44-change" as SchemeId, indices: [0] });
  const mw: WalletMeta = {
    id,
    name: walletName,
    type: "mnemonic",
    accounts: indices.map((index, n) => ({
      index,
      name: `Account ${n + 1}`,
      pubkey: deriveForScheme(normalized, scheme, index).publicKey.toBase58(),
    })),
  };
  const vw: VaultWallet = { id, type: "mnemonic", scheme, mnemonic: normalized, accounts: indices.map((index) => ({ index })) };
  return { vw, mw, active: mw.accounts[0].pubkey };
}

// ---- state helpers ----

async function getPrefs(): Promise<Preferences> {
  const stored: Partial<Preferences> = (await localGet<Preferences>(STORAGE_KEYS.pub)) ?? {};
  // This record is not encrypted, so treat it like any other outside input.
  const network = stored.network && (stored.network === "custom" || stored.network in NETWORKS) ? stored.network : DEFAULT_PREFS.network;
  const customRpcUrl = parseRpcUrl(stored.customRpcUrl ?? "") ?? "";
  return {
    network: network === "custom" && !customRpcUrl ? DEFAULT_PREFS.network : network,
    customRpcUrl,
    autoLockMinutes: AUTO_LOCK_MINUTES.find((m) => m === stored.autoLockMinutes) ?? DEFAULT_PREFS.autoLockMinutes,
    fiat: FIAT_CURRENCIES.includes(stored.fiat ?? "") ? stored.fiat! : DEFAULT_PREFS.fiat,
  };
}

async function setPrefs(patch: Partial<Preferences>): Promise<void> {
  await localSet(STORAGE_KEYS.pub, { ...(await getPrefs()), ...patch });
}

async function getSession(): Promise<SessionData | undefined> {
  return sessionGet<SessionData>(STORAGE_KEYS.session);
}

async function requireSession(): Promise<SessionData> {
  const s = await getSession();
  if (!s) throw new Error("Wallet is locked");
  return s;
}

/** Read the vault, change it, write it back, as one step. */
function mutate(fn: (secrets: SessionData["secrets"]) => void | Promise<void>): Promise<void> {
  return exclusive(async () => {
    const epoch = lockEpoch;
    const session = await requireSession();
    await fn(session.secrets);
    await saveSession(session, epoch);
  });
}

// Re-encrypt the vault with the in-memory session key (mutations only; the
// vault must already exist). Never touches the password.
async function saveSession(session: SessionData, epoch: number): Promise<void> {
  const prev = await localGet<EncryptedVault>(STORAGE_KEYS.vault);
  if (!prev) throw new Error("Wallet is locked");
  const key = await importSessionKey(session.keyB64);
  const enc = await reencryptVault(key, prev, JSON.stringify(session.secrets));
  if (epoch !== lockEpoch) throw new Error("Wallet is locked");
  await localSet(STORAGE_KEYS.vault, enc);
  // No await between this check and the write: a lock that arrives later removes
  // the session after us, a lock that arrived earlier is seen here.
  if (epoch !== lockEpoch) return;
  await sessionSet(STORAGE_KEYS.session, session);
}

/**
 * Names and addresses as the vault proves them. Every address is derived from
 * its key, so an address edited on disk can never reach the Receive screen. An
 * account in the vault is never dropped, only given a default name.
 */
export function reconcileMeta(wallets: VaultWallet[], prior?: Partial<VaultMeta>): VaultMeta {
  let count = 0;
  const out: WalletMeta[] = wallets.map((w, n) => {
    const old = prior?.wallets?.find((m) => m.id === w.id);
    const seed = w.mnemonic ? seedFor(w.mnemonic) : null;
    const scheme = w.scheme ?? "bip44-change";
    const named = (index: number) => cleanLabel(old?.accounts?.find((a) => a.index === index)?.name) || `Account ${count}`;
    const accounts = w.accounts.map((a) => {
      count++;
      const kp = seed ? deriveFromSeed(seed, scheme, a.index) : keypairFromSecretInput(a.secretKey!);
      return { index: a.index, name: named(a.index), pubkey: kp.publicKey.toBase58() };
    });
    return { id: w.id, name: cleanLabel(old?.name) || `Wallet ${n + 1}`, type: w.type, accounts };
  });
  const want = prior?.active;
  const found = want && out.find((w) => w.id === want.walletId)?.accounts.find((a) => a.pubkey === want.pubkey);
  const active = found ? { walletId: want.walletId, pubkey: want.pubkey } : out[0] ? { walletId: out[0].id, pubkey: out[0].accounts[0].pubkey } : null;
  return { wallets: out, active };
}

async function snapshot(): Promise<Snapshot> {
  const [vault, session, prefs] = await Promise.all([
    localGet<EncryptedVault>(STORAGE_KEYS.vault),
    getSession(),
    getPrefs(),
  ]);
  const meta = session?.secrets.meta;
  return {
    hasVault: !!vault,
    locked: !session,
    pub: { ...prefs, wallets: meta?.wallets ?? [], active: meta?.active ?? null },
    connectedSites: session?.secrets.connectedSites ?? {},
    addressBook: session?.secrets.addressBook ?? [],
  };
}

function resetAutoLock(minutes: number): void {
  if (typeof chrome.alarms === "undefined") return;
  chrome.alarms.create("solwall-autolock", { delayInMinutes: minutes }); // replaces the previous one
}

export async function lockNow(): Promise<void> {
  lockEpoch++;
  await sessionRemove(STORAGE_KEYS.session);
  chrome.alarms?.clear("solwall-autolock");
  await notifyPeers({ event: "disconnect" });
}

// ---- signing helpers ----

function hasAccount(meta: VaultMeta, pubkey: string): boolean {
  return meta.wallets.some((w) => w.accounts.some((a) => a.pubkey === pubkey));
}

function keypairFor(secrets: SessionData["secrets"], pubkey: string): Keypair {
  for (const m of secrets.meta.wallets) {
    const acc = m.accounts.find((a) => a.pubkey === pubkey);
    const w = acc && secrets.wallets.find((v) => v.id === m.id);
    if (!w) continue;
    const secret = w.accounts.find((a) => a.index === acc.index)?.secretKey;
    const kp = w.mnemonic ? deriveForScheme(w.mnemonic, w.scheme ?? "bip44-change", acc.index) : secret ? keypairFromSecretInput(secret) : null;
    if (kp && kp.publicKey.toBase58() === pubkey) return kp;
  }
  throw new Error("Account not found in vault");
}

function signTxBytes(kp: Keypair, txBytes: Uint8Array): Uint8Array {
  parseTransaction(txBytes); // size, version and shape
  if (isVersionedTransaction(txBytes)) {
    const vtx = VersionedTransaction.deserialize(txBytes);
    vtx.sign([kp]);
    return vtx.serialize();
  }
  const tx = Transaction.from(txBytes);
  tx.partialSign(kp);
  return new Uint8Array(tx.serialize({ requireAllSignatures: false, verifySignatures: false }));
}

/**
 * Send a signed transaction and return its signature.
 *
 * Only a clear refusal is an error. If the answer got lost, the transaction may
 * be on its way, so the caller gets the signature (known before sending) and
 * looks it up. Calling that a failure would make people send the same money twice.
 */
async function broadcast(signed: Uint8Array): Promise<string> {
  const conn = await activeConnection();
  try {
    return await conn.sendRawTransaction(signed, { skipPreflight: false, maxRetries: 3 });
  } catch (e) {
    const refused = e instanceof SendTransactionError || (e instanceof Error && /^4(?!08)\d\d /.test(e.message));
    if (refused) throw e;
    return bs58.encode(VersionedTransaction.deserialize(signed).signatures[0]);
  }
}

async function activeConnection(): Promise<Connection> {
  const prefs = await getPrefs();
  return new Connection(rpcUrl(prefs.network, prefs.customRpcUrl), { commitment: "confirmed" });
}

// ---- dApp approval plumbing ----

interface Pending {
  request: ApprovalRequest;
  resolve: (r: BgResponse) => void;
  windowId?: number;
  timer: ReturnType<typeof setTimeout>;
}
const pendingApprovals = new Map<string, Pending>();
const MAX_PENDING = 5;

// Someone who keeps saying no must not be worn down by an endless row of
// windows: after three refusals in a minute the site is ignored for a minute.
const refusals = new Map<string, number[]>();
function isMuted(origin: string): boolean {
  return (refusals.get(origin) ?? []).filter((t) => Date.now() - t < 60_000).length >= 3;
}

function finish(id: string, result: BgResponse, refused = false): void {
  const p = pendingApprovals.get(id);
  if (!p) return;
  pendingApprovals.delete(id);
  clearTimeout(p.timer);
  if (refused) {
    const recent = (refusals.get(p.request.origin) ?? []).filter((t) => Date.now() - t < 60_000);
    refusals.set(p.request.origin, [...recent, Date.now()]);
  }
  p.resolve(result);
}

/** Closing the window is an answer: no. */
export function approvalWindowClosed(windowId: number): void {
  for (const [id, p] of pendingApprovals) {
    if (p.windowId === windowId) finish(id, { ok: false, error: "User rejected the request" }, true);
  }
}

function awaitApproval(origin: string, payload: ApprovalRequest["payload"]): Promise<BgResponse> {
  const reply = (error: string) => Promise.resolve<BgResponse>({ ok: false, error });
  if (isMuted(origin)) return reply("User rejected the request");
  const open = [...pendingApprovals.values()].find((p) => p.request.origin === origin);
  if (open) {
    if (open.windowId != null) void chrome.windows.update(open.windowId, { focused: true }).catch(() => {});
    return reply("A request is already pending for this origin");
  }
  if (pendingApprovals.size >= MAX_PENDING) return reply("Too many open requests");

  const request: ApprovalRequest = { id: uid(), origin, payload, createdAt: Date.now() };
  return new Promise<BgResponse>((resolve) => {
    // Hard timeout so an ignored window doesn't hang the dApp forever.
    const timer = setTimeout(() => finish(request.id, { ok: false, error: "Request timed out" }), 5 * 60_000);
    const pending: Pending = { request, resolve, timer };
    pendingApprovals.set(request.id, pending);
    const url = chrome.runtime.getURL(`popup.html#/approve/${request.id}`);
    chrome.windows.create({ url, type: "popup", width: 392, height: 680, focused: true }).then(
      (w) => {
        pending.windowId = w?.id;
      },
      () => finish(request.id, { ok: false, error: "The approval window couldn't be opened" }),
    );
  });
}

// ---- events to pages ----
// Only documents that connected get told anything. Broadcasting to every tab
// would tell every website that this wallet exists and which address it uses.

interface Peer {
  tabId: number;
  documentId: string;
  origin: string;
}

async function rememberPeer(origin: string, peer?: { tabId: number; documentId: string }): Promise<void> {
  if (!peer) return;
  const peers = (await sessionGet<Peer[]>(STORAGE_KEYS.peers)) ?? [];
  if (peers.some((p) => p.documentId === peer.documentId)) return;
  await sessionSet(STORAGE_KEYS.peers, [...peers, { ...peer, origin }].slice(-200));
}

async function notifyPeers(payload: { event: "disconnect" }, origin?: string): Promise<void> {
  const peers = (await sessionGet<Peer[]>(STORAGE_KEYS.peers)) ?? [];
  const hit = peers.filter((p) => origin === undefined || p.origin === origin);
  if (hit.length === 0) return;
  await sessionSet(STORAGE_KEYS.peers, peers.filter((p) => !hit.includes(p)));
  for (const p of hit) {
    // documentId pins the message to that exact page, not to whatever loaded since.
    chrome.tabs.sendMessage(p.tabId, { solwallEvent: payload }, { documentId: p.documentId }).catch(() => {});
  }
}

// ---- wallet mutations ----

function nextAccountName(meta: VaultMeta): string {
  return `Account ${meta.wallets.reduce((n, w) => n + w.accounts.length, 0) + 1}`;
}

const isScheme = (s: unknown): s is SchemeId => SOLANA_SCHEMES.some((x) => x.id === s);

// ---- main dispatcher ----

export async function handleMessage(
  msg: BgRequest,
  sender: { origin?: string; trusted?: boolean; peer?: { tabId: number; documentId: string } } = {},
): Promise<BgResponse> {
  try {
    // Auto-lock is driven purely by genuine user activity: it is armed on
    // unlock/create and re-armed only by the heartbeat message (which our UI
    // sends on mousemove/keydown). Internal or programmatic messages — snapshot
    // polls, an idle approval window sitting open, dApp calls — must NOT extend
    // the unlock window. (`sender.trusted` is still enforced by the router.)

    switch (msg.type) {
      case "getSnapshot":
        return ok(await snapshot());

      case "createVault": {
        assertPasswordPolicy(msg.password);
        if (await localGet<EncryptedVault>(STORAGE_KEYS.vault)) throw new Error("A wallet already exists");
        const id = uid();
        const name = cleanLabel(msg.walletName) || "Wallet 1";
        let vw: VaultWallet;
        let mw: WalletMeta;
        if (msg.secretKey) {
          const kp = keypairFromSecretInput(msg.secretKey);
          vw = { id, type: "privateKey", accounts: [{ index: -1, secretKey: secretKeyToBase58(kp) }] };
          mw = { id, name, type: "privateKey", accounts: [{ index: -1, name: "Account 1", pubkey: kp.publicKey.toBase58() }] };
        } else {
          if (!msg.mnemonic || !isValidMnemonic(msg.mnemonic)) throw new Error("Invalid recovery phrase");
          ({ vw, mw } = await buildMnemonicWallet(id, msg.mnemonic, name, isScheme(msg.scheme) ? msg.scheme : undefined));
        }
        return await exclusive(async () => {
          if (await localGet<EncryptedVault>(STORAGE_KEYS.vault)) throw new Error("A wallet already exists");
          const secrets = { wallets: [vw], meta: { wallets: [mw], active: { walletId: id, pubkey: mw.accounts[0].pubkey } } };
          const { vault: blob, key } = await createEncryptedVault(msg.password, JSON.stringify(secrets));
          await localSet(STORAGE_KEYS.vault, blob);
          await setPrefs({});
          await sessionSet(STORAGE_KEYS.session, { secrets, keyB64: await exportSessionKey(key) } satisfies SessionData);
          resetAutoLock((await getPrefs()).autoLockMinutes);
          return ok(await snapshot());
        });
      }

      case "unlock":
        return await exclusive(async () => {
          const vault = await localGet<EncryptedVault>(STORAGE_KEYS.vault);
          if (!vault) throw new Error("No wallet found");
          let opened: Awaited<ReturnType<typeof openVault>>;
          try {
            opened = await openVault(msg.password, vault);
          } catch {
            throw new Error("Incorrect password");
          }
          const stored = JSON.parse(opened.plaintext) as VaultSecrets;
          // Vaults from 1.0 kept names and addresses next to the vault, unencrypted.
          const legacy = stored.meta ? undefined : await localGet<Partial<VaultMeta>>(STORAGE_KEYS.pub);
          const secrets = { ...stored, meta: reconcileMeta(stored.wallets, stored.meta ?? legacy) };
          const plaintext = JSON.stringify(secrets);
          let sessionKey = opened.key;
          if (opened.needsUpgrade || plaintext !== opened.plaintext) {
            // Write the vault first, strip the plain copy second: a crash in between
            // leaves both, never neither. A failure must not block the unlock.
            try {
              if (opened.needsUpgrade) {
                const upgraded = await createEncryptedVault(msg.password, plaintext);
                await localSet(STORAGE_KEYS.vault, upgraded.vault);
                sessionKey = upgraded.key;
              } else {
                await localSet(STORAGE_KEYS.vault, await reencryptVault(opened.key, vault, plaintext));
              }
              await setPrefs({}); // rewrites the record with preferences only
            } catch {
              /* keep the old files; the next unlock tries again */
            }
          }
          await sessionSet(STORAGE_KEYS.session, { secrets, keyB64: await exportSessionKey(sessionKey) } satisfies SessionData);
          resetAutoLock((await getPrefs()).autoLockMinutes);
          return ok(await snapshot());
        });

      case "lock":
        await lockNow();
        return ok(await snapshot());

      case "addMnemonicWallet": {
        if (!isValidMnemonic(msg.mnemonic)) throw new Error("Invalid recovery phrase");
        const normalized = normalizeMnemonic(msg.mnemonic);
        const known = (w: VaultWallet) => w.mnemonic === normalized;
        if ((await requireSession()).secrets.wallets.some(known)) throw new Error("This recovery phrase is already imported");
        // The scan can take seconds, so it runs before the vault is read for writing.
        const { vw, mw } = await buildMnemonicWallet(uid(), normalized, cleanLabel(msg.name) || "Wallet", isScheme(msg.scheme) ? msg.scheme : undefined);
        await mutate((s) => {
          if (s.wallets.some(known)) throw new Error("This recovery phrase is already imported");
          s.wallets.push(vw);
          s.meta.wallets.push(mw);
          s.meta.active = { walletId: mw.id, pubkey: mw.accounts[0].pubkey };
        });
        return ok(await snapshot());
      }

      case "importPrivateKey": {
        const kp = keypairFromSecretInput(msg.secretKey);
        const pubkey = kp.publicKey.toBase58();
        await mutate((s) => {
          if (hasAccount(s.meta, pubkey)) throw new Error("This account is already in your wallet");
          const id = uid();
          s.wallets.push({ id, type: "privateKey", accounts: [{ index: -1, secretKey: secretKeyToBase58(kp) }] });
          s.meta.wallets.push({
            id,
            name: cleanLabel(msg.name) || "Imported",
            type: "privateKey",
            accounts: [{ index: -1, name: nextAccountName(s.meta), pubkey }],
          });
          s.meta.active = { walletId: id, pubkey };
        });
        return ok(await snapshot());
      }

      case "addAccount":
        await mutate((s) => {
          const wallet = s.wallets.find((w) => w.id === msg.walletId);
          const meta = s.meta.wallets.find((w) => w.id === msg.walletId);
          if (!wallet || !meta) throw new Error("Wallet not found");
          if (!wallet.mnemonic) throw new Error("Only recovery-phrase wallets can add accounts");
          const scheme = wallet.scheme ?? "bip44-change";
          if (scheme === "bip44-root") throw new Error("This wallet type has a single account");
          const index = Math.max(...wallet.accounts.map((a) => a.index)) + 1;
          const pubkey = deriveForScheme(wallet.mnemonic, scheme, index).publicKey.toBase58();
          wallet.accounts.push({ index });
          meta.accounts.push({ index, name: nextAccountName(s.meta), pubkey });
          s.meta.active = { walletId: msg.walletId, pubkey };
        });
        return ok(await snapshot());

      case "renameAccount":
        await mutate((s) => {
          const acc = s.meta.wallets.find((w) => w.id === msg.walletId)?.accounts.find((a) => a.pubkey === msg.pubkey);
          if (!acc) throw new Error("Account not found");
          acc.name = cleanLabel(msg.name) || acc.name;
        });
        return ok(await snapshot());

      case "renameWallet":
        await mutate((s) => {
          const w = s.meta.wallets.find((w) => w.id === msg.walletId);
          if (!w) throw new Error("Wallet not found");
          w.name = cleanLabel(msg.name) || w.name;
        });
        return ok(await snapshot());

      case "removeWallet": {
        await verifyPassword(msg.password);
        const gone: string[] = [];
        await mutate((s) => {
          if (s.meta.wallets.length <= 1) throw new Error("Cannot remove your only wallet");
          const removed = s.meta.wallets.find((w) => w.id === msg.walletId);
          if (!removed) throw new Error("Wallet not found");
          s.wallets = s.wallets.filter((w) => w.id !== msg.walletId);
          s.meta.wallets = s.meta.wallets.filter((w) => w.id !== msg.walletId);
          if (s.meta.active?.walletId === msg.walletId) {
            const first = s.meta.wallets[0];
            s.meta.active = { walletId: first.id, pubkey: first.accounts[0].pubkey };
          }
          for (const [origin, site] of Object.entries(s.connectedSites ?? {})) {
            if (!removed.accounts.some((a) => a.pubkey === site.pubkey)) continue;
            delete s.connectedSites![origin];
            gone.push(origin);
          }
        });
        for (const origin of gone) await notifyPeers({ event: "disconnect" }, origin);
        return ok(await snapshot());
      }

      case "setActive":
        // A connected site keeps the account it was approved for. Telling it about
        // the switch would link two of the user's accounts.
        await mutate((s) => {
          const exists = s.meta.wallets.find((w) => w.id === msg.walletId)?.accounts.some((a) => a.pubkey === msg.pubkey);
          if (!exists) throw new Error("Account not found");
          s.meta.active = { walletId: msg.walletId, pubkey: msg.pubkey };
        });
        return ok(await snapshot());

      case "setNetwork": {
        const network = msg.network as NetworkId;
        if (network !== "custom" && !Object.hasOwn(NETWORKS, network)) throw new Error("Unknown network");
        const patch: Partial<Preferences> = { network };
        if (network === "custom") {
          const url = parseRpcUrl(msg.customRpcUrl ?? "");
          if (!url) throw new Error("Enter an https:// address (http:// works only for localhost)");
          patch.customRpcUrl = url;
        }
        await exclusive(() => setPrefs(patch));
        return ok(await snapshot());
      }

      case "setAutoLock":
        if (!AUTO_LOCK_MINUTES.some((m) => m === msg.minutes)) throw new Error("Unknown auto-lock time");
        await exclusive(() => setPrefs({ autoLockMinutes: msg.minutes }));
        resetAutoLock(msg.minutes);
        return ok(await snapshot());

      case "setFiat":
        if (!FIAT_CURRENCIES.includes(msg.fiat)) throw new Error("Unknown currency");
        await exclusive(() => setPrefs({ fiat: msg.fiat }));
        return ok(await snapshot());

      case "changePassword":
        assertPasswordPolicy(msg.newPassword);
        return await exclusive(async () => {
          await verifyPassword(msg.oldPassword); // throws "Incorrect password"
          const epoch = lockEpoch;
          const { secrets } = await requireSession();
          // Re-encrypt the whole vault under a brand-new salt+key derived from the new password.
          const { vault: blob, key } = await createEncryptedVault(msg.newPassword, JSON.stringify(secrets));
          const keyB64 = await exportSessionKey(key);
          if (epoch !== lockEpoch) throw new Error("Wallet is locked");
          await localSet(STORAGE_KEYS.vault, blob);
          if (epoch === lockEpoch) await sessionSet(STORAGE_KEYS.session, { secrets, keyB64 } satisfies SessionData);
          return ok(await snapshot());
        });

      case "addAddress": {
        const address = parseAddress(msg.address)?.toBase58();
        if (!address) throw new Error("That's not a valid Solana address");
        const name = cleanLabel(msg.name) || truncateAddress(address);
        await mutate((s) => {
          s.addressBook ??= [];
          const existing = s.addressBook.find((e) => e.address === address);
          if (existing) existing.name = name;
          else if (s.addressBook.length >= 500) throw new Error("The address book is full");
          else s.addressBook.push({ address, name });
        });
        return ok(await snapshot());
      }

      case "removeAddress":
        await mutate((s) => {
          s.addressBook = (s.addressBook ?? []).filter((e) => e.address !== msg.address);
        });
        return ok(await snapshot());

      case "revealMnemonic": {
        await verifyPassword(msg.password);
        const w = (await requireSession()).secrets.wallets.find((w) => w.id === msg.walletId);
        if (!w?.mnemonic) throw new Error("No recovery phrase for this wallet");
        return ok({ mnemonic: w.mnemonic });
      }

      case "revealPrivateKey": {
        await verifyPassword(msg.password);
        return ok({ secretKey: secretKeyToBase58(keypairFor((await requireSession()).secrets, msg.pubkey)) });
      }

      case "signAndSend": {
        const { secrets } = await requireSession();
        if (!secrets.meta.active) throw new Error("No active account");
        const kp = keypairFor(secrets, secrets.meta.active.pubkey);
        const signed = signTxBytes(kp, bytesFromB64(msg.txB64));
        return ok({ signature: await broadcast(signed) });
      }

      case "revokeSite":
        await mutate((s) => {
          if (s.connectedSites) delete s.connectedSites[msg.origin];
        });
        await notifyPeers({ event: "disconnect" }, msg.origin);
        return ok(await snapshot());

      case "getApproval": {
        const { secrets } = await requireSession();
        const request = pendingApprovals.get(msg.id)?.request;
        if (!request) throw new Error("This request has expired or was already answered.");
        // A sign-in that arrived while locked gets its text now that the account is known.
        if (request.payload.kind === "signIn" && !request.payload.address) {
          request.payload = signInPayload(request.origin, request.payload.input, secrets);
        }
        return ok(request);
      }

      case "resolveApproval":
        return await resolveApproval(msg.id, msg.approved, msg.pubkey);

      case "resetWallet":
        lockEpoch++;
        for (const id of [...pendingApprovals.keys()]) finish(id, { ok: false, error: "User rejected the request" });
        await notifyPeers({ event: "disconnect" });
        await exclusive(clearAll);
        chrome.alarms?.clear("solwall-autolock");
        return ok(await snapshot());

      case "dapp": {
        // Origin comes ONLY from the verified sender, never from message content.
        if (!sender.origin || !isPageOrigin(sender.origin)) throw new Error("Invalid origin");
        return await handleDapp(sender.origin, msg.method, msg.params ?? {}, sender.peer);
      }

      case "heartbeat": {
        if (await getSession()) resetAutoLock((await getPrefs()).autoLockMinutes);
        return ok(await snapshot());
      }

      default:
        throw new Error(`Unknown message: ${(msg as { type?: string }).type}`);
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

function ok<T>(data: T): BgResponse<T> {
  return { ok: true, data };
}

async function verifyPassword(password: string): Promise<void> {
  const vault = await localGet<EncryptedVault>(STORAGE_KEYS.vault);
  if (!vault) throw new Error("No wallet found");
  try {
    await cryptoVerifyPassword(password, vault);
  } catch {
    throw new Error("Incorrect password");
  }
}

// ---- dApp requests ----

const MAX_TXS = 50;
const MAX_MESSAGE_BYTES = 16_384;

function readTransactions(raw: unknown, max: number): string[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new Error("Missing transaction");
  if (raw.length > max) throw new Error(max === 1 ? "Send one transaction at a time" : "Too many transactions in a single request");
  for (const b64 of raw) {
    if (typeof b64 !== "string" || b64.length > 1700) throw new Error("Invalid transaction");
    parseTransaction(bytesFromB64(b64));
  }
  return raw as string[];
}

/** SIWS: the WALLET builds the text from the verified origin, never the page. */
function signInPayload(origin: string, input: SolanaSignInInput, secrets: SessionData["secrets"]): Extract<ApprovalRequest["payload"], { kind: "signIn" }> {
  const host = new URL(origin).host;
  const owned = secrets.meta.wallets.flatMap((w) => w.accounts.map((a) => a.pubkey));
  const asked = input.address && owned.includes(input.address) ? input.address : undefined;
  const address = asked ?? secrets.connectedSites?.[origin]?.pubkey ?? secrets.meta.active?.pubkey;
  if (!address) throw new Error("No account available");
  return {
    kind: "signIn",
    message: buildSignInMessage(input, input.domain || host, address),
    address,
    input,
    checks: checkSignInInput(input, host, address, owned),
  };
}

async function handleDapp(
  origin: string,
  method: DappMethod,
  params: DappParams,
  peer?: { tabId: number; documentId: string },
): Promise<BgResponse> {
  const session = await getSession();
  const site = session?.secrets.connectedSites?.[origin];
  const connected = async (r: BgResponse) => {
    if (r.ok) await rememberPeer(origin, peer);
    return r;
  };

  switch (method) {
    case "connectIfTrusted":
      return site ? connected(ok({ publicKey: site.pubkey })) : { ok: false, error: "Not trusted" };

    case "connect":
      return connected(site ? ok({ publicKey: site.pubkey }) : await awaitApproval(origin, { kind: "connect" }));

    case "disconnect":
      if (site) {
        await mutate((s) => {
          if (s.connectedSites) delete s.connectedSites[origin];
        });
        // Tell the site's other tabs too.
        await notifyPeers({ event: "disconnect" }, origin);
      }
      return ok({});

    case "signIn": {
      const input = parseSignInInput(params.signInInput);
      const host = new URL(origin).host;
      if (input.domain && !domainAllowed(input.domain, host)) {
        throw new Error(`Refused: this page is ${host} but asked for a sign-in to another domain.`);
      }
      // Locked is not an error here: the window opens, the user unlocks, and the
      // text is built then (see getApproval).
      const payload = session
        ? signInPayload(origin, input, session.secrets)
        : ({ kind: "signIn", message: "", address: "", input, checks: checkSignInInput(input, host, "", []) } as const);
      return connected(await awaitApproval(origin, payload));
    }
  }

  if (!site) return { ok: false, error: "Not connected: call connect() first" };
  await rememberPeer(origin, peer); // locking forgets the documents, a request brings them back

  switch (method) {
    case "getNetwork":
      return ok({ network: (await getPrefs()).network });

    case "signMessage": {
      if (typeof params.messageB64 !== "string" || !params.messageB64) throw new Error("Missing message");
      if (params.messageB64.length > MAX_MESSAGE_BYTES * 1.4) throw new Error("Message is too long");
      assertSignableMessage(bytesFromB64(params.messageB64), origin);
      return awaitApproval(origin, { kind: "signMessage", messageB64: params.messageB64 });
    }

    case "signTransaction":
    case "signAllTransactions":
      return awaitApproval(origin, { kind: "signTransaction", txsB64: readTransactions(params.txsB64, MAX_TXS), send: false });

    case "signAndSendTransaction":
      return awaitApproval(origin, { kind: "signTransaction", txsB64: readTransactions(params.txsB64, 1), send: true });

    default:
      return { ok: false, error: "Unsupported method" };
  }
}

/**
 * We sign the raw bytes, because dApps verify against exactly what they handed
 * us. So these checks are all that stands between signMessage and
 * (a) a replayable transaction signature, (b) a login to somebody else's site.
 */
function assertSignableMessage(bytes: Uint8Array, origin: string): void {
  if (looksLikeTransactionPayload(bytes)) {
    throw new Error("Refused: this message is a Solana transaction. Use signTransaction; signing it as a message would produce a replayable transaction signature.");
  }
  const host = new URL(origin).host;
  const foreign = signInDomainsIn(new TextDecoder().decode(bytes)).find((d) => !domainAllowed(d, host));
  if (foreign) throw new Error(`Refused: ${host} asked you to sign a login for another site.`);
}

async function resolveApproval(id: string, approved: boolean, chosenPubkey?: string): Promise<BgResponse> {
  const pending = pendingApprovals.get(id);
  if (!pending) return { ok: false, error: "This request has expired or was already answered." };
  if (approved !== true) {
    finish(id, { ok: false, error: "User rejected the request" }, true);
    return ok({ done: true });
  }
  // Taken out before any await, so a double click cannot sign twice.
  const { origin, payload } = pending.request;
  pendingApprovals.delete(id);
  clearTimeout(pending.timer);
  refusals.delete(origin);

  try {
    const { secrets } = await requireSession();
    const connect = (pubkey: string) =>
      mutate((s) => {
        if (!hasAccount(s.meta, pubkey)) throw new Error("Account not found");
        (s.connectedSites ??= {})[origin] = { pubkey, connectedAt: Date.now() };
      });

    if (payload.kind === "connect") {
      const pubkey = chosenPubkey ?? secrets.meta.active?.pubkey;
      if (!pubkey) throw new Error("No account available");
      await connect(pubkey);
      pending.resolve(ok({ publicKey: pubkey }));
      return ok({ done: true });
    }

    if (payload.kind === "signIn") {
      // MUST be the address embedded in the message we built: signing with any
      // other key would produce a signature that contradicts the message text.
      if (!payload.address) throw new Error("No account available");
      const bytes = new TextEncoder().encode(payload.message);
      assertSignableMessage(bytes, origin);
      const sig = nacl.sign.detached(bytes, keypairFor(secrets, payload.address).secretKey);
      await connect(payload.address); // signIn replaces connect + signMessage
      pending.resolve(ok({ publicKey: payload.address, signedMessageB64: b64FromBytes(bytes), signatureB58: bs58.encode(sig) }));
      return ok({ done: true });
    }

    const site = secrets.connectedSites?.[origin];
    if (!site) throw new Error("Site is no longer connected");
    const kp = keypairFor(secrets, site.pubkey);

    if (payload.kind === "signMessage") {
      const bytes = bytesFromB64(payload.messageB64);
      assertSignableMessage(bytes, origin);
      const sig = nacl.sign.detached(bytes, kp.secretKey);
      pending.resolve(ok({ signatureB58: bs58.encode(sig), publicKey: site.pubkey }));
      return ok({ done: true });
    }

    const signed = payload.txsB64.map((b64) => signTxBytes(kp, bytesFromB64(b64)));
    if (payload.send) {
      let signature: string;
      try {
        signature = await broadcast(signed[0]);
      } catch (e) {
        // The raw RPC error can contain the user's private endpoint.
        throw new Error(friendlyTxError(e));
      }
      pending.resolve(ok({ signature, publicKey: site.pubkey }));
    } else {
      pending.resolve(ok({ signedTxsB64: signed.map(b64FromBytes), publicKey: site.pubkey }));
    }
    return ok({ done: true });
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    pending.resolve({ ok: false, error });
    return { ok: false, error };
  }
}
