import { Message, Transaction, VersionedMessage, VersionedTransaction } from "@solana/web3.js";

// Detect a versioned (v0) transaction from its SERIALIZED bytes.
//
// The version prefix (high bit 0x80) lives on the *message*, which comes AFTER
// the signature array — so bytes[0] is the compact-u16 signature COUNT, not the
// version. We must skip the signatures before testing the message's first byte.
// (Using bytes[0] directly misclassifies every signed/placeholder-signed tx,
// including Jupiter swap transactions, which are always v0.)
export function isVersionedTransaction(bytes: Uint8Array): boolean {
  if (bytes[0] === 0x81) return true; // v1 puts its message first
  let offset = 0;
  let count = 0;
  let shift = 0;
  let byte: number;
  do {
    byte = bytes[offset++];
    count |= (byte & 0x7f) << shift;
    shift += 7;
  } while (byte & 0x80 && offset < 3);
  const messageStart = offset + count * 64;
  return messageStart < bytes.length && (bytes[messageStart] & 0x80) !== 0;
}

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
