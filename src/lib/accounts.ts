import type { AccountInfo, Connection, PublicKey } from "@solana/web3.js";

/** The default server refuses more accounts than this in one request (measured 2026-12-31). */
export const ACCOUNTS_PER_REQUEST = 10;

/** Read any number of accounts, in the order asked. All or nothing: one failed part fails the call. */
export async function readAccounts(conn: Connection, keys: PublicKey[]): Promise<(AccountInfo<Uint8Array> | null)[]> {
  const parts: PublicKey[][] = [];
  for (let i = 0; i < keys.length; i += ACCOUNTS_PER_REQUEST) parts.push(keys.slice(i, i + ACCOUNTS_PER_REQUEST));
  return (await Promise.all(parts.map((p) => conn.getMultipleAccountsInfo(p, "confirmed")))).flat();
}
