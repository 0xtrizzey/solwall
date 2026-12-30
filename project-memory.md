# crypto-solwall-wallet — project memory

<!-- Maintained by Claude, reviewed by Tristan. Facts, decisions and state only — no code, no behavior rules
     (those belong in CLAUDE.md). Loaded automatically via @project-memory.md. Keep under ~200 lines. -->

## Overview
Non-custodial Solana wallet as a Chrome MV3 extension: esbuild → `dist/`, React popup,
Phantom-compatible `window.solana` provider, Argon2id vault.

## How to run
```
npm ci
npm run check    # types + tests, about 30 s
npm run build    # dist/
npm run dev      # http://127.0.0.1:8331/dev.html?demo (?demo=empty|limited|offline|slow, &locked, &ask=connect|siws|message|swap|drain|broken)
```

## Project rules
- GitHub repo `0xtrizzey/solwall` is intentionally PUBLIC (Tristan's decision, 2026-11-06): keep it public, never change its visibility. Because anyone can read it, check every commit for secrets twice.
- Secrets live only in background/session storage — never popup or inpage.
- Design: level of Phantom and Jupiter, own gold, never purple (brief: `docs/design/2026-12-30-wallet-brief.md`).
- Commits and PRs carry only the name 0xtrizzey: no co-author line, no tool mention (2026-12-30).
- `dist/` is generated — edit `src/`.

## Current state
- 2026-12-30: version 1.1.0 on branch `fix/security-hardening`, PR 10, reviewed (four findings fixed), not merged. Tristan approved merge and release. Findings in `SECURITY_AUDIT.md`.
- Until 1.1 is released, public 1.0 users have the old holes: merge and release close together.
- Start screen art: nine options in `docs/design/art-options.html`, Tristan picks; now in use: no. 1 (`src/popup/sunrise.tsx`).
- Next: wait for green CodeQL, squash-merge PR 10 (own subject and body, no trailers), tag v1.1.0, check the release; repeat the live swap simulation (rate-limited on the last run); then close PRs #5, #8, #9 if obsolete and pick the art.
<!-- one line, maintained by /handoff -->

## Ideas
<!-- Ideas that came up mid-task. Not built until Tristan picks one. - [YYYY-MM-DD] <idea> -->

## Lessons
- [2026-09-19] signMessage: hardening wrapped the payload in an envelope but dApps verified the RAW message → 100% of sign-ins broke with green build → RULE: verify any signing/encoding change against the consumer's verify() in the same session.
- [2026-09-19] Replay guard only tried Transaction.from(); a bare compiled message is replayable and doesn't parse as a Transaction → RULE: enumerate every serialization (tx + bare message, legacy + versioned) and test on real attack payloads + false-positive corpus.
- [2026-12-30] React effect: `useEffect(() => window.scrollTo(0, 0))` returned a non-function and blanked the screen right after sending → RULE: effects use braces, and an error boundary guards every screen.
- [2026-12-30] Default server PublicNode refuses getTokenAccountsByOwner, tokens looked empty → RULE: test against the default server, not only an own one.
- [2026-12-30] Transaction v1 went live in September 2026; one v1 entry blanked the history → RULE: read each history entry on its own and check new Solana formats before a release.
