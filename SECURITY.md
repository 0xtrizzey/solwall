# Security

SOLWALL has not been audited by an outside firm. This page says what the wallet protects, against whom, and what it cannot protect. Every claim names the code or test behind it.

## Report a vulnerability

Use [private vulnerability reporting](https://github.com/0xtrizzey/solwall/security/advisories/new) on GitHub. Please don't open a public issue. Never send a recovery phrase or private key, not even for a test wallet that holds funds.

## What is protected

| Attacker | Protection | Where |
|---|---|---|
| Has a copy of your disk or browser profile | Keys, account names, addresses, contacts and connected sites are encrypted with AES-256-GCM. The key comes from your password through Argon2id (t=3, 64 MiB). | `src/lib/crypto.ts`, `tests/background.test.ts` |
| Website | Can reach one message type only. Its address is taken from the browser, never from the message. Embedded frames, other extensions and unencrypted sites are refused. | `src/background/router.ts` |
| Website that floods you with requests | One open request per site, five in total. After three refusals a site has to wait. | `src/background/handlers.ts` |
| Website that hides a transaction in a "message" | Anything that parses as a transaction or a bare transaction message is refused, in every version. | `src/lib/txbytes.ts`, `tests/signmessage.test.ts` |
| Website that imitates another one at sign-in | The sign-in domain must be the domain you are on. Line breaks and hidden characters are refused. | `src/lib/siws.ts`, `tests/siws.test.ts` |
| Drainer transaction | Simulated before you sign. The window shows what leaves and arrives, and warns about approvals, ownership changes, durable nonces and payments that empty the account. | `src/lib/txanalyze.ts`, `tests/preview.test.ts` |
| Compromised swap service | A swap is signed only if the simulation proves it takes no more than you entered and pays at least the minimum shown. If that can't be proven, it stops. | `assertSwapMatches` in `src/lib/txanalyze.ts` |
| Address poisoning | An address that resembles a contact at both ends, or differs only in upper and lower case, is flagged. The review screen shows the whole address. | `src/lib/recipient.ts`, `tests/input.test.ts` |
| Fake tokens | Tokens that call themselves USDC, SOL and so on without being the real one are labelled. | `src/lib/tokens.ts` |

## What is not protected

- **Malware on your computer.** It can read the unlocked wallet, record your password or change the extension's files.
- **A simulation is not a promise.** A program can behave differently when the transaction really runs. The preview lowers the risk and does not remove it.
- **A dishonest server.** The network server you choose supplies balances and simulation results, and could lie about both.
- **An unlocked wallet.** While it is unlocked, keys are in `chrome.storage.session`: memory only, out of reach of websites, cleared by locking and by closing the browser.
- **A weak password.** Common and very short passwords are refused, but a guessable one stays guessable.
- **The clipboard.** Other programs can read a phrase you copy. SOLWALL tries to clear it, and Chrome may close the popup before that happens.

## Privacy

There is no account, no analytics and no SOLWALL server. These services see your IP address when they are used:

| Service | When | What it learns |
|---|---|---|
| Network server (PublicNode, or your own) | wallet open | your addresses and transactions |
| Jupiter prices, CoinGecko as a fallback | wallet open | nothing about your holdings: the request always asks for the same full list |
| Exchange rates (open.er-api.com) | another currency than USD | nothing else |
| Jupiter swap | you type a swap amount | the pair and amount; your address once you confirm |
| The host of an NFT picture | you press "Load picture" | that somebody opened this picture |

Token logos and fonts are part of the extension. A connected site sees only the account you picked and is not told when you switch to another.

## Design decisions

- **Keys stay in session storage while unlocked.** Chrome stops the background worker after about 30 seconds. Keys held only in its memory would mean typing the password every half minute.
- **`connect-src` allows any https address,** because you can enter your own server. Scripts, frames and forms from outside are blocked.
- **Version 1 transactions can be read but not signed.** They keep fee settings outside the instructions the preview checks.
- **Going back to version 1.0 is not supported.** 1.1 encrypts more on first unlock, and 1.0 can't read the result. Your recovery phrase works in both.
- **Builds are repeatable** on the same Node version. Releases built by the workflow carry a GitHub attestation; the README shows how to check it.
