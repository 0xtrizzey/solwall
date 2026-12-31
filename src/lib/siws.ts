// Sign In With Solana (SIWS) — the `solana:signIn` Wallet Standard feature.
//
// The whole point of SIWS is that the WALLET builds the message, not the dApp:
// that is what lets us bind the message to the real origin and show the user a
// message we constructed rather than arbitrary text a site handed us. So this
// module lives in the background (trusted) and never trusts the page.
//
// Message format follows the SIWS spec (modelled on EIP-4361):
//   <domain> wants you to sign in with your Solana account:
//   <address>
//   [blank]
//   [statement]
//   [blank]
//   URI: ...            (advanced fields, each on its own line)
//   Resources:
//   - <uri>

import { breaksLine, hasUnsafeChars } from "./text";

export interface SolanaSignInInput {
  domain?: string;
  address?: string;
  statement?: string;
  uri?: string;
  version?: string;
  chainId?: string;
  nonce?: string;
  issuedAt?: string;
  expirationTime?: string;
  notBefore?: string;
  requestId?: string;
  resources?: string[];
}

export interface SignInChecks {
  /** input.domain disagrees with the origin actually making the request */
  domainMismatch: boolean;
  /** input.address is not an account this wallet controls */
  addressMismatch: boolean;
  expired: boolean;
  notYetValid: boolean;
  /** issuedAt is more than 10 minutes away from now (Phantom uses the same window) */
  staleIssuedAt: boolean;
  warnings: string[];
}

/** Longest value accepted per field. Every field occupies exactly one line. */
const FIELD_LIMITS = {
  domain: 255,
  address: 44,
  statement: 1000,
  uri: 2048,
  version: 16,
  chainId: 64,
  nonce: 256,
  issuedAt: 64,
  expirationTime: 64,
  notBefore: 64,
  requestId: 256,
} as const;
const MAX_RESOURCES = 20;

/**
 * Validate the page's input and return a clean copy with known fields only.
 *
 * The page controls types as well as values: `statement: ["x\nURI: evil"]` is not
 * a string, yet a template literal happily turns it into forged message lines.
 * Reject rather than sanitise, because a silently rewritten message is worse
 * than a refusal.
 */
export function parseSignInInput(raw: unknown): SolanaSignInInput {
  if (raw == null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) throw new Error("Refused: sign-in input must be an object.");
  const src = raw as Record<string, unknown>;
  const out: SolanaSignInInput = {};
  const line = (name: string, v: unknown, max: number): string => {
    if (typeof v !== "string") throw new Error(`Refused: sign-in field "${name}" must be text.`);
    if (v.length > max) throw new Error(`Refused: sign-in field "${name}" is too long.`);
    if (name === "statement" ? breaksLine(v) : hasUnsafeChars(v)) {
      throw new Error(`Refused: sign-in field "${name}" contains line breaks or hidden characters, which could forge message fields.`);
    }
    return v;
  };
  for (const [f, max] of Object.entries(FIELD_LIMITS) as [keyof typeof FIELD_LIMITS, number][]) {
    if (src[f] !== undefined && src[f] !== null) out[f] = line(f, src[f], max);
  }
  if (src.resources !== undefined && src.resources !== null) {
    if (!Array.isArray(src.resources) || src.resources.length > MAX_RESOURCES) {
      throw new Error("Refused: sign-in resources must be a short list.");
    }
    out.resources = Array.from(src.resources, (r) => line("resources", r, 2048));
  }
  return out;
}

/**
 * May a page on `originHost` ask for a sign-in to `claimed`?
 *
 * Exact host only. Accepting "any parent domain" would let evil.vercel.app sign
 * in as vercel.app, and even as "app". A leading www. is the one tolerated
 * difference, plus a missing port on localhost.
 */
export function domainAllowed(claimed: string, originHost: string): boolean {
  const strip = (h: string) => h.toLowerCase().replace(/^www\./, "");
  if (strip(claimed) === strip(originHost)) return true;
  return /^(localhost|127\.0\.0\.1):\d+$/.test(originHost) && claimed === originHost.split(":")[0];
}

/** Domains claimed by a sign-in text ("<domain> wants you to sign in with your … account"). */
export function signInDomainsIn(text: string): string[] {
  return Array.from(text.matchAll(/(\S+)\s+wants\s+you\s+to\s+sign\s+in\s+with\s+your\s/gi), (m) => m[1].replace(/^[a-z][a-z0-9+.-]*:\/\//i, ""));
}

/** Build the exact message the user signs. `domain`/`address` are the values the
 *  WALLET resolved (verified origin + a real account), not whatever the dApp asked for. */
export function buildSignInMessage(input: SolanaSignInInput, domain: string, address: string): string {
  const lines: string[] = [`${domain} wants you to sign in with your Solana account:`, address];

  if (input.statement) {
    lines.push("", input.statement);
  }

  const advanced: string[] = [];
  if (input.uri) advanced.push(`URI: ${input.uri}`);
  if (input.version) advanced.push(`Version: ${input.version}`);
  if (input.chainId) advanced.push(`Chain ID: ${input.chainId}`);
  if (input.nonce) advanced.push(`Nonce: ${input.nonce}`);
  if (input.issuedAt) advanced.push(`Issued At: ${input.issuedAt}`);
  if (input.expirationTime) advanced.push(`Expiration Time: ${input.expirationTime}`);
  if (input.notBefore) advanced.push(`Not Before: ${input.notBefore}`);
  if (input.requestId) advanced.push(`Request ID: ${input.requestId}`);
  if (input.resources?.length) {
    advanced.push("Resources:");
    for (const r of input.resources) advanced.push(`- ${r}`);
  }
  if (advanced.length) lines.push("", ...advanced);

  return lines.join("\n");
}

const TEN_MINUTES = 10 * 60 * 1000;

/** Domain binding + time-window validation. Returns findings for the approval
 *  UI; it never throws, so the user always gets to see what was requested. */
export function checkSignInInput(
  input: SolanaSignInInput,
  originHost: string,
  signingAddress: string,
  ownedAddresses: string[],
): SignInChecks {
  const warnings: string[] = [];
  const now = Date.now();

  const domainMismatch = !!input.domain && !domainAllowed(input.domain, originHost);
  if (domainMismatch) {
    warnings.push(`This site is ${originHost} but asked you to sign in to "${input.domain}".`);
  }

  const addressMismatch = !!input.address && !ownedAddresses.includes(input.address);
  if (addressMismatch) {
    warnings.push("The site requested an account this wallet does not control.");
  } else if (input.address && input.address !== signingAddress) {
    warnings.push("The site requested a different account than the one selected.");
  }

  const parse = (s?: string): number | null => {
    if (!s) return null;
    const t = Date.parse(s);
    return Number.isNaN(t) ? null : t;
  };

  const exp = parse(input.expirationTime);
  const nbf = parse(input.notBefore);
  const iat = parse(input.issuedAt);

  const expired = exp != null && exp < now;
  if (expired) warnings.push("This sign-in request has already expired.");

  const notYetValid = nbf != null && nbf > now;
  if (notYetValid) warnings.push("This sign-in request is not valid yet.");

  const staleIssuedAt = iat != null && Math.abs(now - iat) > TEN_MINUTES;
  if (staleIssuedAt) warnings.push("The request's issued-at time is far from now.");

  if (input.nonce && input.nonce.length < 8) {
    warnings.push("The request uses a weak nonce (under 8 characters).");
  }

  return { domainMismatch, addressMismatch, expired, notYetValid, staleIssuedAt, warnings };
}
