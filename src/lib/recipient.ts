// Recipient checks. A Solana transfer cannot be reversed, so everything that
// can be known about an address is checked before the review screen.

import { PublicKey, SystemProgram, type AccountInfo, type Connection } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "./spl";

export interface RecipientNote {
  /** block: cannot continue. danger: needs an explicit confirmation. info: shown only. */
  level: "block" | "danger" | "info";
  text: string;
}

/** Strict parse: canonical base58, 32 bytes. Returns null instead of throwing. */
export function parseAddress(input: string): PublicKey | null {
  const s = input.trim();
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)) return null;
  try {
    const pk = new PublicKey(s);
    return pk.toBase58() === s ? pk : null;
  } catch {
    return null;
  }
}

/**
 * Address poisoning: an attacker grinds an address that shares the visible ends
 * of one you know, sends dust, and waits for you to copy it from history.
 */
export function findLookalike(address: string, known: { address: string; name: string }[]): { address: string; name: string } | null {
  if (known.some((k) => k.address === address)) return null;
  const a = address.toLowerCase();
  return (
    known.find((k) => {
      const b = k.address.toLowerCase();
      const head = a.slice(0, 4) === b.slice(0, 4);
      const tail = a.slice(-4) === b.slice(-4);
      return (head && tail) || a.slice(0, 6) === b.slice(0, 6) || a.slice(-6) === b.slice(-6);
    }) ?? null
  );
}

export function classifyRecipient(pk: PublicKey, info: AccountInfo<Uint8Array> | null): RecipientNote[] {
  const address = pk.toBase58();
  if (pk.equals(SystemProgram.programId) || /^1nc1nerator/.test(address)) {
    return [{ level: "block", text: "This is a burn address. Anything sent there is destroyed." }];
  }
  if (!info) {
    return PublicKey.isOnCurve(pk.toBytes())
      ? [{ level: "info", text: "This address has never been used. Check it once more." }]
      : [{ level: "danger", text: "No one holds a private key for this address and nothing exists there yet. Funds may be lost for good." }];
  }
  if (info.executable) {
    return [{ level: "block", text: "This is a program, not a wallet. Funds sent to it would be lost." }];
  }
  if (info.owner.equals(TOKEN_PROGRAM_ID) || info.owner.equals(TOKEN_2022_PROGRAM_ID)) {
    const type = info.data.length === 82 || (info.data.length > 165 && info.data[165] === 1) ? "token's contract address" : "token account";
    return [{ level: "block", text: `This is a ${type}, not a wallet. Ask the recipient for their wallet address.` }];
  }
  if (!info.owner.equals(SystemProgram.programId)) {
    return [{ level: "danger", text: "This address is controlled by a program, not directly by a person. Continue only if you expected that." }];
  }
  return [];
}

export async function checkRecipient(
  conn: Connection,
  address: string,
  known: { address: string; name: string }[],
): Promise<RecipientNote[]> {
  const pk = parseAddress(address);
  if (!pk) return [{ level: "block", text: "That's not a valid Solana address." }];
  const notes: RecipientNote[] = [];
  const twin = findLookalike(address, known);
  if (twin) {
    notes.push({ level: "danger", text: `Looks like “${twin.name}” but is a different address. This is a common scam.` });
  }
  let info: AccountInfo<Uint8Array> | null;
  try {
    info = await conn.getAccountInfo(pk, "confirmed");
  } catch {
    notes.push({ level: "danger", text: "The network didn't answer, so this address couldn't be checked." });
    return notes;
  }
  return [...notes, ...classifyRecipient(pk, info)];
}
