# Design brief: SOLWALL popup, approval window, onboarding

Direction set by Tristan on 2026-12-30: the level of Phantom and Jupiter, with SOLWALL's own colour. This replaces the earlier gold field with a course of stones, which still looked generated.

- **Questions, most frequent first:** What do I have? Did it arrive? How do I send this safely? What is this site asking me to sign? What is my address? Who can access my wallet?
- **Objects and actions:** asset (balance, value, change; send, swap, copy mint), account (name, address; copy, rename, show key), wallet (add account, back up, remove), transfer (amount, counterparty, time; save contact, explorer), request (site, effect, dangers; approve, reject), connected site (disconnect)
- **Audience:** people who hold their own keys, on a desktop browser, between other tasks. Afraid of losing money by one wrong click.
- **Density:** medium. Compact lists; anything irreversible gets a full screen.
- **Feel:** calm, exact, warm
- **One idea:** sun above the wall, drawn in dots, on the two screens where nothing else competes (welcome and unlock). Inside the wallet only the gold and the small sunrise avatars recall it.
- **Taken from Phantom:** account with avatar on top, large balance, action tiles, one card per token, tabs at the bottom.
- **Taken from Jupiter:** dimmed cents, gain in 24 hours under the balance, price and change under the token name, neutral dark ground with one accent.
- **Different from both:** gold instead of purple or green, letters on brand colour where no licensed logo exists, warnings before the amounts, full address on review.
- **Library sources:** `lucide/icons` (ISC), `primer-react/packages/react/src/Dialog`, `aria-practices/content/patterns/dialog-modal`; token logos from `@web3icons/core` (MIT)
- **Type:** Inter with optical sizes, Latin files only. IBM Plex Mono for full addresses, phrases and messages.
- **Colour:** ground #121110, card #1c1b19, raised #2b2926, text #f7f5f1, muted #a5a199, faint #918c84, gold #ffb938, up #58cf8b, down #ff7b6b
- **Shape:** 10, 14 and 20 px. No shadows. One soft gold fade behind the balance.
- **Motion:** sheets 180 ms, colour feedback 120 ms. Nothing on load, except the sun rising once on the welcome screen.
- **Setup (2026-12-31):** the sun is the progress. It climbs with every step, every right word and a good password, and stands whole above the wall on the last screen. The padlock in the password field closes when the password is good enough. All drawn in code, no images. With reduced motion everything jumps to its end state.
- **Hidden:** five quick clicks on the sun bring an eclipse, typing "gm" on the welcome screen lifts the sun, stars come out from 21 to 5 o'clock.
- **Leaving out:** count-up balance, KPI tiles, charts, emoji, remote logos, uppercase labels
- **Constraints:** CSP `default-src 'none'`, 375x600 popup, no request that reveals holdings

## Critique from the screenshots

1. *What is it, for whom?* A Solana wallet for people who already know one.
2. *First click?* Receive when empty, otherwise the token or Send. Matches the brief.
3. *Looks generated or like a template?* The structure is the familiar one of wallet apps, on purpose. The first version of the picture ended in a hard rectangle in a wide window; it now fades out. Contact buttons in sheets were invisible while disabled; fixed.
4. *Missing?* A price chart and token search. Both left out for now: a chart would tell a server which token you look at.
5. *Specific to this product?* The dotted sun over the wall, the avatars, what a request changes shown before the button.
