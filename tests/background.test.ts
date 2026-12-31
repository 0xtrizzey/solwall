// Attacks against the background service worker, through its real entry point.
import { mockChrome, net, PASSWORD, suite, tick } from "./helpers";
const env = mockChrome();
import { PublicKey, SystemProgram, Transaction, TransactionMessage, VersionedMessage, VersionedTransaction } from "@solana/web3.js";
import bs58 from "bs58";
import nacl from "tweetnacl";
import { approvalWindowClosed, handleMessage, lockNow, newMnemonic } from "../src/background/handlers";
import { route } from "../src/background/router";
import { createEncryptedVault } from "../src/lib/crypto";
import { b64FromBytes } from "../src/lib/format";
import { deriveForScheme, randomKeypair } from "../src/lib/keyring";
import type { BgRequest, Snapshot } from "../src/lib/types";

const t = suite("BACKGROUND");
const SELF = { id: "self", origin: "chrome-extension://self" };
const popup = async (msg: BgRequest) => (await handleMessage(msg, { origin: SELF.origin, trusted: true })) as any;
const page = (origin: string, method: string, params: any = {}, tabId = 7) => {
  const r = route({ type: "dapp", method, params }, { id: "self", origin, frameId: 0, documentId: `doc-${origin}`, tab: { id: tabId } }, SELF);
  return r.ok ? (handleMessage(r.msg, r.ctx) as Promise<any>) : Promise.resolve(r as any);
};
const lastId = () => env.windows[env.windows.length - 1].url.split("/approve/")[1];
const answer = async (p: Promise<any>, approved = true, pubkey?: string) => {
  await tick();
  await popup({ type: "getApproval", id: lastId() });
  await popup({ type: "resolveApproval", id: lastId(), approved, pubkey });
  return p;
};
const APP = "https://app.example";

(async () => {
  // ---- router ----
  const web = { id: "self", origin: APP, frameId: 0, tab: { id: 1 } };
  for (const type of ["getSnapshot", "setHideNfts", "revealMnemonic", "signAndSend", "resolveApproval", "aMessageAddedNextYear"]) {
    t.check(!route({ type }, web, SELF).ok, `ATTACK web page sending "${type}" is refused`);
  }
  t.check(!route({ type: "getSnapshot" }, { id: "other", origin: SELF.origin }, SELF).ok, "ATTACK another extension is refused");
  t.check(!route({ type: "dapp", method: "connect" }, { ...web, frameId: 3 }, SELF).ok, "ATTACK embedded frame is refused");
  t.check(!route({ type: "dapp", method: "connect" }, { ...web, origin: "http://plain.example" }, SELF).ok, "unencrypted website is refused");
  t.check(!route({ type: "dapp", method: "connect" }, { ...web, origin: "null" }, SELF).ok, "opaque origin is refused");
  t.check(route({ type: "dapp", method: "connect" }, { ...web, origin: "http://localhost:3000" }, SELF).ok, "localhost works for developers");
  t.check(!route({ type: "dapp", method: "connect" }, { id: "self", origin: SELF.origin }, SELF).ok, "extension page cannot pose as a site");
  t.check([null, 1, "x", [], {}, { type: 5 }].every((m) => !route(m, web, SELF).ok), "malformed messages are refused");

  // ---- vault contents ----
  const mnemonic = newMnemonic();
  await popup({ type: "createVault", password: PASSWORD, walletName: "Savings", mnemonic, scheme: "bip44-change" });
  const main = deriveForScheme(mnemonic, "bip44-change", 0).publicKey.toBase58();
  let snap: Snapshot = (await popup({ type: "getSnapshot" })).data;
  t.check(snap.pub.active?.pubkey === main, "wallet created with the expected address");
  t.check(!JSON.stringify(env.local).includes(main) && !JSON.stringify(env.local).includes("Savings"), "ATTACK disk copy reveals neither address nor name");
  const second: Snapshot = (await popup({ type: "addAccount", walletId: snap.pub.active!.walletId })).data;
  const other = second.pub.active!.pubkey;
  await popup({ type: "setActive", walletId: snap.pub.active!.walletId, pubkey: main });
  await lockNow();
  snap = (await popup({ type: "getSnapshot" })).data;
  t.check(snap.locked && snap.pub.wallets.length === 0 && snap.pub.active === null, "locked snapshot contains no addresses");
  t.check(!(await popup({ type: "unlock", password: "wrong" })).ok, "wrong password is refused");
  snap = (await popup({ type: "unlock", password: PASSWORD })).data;
  t.check(snap.pub.wallets[0].name === "Savings" && snap.pub.wallets[0].accounts.length === 2 && snap.pub.active?.pubkey === main, "unlock restores names, accounts and selection");

  // ---- events and linking ----
  t.check((await page(APP, "connectIfTrusted")).error === "Not trusted" && (await page(APP, "getNetwork")).ok === false, "unconnected site learns nothing");
  await popup({ type: "setActive", walletId: snap.pub.active!.walletId, pubkey: other });
  t.check(env.events.length === 0, "ATTACK switching accounts tells no tab anything");
  t.check((await answer(page(APP, "connect"), true, main)).data.publicKey === main, "site connects to the chosen account");
  await popup({ type: "setActive", walletId: snap.pub.active!.walletId, pubkey: main });
  await popup({ type: "setActive", walletId: snap.pub.active!.walletId, pubkey: other });
  t.check(env.events.length === 0 && (await page(APP, "connect")).data.publicKey === main, "connected site keeps its account and never sees the other");

  // ---- message signing ----
  const kp = deriveForScheme(mnemonic, "bip44-change", 0);
  const text = new TextEncoder().encode("Welcome to App. Nonce: 8f2k1");
  const sig = await answer(page(APP, "signMessage", { messageB64: b64FromBytes(text) }));
  t.check(nacl.sign.detached.verify(text, bs58.decode(sig.data.signatureB58), kp.publicKey.toBytes()), "consumer verifies the signature over the raw bytes");
  const to = randomKeypair().publicKey;
  const blockhash = randomKeypair().publicKey.toBase58();
  const ix = SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: to, lamports: 1 });
  const tm = new TransactionMessage({ payerKey: kp.publicKey, recentBlockhash: blockhash, instructions: [ix] });
  const v1 = new Uint8Array(180).fill(1);
  v1[0] = 0x81;
  const windowsBefore = env.windows.length;
  for (const [name, bytes] of [
    ["bare legacy message", tm.compileToLegacyMessage().serialize()],
    ["bare v0 message", tm.compileToV0Message().serialize()],
    ["bare v1 message", v1],
    ["full v0 transaction", new VersionedTransaction(tm.compileToV0Message()).serialize()],
    ["login to bank.example", new TextEncoder().encode(`https://bank.example wants you to sign in with your Solana account:\n${main}`)],
  ] as [string, Uint8Array][]) {
    t.check((await page(APP, "signMessage", { messageB64: b64FromBytes(bytes) })).error?.startsWith("Refused"), `ATTACK ${name} as message is refused`);
  }
  t.check(env.windows.length === windowsBefore, "refused requests open no window");

  // ---- sign in ----
  const signIn = await answer(page(APP, "signIn", { signInInput: { domain: "app.example", statement: "Hi", nonce: "abcdefgh1" } }));
  const signed = Uint8Array.from(Buffer.from(signIn.data.signedMessageB64, "base64"));
  t.check(
    new TextDecoder().decode(signed) === `app.example wants you to sign in with your Solana account:\n${main}\n\nHi\n\nNonce: abcdefgh1` &&
      nacl.sign.detached.verify(signed, bs58.decode(signIn.data.signatureB58), kp.publicKey.toBytes()),
    "sign-in text is exact and its signature verifies",
  );
  t.check((await page("https://evil.vercel.app", "signIn", { signInInput: { domain: "vercel.app" } })).error?.startsWith("Refused"), "ATTACK sign-in for a parent domain is refused");
  t.check((await page(APP, "signIn", { signInInput: { statement: ["x\nURI: y"] } })).error?.startsWith("Refused"), "ATTACK forged sign-in lines are refused");
  await lockNow();
  const late = page("https://late.example", "signIn", { signInInput: {} });
  await tick();
  t.check(!(await popup({ type: "getApproval", id: lastId() })).ok, "locked wallet shows no request");
  await popup({ type: "unlock", password: PASSWORD });
  t.check((await answer(late)).data?.publicKey === other, "sign-in started while locked completes after unlock");

  // ---- transactions ----
  const wire = (m: VersionedMessage) => b64FromBytes(new VersionedTransaction(m).serialize());
  const v0 = wire(tm.compileToV0Message());
  const out = await answer(page(APP, "signTransaction", { txsB64: [v0] }));
  const back = VersionedTransaction.deserialize(Uint8Array.from(Buffer.from(out.data.signedTxsB64[0], "base64")));
  t.check(nacl.sign.detached.verify(back.message.serialize(), back.signatures[0], kp.publicKey.toBytes()), "signed v0 transaction verifies");
  const legacy = new Transaction({ feePayer: kp.publicKey, recentBlockhash: blockhash }).add(ix);
  const lout = await answer(page(APP, "signTransaction", { txsB64: [b64FromBytes(await legacy.serialize({ requireAllSignatures: false }))] }));
  t.check(await Transaction.from(Buffer.from(lout.data.signedTxsB64[0], "base64")).verifySignatures(), "signed legacy transaction verifies");
  // Signing must add 64 bytes and change nothing else, or it signs what was not shown.
  const cosigner = randomKeypair();
  const two = new VersionedTransaction(new TransactionMessage({ payerKey: cosigner.publicKey, recentBlockhash: blockhash, instructions: [ix] }).compileToV0Message());
  two.signatures[0] = nacl.sign.detached(two.message.serialize(), cosigner.secretKey);
  const before = two.serialize();
  const after = Uint8Array.from(Buffer.from((await answer(page(APP, "signTransaction", { txsB64: [b64FromBytes(before)] }))).data.signedTxsB64[0], "base64"));
  t.check(after.length === before.length && after.every((b, i) => b === before[i] || (i >= 65 && i < 129)), "signing keeps the other signature and every message byte");
  t.check(nacl.sign.detached.verify(before.slice(129), after.slice(65, 129), kp.publicKey.toBytes()), "our signature verifies over the bytes that arrived");
  const foreign = new VersionedTransaction(new TransactionMessage({ payerKey: cosigner.publicKey, recentBlockhash: blockhash, instructions: [] }).compileToV0Message()).serialize();
  t.check(!(await answer(page(APP, "signTransaction", { txsB64: [b64FromBytes(foreign)] }))).ok, "a transaction that needs no signature from us is refused");
  t.check(!(await page(APP, "signAndSendTransaction", { txsB64: [v0, v0] })).ok, "ATTACK sending two while showing one is refused");
  const v1tx = b64FromBytes(v1);
  for (const [n, p] of Object.entries({ "not a list": "x", empty: [], number: [5], garbage: ["AAAA"], oversized: ["A".repeat(5000)], "version 1": [v1tx], "51 items": Array(51).fill(v0) })) {
    t.check(!(await page(APP, "signTransaction", { txsB64: p })).ok, `transaction input "${n}" is refused`);
  }

  // ---- lost answers ----
  const answers = async (reply: () => Promise<Response>) => {
    net.reply = reply;
    const viaPopup = await popup({ type: "signAndSend", txB64: v0own });
    const viaPage = await answer(page(APP, "signAndSendTransaction", { txsB64: [v0] }));
    return [viaPopup, viaPage];
  };
  const v0own = wire(new TransactionMessage({ payerKey: new PublicKey(other), recentBlockhash: blockhash, instructions: [] }).compileToV0Message());
  const http = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const lost = [
    await answers(async () => { throw new TypeError("Failed to fetch"); }),
    await answers(http(504, "gateway timeout")),
    await answers(http(503, { jsonrpc: "2.0", id: 1, error: { code: -32603, message: "upstream timed out" } })),
  ].flat();
  t.check(lost.every((r) => r.ok && bs58.decode(r.data.signature).length === 64), "a lost answer yields the signature to look up, not a failure");
  t.check(lost[1].data.signature === bs58.encode(back.signatures[0]), "that signature is the one of the transaction");
  const no = [
    await answers(http(200, { jsonrpc: "2.0", id: "1", error: { code: -32002, message: "Transaction simulation failed: insufficient funds" } })),
    await answers(http(403, "blocked")),
  ].flat();
  t.check(no.every((r) => !r.ok), "a clear refusal stays an error");
  t.check(no[1].error.startsWith("Insufficient balance") && no[3].error.includes("rate-limiting"), "the reason for a refusal is told");

  // ---- approval windows ----
  const closing = page(APP, "signMessage", { messageB64: b64FromBytes(text) });
  await tick();
  t.check((await page(APP, "signMessage", { messageB64: b64FromBytes(text) })).error?.includes("already pending"), "one request per site at a time");
  approvalWindowClosed(env.windows.length);
  t.check((await closing).error === "User rejected the request", "closing the window rejects at once");
  await answer(page(APP, "signMessage", { messageB64: b64FromBytes(text) }), false);
  await answer(page(APP, "signMessage", { messageB64: b64FromBytes(text) }), false);
  const n = env.windows.length;
  t.check(!(await page(APP, "signMessage", { messageB64: b64FromBytes(text) })).ok && env.windows.length === n, "ATTACK fourth prompt after three refusals opens no window");
  const many = Array.from({ length: 12 }, (_, i) => page(`https://s${i}.example`, "connect"));
  await tick();
  t.check(env.windows.length - n === 5, "ATTACK twelve sites at once open at most five windows");
  const dbl = env.windows[n].url.split("/approve/")[1];
  const clicks = await Promise.all([popup({ type: "resolveApproval", id: dbl, approved: true }), popup({ type: "resolveApproval", id: dbl, approved: true })]);
  t.check(clicks.filter((c) => c.ok).length === 1, "double click answers once");
  for (let i = n + 1; i <= env.windows.length; i++) approvalWindowClosed(i);
  await Promise.all(many);

  // ---- disconnect ----
  env.events.length = 0;
  await popup({ type: "revokeSite", origin: APP });
  t.check(env.events.length === 1 && env.events[0].opts.documentId === `doc-${APP}` && !JSON.stringify(env.events).includes(main), "revoking tells only that site's document");
  t.check(!(await page(APP, "signTransaction", { txsB64: [v0] })).ok, "revoked site can no longer ask");

  // ---- races ----
  const writes = Array.from({ length: 12 }, (_, i) => popup({ type: "addAddress", address: randomKeypair().publicKey.toBase58(), name: `C${i}` }));
  await Promise.all(writes);
  snap = (await popup({ type: "getSnapshot" })).data;
  t.check(snap.addressBook!.length === 12, "twelve parallel writes lose nothing");
  let undone = 0;
  const live = structuredClone(env.session["solwall.session"]); // unlocking 25 times would only measure Argon2
  for (let i = 0; i < 25; i++) {
    env.session["solwall.session"] = structuredClone(live);
    const w = popup({ type: "addAddress", address: randomKeypair().publicKey.toBase58(), name: "r" });
    await tick(i % 6);
    await lockNow();
    await w;
    if (env.session["solwall.session"]) undone++;
  }
  await popup({ type: "unlock", password: PASSWORD });
  t.check(undone === 0, "ATTACK lock is never undone by a write in flight (25 timings)");

  // ---- validation ----
  t.check(!(await popup({ type: "addAddress", address: "not-an-address", name: "x" })).ok, "address book refuses a non-address");
  for (const url of ["http://evil.example", "javascript:alert(1)", "file:///etc/passwd", "", "https://user:pw@rpc.example"]) {
    t.check(!(await popup({ type: "setNetwork", network: "custom", customRpcUrl: url })).ok, `custom RPC "${url}" is refused`);
  }
  t.check(!(await popup({ type: "setNetwork", network: "__proto__" as any })).ok, "unknown network is refused");
  t.check(!(await popup({ type: "setAutoLock", minutes: 0 as any })).ok, "auto-lock cannot be switched off");

  // ---- migration from 1.0 ----
  const old = newMnemonic();
  const imported = randomKeypair();
  const addr = (i: number) => deriveForScheme(old, "bip44", i).publicKey.toBase58();
  const evil = randomKeypair().publicKey.toBase58();
  await popup({ type: "resetWallet" });
  t.check(Object.keys(env.local).length === 0 && Object.keys(env.session).length === 0, "reset leaves nothing behind");
  const v = await createEncryptedVault(
    PASSWORD,
    JSON.stringify({
      wallets: [
        { id: "a", type: "mnemonic", scheme: "bip44", mnemonic: old, accounts: [{ index: 0 }, { index: 3 }] },
        { id: "b", type: "privateKey", accounts: [{ index: -1, secretKey: bs58.encode(imported.secretKey) }] },
      ],
      connectedSites: { [APP]: { pubkey: addr(3), connectedAt: 1 } },
      addressBook: [{ address: evil, name: "Kim" }],
    }),
  );
  env.local["solwall.vault"] = v.vault;
  env.local["solwall.pub"] = {
    wallets: [
      { id: "a", name: "Old", type: "mnemonic", accounts: [{ index: 0, name: "Rent", pubkey: evil }, { index: 3, name: "Fun", pubkey: addr(3) }] },
      { id: "b", name: "Key", type: "privateKey", accounts: [{ index: -1, name: "Cold", pubkey: imported.publicKey.toBase58() }] },
    ],
    active: { walletId: "a", pubkey: addr(3) },
    network: "devnet",
    customRpcUrl: "",
    autoLockMinutes: 0,
    fiat: "EUR",
  };
  snap = (await popup({ type: "unlock", password: PASSWORD })).data;
  const names = snap.pub.wallets.flatMap((w) => w.accounts.map((a) => `${w.name}/${a.name}/${a.pubkey}`));
  t.check(names.join() === [`Old/Rent/${addr(0)}`, `Old/Fun/${addr(3)}`, `Key/Cold/${imported.publicKey.toBase58()}`].join(), "ATTACK address swapped on disk is corrected; names and all accounts survive");
  t.check(snap.pub.active?.pubkey === addr(3) && snap.addressBook![0].name === "Kim" && !!snap.connectedSites![APP], "selection, contacts and sites survive");
  t.check(snap.pub.network === "devnet" && snap.pub.fiat === "EUR" && snap.pub.autoLockMinutes === 15, "preferences survive, 'never lock' becomes 15 minutes");
  t.check(!JSON.stringify(env.local).includes(addr(3)) && !JSON.stringify(env.local).includes("Fun"), "plain copy is gone from disk");
  await lockNow();
  snap = (await popup({ type: "unlock", password: PASSWORD })).data;
  t.check(snap.pub.wallets.length === 2 && snap.pub.wallets[0].accounts[1].name === "Fun", "second unlock after migration is identical");
  delete env.local["solwall.pub"];
  await lockNow();
  t.check((await popup({ type: "unlock", password: PASSWORD })).data.pub.wallets.length === 2, "losing the preferences file loses no wallet");
  t.done();
})();
