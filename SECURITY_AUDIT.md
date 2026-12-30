# Security review, December 2026

Internal review of version 1.0. It is not an independent audit. It covers the source code, the dependencies, the reports GitHub had raised, and the built extension running in Brave. Dependency data was checked on 2026-12-30.

Descriptions are kept general because 1.0 is still installed in places. **If you use 1.0, update.**

## Findings, all fixed in 1.1

| Severity | Area | Problem | Fix | Proof |
|---|---|---|---|---|
| High | Transaction preview | Several ways to lose funds were not shown before signing | Preview rebuilt on balances and ownership before and after; everything unproven is marked as such | `tests/preview.test.ts` |
| High | Swap | The check of the swap service's transaction let some cases through when it could not decide | Stops unless the simulation proves the shown result | `tests/preview.test.ts` |
| High | Sending | A lost connection could make a sent transfer look like one that was not sent | The signature is looked up; only a clear refusal counts as not sent | `tests/background.test.ts` |
| High | Messages | Newer transaction formats could be passed off as text | The whole range of versioned formats is refused | `tests/signmessage.test.ts` |
| Medium | Locking | A write running at the moment of locking could restore the unlocked state | Each write checks that no lock came in between | `tests/background.test.ts` |
| Medium | Data on disk | Addresses, account names, contacts and connected sites were readable without the password | Encrypted, existing wallets are converted on unlock | `tests/background.test.ts` |
| Medium | Message routing | Privileged messages were refused by a list of names | A page can reach one message type; everything else is refused by default | `tests/background.test.ts` |
| Medium | Sign-in | Some forged sign-in texts looked like real ones | Strict domain, length and character checks | `tests/siws.test.ts` |
| Medium | Requests | Many sites, or one insistent site, could flood the user with windows | Limits per site and in total, pause after refusals | `tests/background.test.ts` |
| Medium | Privacy | Price and picture requests revealed what the wallet holds | Same request for everybody, local logos, pictures on demand | `tests/balances.test.ts` |
| Medium | Sending | Transfers to token contracts, programs or look-alike addresses were possible without a warning | Recipient check before the review screen | `tests/input.test.ts` |
| Low | History | One transaction in an unsupported version blanked the whole history | Each entry is read on its own | `tests/balances.test.ts` |
| Low | Release | The workflow had more rights than needed and unpinned actions | Minimal rights, actions pinned to commits, tests before release, build attestation | `.github/workflows/release.yml` |

## Reports on GitHub

| Report | State |
|---|---|
| Dependabot: `ws` (high), `stream-json`, `uuid` (medium) | Fixed versions enforced through `overrides`; `npm audit` reports 0 |
| CodeQL: missing workflow permissions | Fixed |

## How it was checked

- Eight test files with attack cases and ordinary cases side by side, so that a guard that blocks honest use also fails.
- The built extension in Brave: create a wallet, connect a page, sign a message and a sign-in, then attack it from the page (privileged messages, framing, reading extension files). Signatures were verified the way a website verifies them.
- Real swap transactions from Jupiter, simulated on mainnet with a public address and never signed. SOL to USDC was confirmed this way; USDC to SOL only in the tests.

## Open points

- No outside audit.
- Chrome itself was not tested, only Brave, which uses the same engine.
- The release workflow runs for the first time with the next version tag.
- No hardware wallet support, so keys are always in the browser while unlocked.
