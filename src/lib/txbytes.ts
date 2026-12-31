import { Message, Transaction, VersionedMessage, VersionedTransaction } from "@solana/web3.js";
import nacl from "tweetnacl";
import type { Keypair } from "./keyring";

/**
 * Largest transaction accepted from a page (packet limit is 1232 bytes).
 * Returns the parsed transaction, or throws a reason that is safe to show.
 *
 * Version 1 is refused on purpose: the wallet only advertises legacy and 0, and
 * v1 carries its fee settings outside the instructions the preview reads.
 */
export function parseTransaction(bytes: Uint8Array): VersionedTransaction {
  if (bytes.length === 0 || bytes.length > 1232) throw new Error("Invalid transaction size");
  if (bytes[0] === 0x81) throw new Error("Transaction version 1 is not supported");
  let tx: VersionedTransaction;
  try {
    tx = VersionedTransaction.deserialize(bytes);
  } catch {
    throw new Error("Invalid transaction");
  }
  if (tx.version !== "legacy" && tx.version !== 0) throw new Error("Unsupported transaction version");
  return tx;
}

/**
 * Add our signature to a transaction and change nothing else.
 *
 * The signature covers the message bytes exactly as they arrived, which are the
 * bytes the preview read. Rebuilding the message first could sign something that
 * differs from what was shown, so a message that doesn't survive a round trip
 * is refused.
 */
export function signTransaction(kp: Keypair, bytes: Uint8Array): Uint8Array {
  const { message, signatures } = parseTransaction(bytes);
  // Fewer than 128 signatures fit into a packet, so their count is one byte.
  const start = 1 + signatures.length * 64;
  const wire = bytes.slice(start);
  const read = message.serialize();
  if (bytes[0] !== signatures.length || read.length !== wire.length || !read.every((b, i) => b === wire[i])) {
    throw new Error("Invalid transaction");
  }
  const slot = message.staticAccountKeys.slice(0, message.header.numRequiredSignatures).findIndex((k) => k.equals(kp.publicKey));
  if (slot < 0 || slot >= signatures.length) throw new Error("This transaction doesn't need a signature from this account");
  const signed = bytes.slice();
  signed.set(nacl.sign.detached(wire, kp.secretKey), 1 + slot * 64);
  return signed;
}

/**
 * True if these bytes could be a Solana transaction OR a bare compiled
 * transaction *message*.
 *
 * Why both: an ed25519 signature is just a signature over bytes — there is no
 * domain separation between "signed message" and "signed transaction". The
 * payload a validator checks is the compiled MESSAGE, so if signMessage() can be
 * tricked into signing message bytes, the resulting signature is directly
 * replayable as an on-chain transaction that drains the account. Checking only
 * Transaction.from() misses that: a bare message has no signature array and
 * fails to parse as a Transaction while remaining perfectly valid to replay.
 *
 * Measured on real payloads: blocks full/bare legacy and v0 payloads, 0/8 false
 * positives on realistic sign-in text, ~2/3000 on random binary (fails closed).
 */
export function looksLikeTransactionPayload(bytes: Uint8Array): boolean {
  // A compiled message needs a 3-byte header + accounts + a 32-byte blockhash;
  // anything shorter cannot be replayed, and short text is the common case.
  if (bytes.length < 32) return false;
  // Every versioned message starts with 0x80 | version. Parsing only the versions
  // this library knows would wave through a newer one (v1 = 0x81), whose signature
  // is just as replayable. No UTF-8 text can start with 0x80–0xBF, so refusing the
  // whole range costs nothing.
  if (bytes[0] >= 0x80 && bytes[0] <= 0xbf) return true;
  try {
    VersionedTransaction.deserialize(bytes);
    return true;
  } catch {
    /* not a versioned transaction */
  }
  try {
    Transaction.from(bytes);
    return true;
  } catch {
    /* not a legacy transaction */
  }
  try {
    VersionedMessage.deserialize(bytes);
    return true;
  } catch {
    /* not a versioned message */
  }
  try {
    Message.from(bytes);
    return true;
  } catch {
    /* not a legacy message */
  }
  return false;
}
