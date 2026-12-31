// Untrusted text (token metadata, dApp input) must never be able to change how
// the rest of a line reads. Control characters, line/paragraph separators, bidi
// overrides and invisible characters are the tools for that.

const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u2028-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff0-\uffff]|\p{Cs}|[\u{e0000}-\u{e0fff}]/u;
const UNSAFE_ALL = new RegExp(UNSAFE.source, "gu");

/** True if `s` contains a character that can hide, reorder or break text. */
export function hasUnsafeChars(s: string): boolean {
  return UNSAFE.test(s);
}

/** Narrower test for prose: line breaks, controls and bidi overrides, but emoji joiners are fine. */
export function breaksLine(s: string): boolean {
  return /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]|\p{Cs}/u.test(s);
}

/** Single-line, bounded, visible-only version of an untrusted label. */
export function cleanLabel(s: unknown, max = 32): string {
  if (typeof s !== "string") return "";
  const visible = s.slice(0, 512).replace(UNSAFE_ALL, "").replace(/\s+/g, " ").trim();
  const chars = Array.from(visible);
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : visible;
}

// Cyrillic/Greek letters that render like Latin ones, enough to unmask "UЅDС".
const CONFUSABLE: Record<string, string> = {
  а: "a", в: "b", с: "c", ԁ: "d", е: "e", һ: "h", і: "i", ј: "j", к: "k", м: "m", н: "h", о: "o", р: "p",
  ѕ: "s", т: "t", у: "y", х: "x", ѵ: "v", ԝ: "w", α: "a", β: "b", ε: "e", η: "h", ι: "i", κ: "k", μ: "m",
  ν: "n", ο: "o", ρ: "p", τ: "t", υ: "y", χ: "x", ζ: "z", ᴜ: "u", ꜱ: "s", ᴅ: "d", ᴄ: "c",
};

/** Comparison key: two labels with the same skeleton look alike to a person. */
export function skeleton(s: string): string {
  return Array.from(s.normalize("NFKC").toLowerCase())
    .map((c) => CONFUSABLE[c] ?? c)
    .join("")
    .replace(/[^a-z0-9]/g, "")
    .replace(/0/g, "o")
    .replace(/[1l]/g, "i")
    .replace(/5/g, "s");
}
