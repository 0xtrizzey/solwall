export const LAMPORTS = 1_000_000_000;

export function truncateAddress(addr: string, chars = 4): string {
  if (addr.length <= chars * 2 + 3) return addr;
  return `${addr.slice(0, chars)}…${addr.slice(-chars)}`;
}

export function formatSol(lamports: number, maxDecimals = 4): string {
  const sol = lamports / LAMPORTS;
  return formatAmount(sol, maxDecimals);
}

export function formatAmount(n: number, maxDecimals = 4): string {
  if (!isFinite(n)) return "—";
  if (n !== 0 && Math.abs(n) < 1 / 10 ** maxDecimals) return `<${(1 / 10 ** maxDecimals).toFixed(maxDecimals)}`;
  return n.toLocaleString("en-US", { maximumFractionDigits: maxDecimals });
}

/**
 * Strict amount parser: exact integer units, or null if the text is not one
 * unambiguous number. It never guesses: "1,000" could mean 1 or 1000, and
 * dropping the comma from "1,5" would send ten times too much.
 */
export function parseAmount(text: string, decimals: number): bigint | null {
  const m = /^(\d*)(?:([.,])(\d*))?$/.exec(text.trim());
  if (!m || (!m[1] && !m[3]) || m[1].length > 20) return null;
  const [, int, sep, frac = ""] = m;
  if (sep === "," && /^[1-9]\d{0,2}$/.test(int) && frac.length === 3) return null;
  const digits = frac.replace(/0+$/, "");
  if (digits.length > decimals) return null;
  return BigInt((int || "0") + digits.padEnd(decimals, "0"));
}

/** Exact decimal text for raw units. No floats, no exponents, no grouping. */
export function rawToText(raw: bigint, decimals: number): string {
  const neg = raw < 0n;
  const s = (neg ? -raw : raw).toString().padStart(decimals + 1, "0");
  const int = s.slice(0, s.length - decimals);
  const frac = decimals > 0 ? s.slice(-decimals).replace(/0+$/, "") : "";
  return `${neg ? "-" : ""}${int}${frac ? `.${frac}` : ""}`;
}

/** Exact amount with thousands separators, for review and approval screens. */
export function formatRaw(raw: bigint, decimals: number): string {
  const [int, frac] = rawToText(raw, decimals).split(".");
  return int.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (frac ? `.${frac}` : "");
}

export function formatUsd(n: number | null | undefined): string {
  return formatFiat(n, "USD");
}

export function formatFiat(n: number | null | undefined, currency = "USD"): string {
  if (n == null || !isFinite(n)) return "—";
  try {
    if (n !== 0 && Math.abs(n) < 0.01) {
      const symbol = (0).toLocaleString("en-US", { style: "currency", currency }).replace(/[\d.,\s]/g, "");
      return `<${symbol}0.01`;
    }
    return n.toLocaleString("en-US", { style: "currency", currency });
  } catch {
    return `${n.toFixed(2)} ${currency}`;
  }
}

/** Price of one token. Small prices keep three digits that mean something. */
export function formatPrice(n: number, currency = "USD"): string {
  if (n >= 1 || n <= 0) return formatFiat(n, currency);
  try {
    return n.toLocaleString("en-US", { style: "currency", currency, maximumSignificantDigits: 3 });
  } catch {
    return `${n.toPrecision(3)} ${currency}`;
  }
}

export function formatChange(percent: number): string {
  const p = Math.abs(percent) < 0.005 ? 0 : percent;
  return `${p > 0 ? "+" : p < 0 ? "\u2212" : ""}${Math.abs(p).toFixed(2)}%`;
}

export function formatTime(unixSeconds: number | null | undefined): string {
  if (!unixSeconds) return "";
  const d = new Date(unixSeconds * 1000);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function dayLabel(unixSeconds: number | null | undefined): string {
  if (!unixSeconds) return "Pending";
  const d = new Date(unixSeconds * 1000);
  const now = new Date();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === now.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: d.getFullYear() !== now.getFullYear() ? "numeric" : undefined });
}

export function uid(): string {
  return crypto.randomUUID();
}

export function b64FromBytes(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

export function bytesFromB64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
