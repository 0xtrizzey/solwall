# SOLWALL

A Solana wallet for Chrome, Brave and Edge. Your keys are encrypted in your browser. There is no account and no SOLWALL server.

![Balance, swap, a warning about a scam transaction and the unlock screen](docs/design/screenshots/wallet.png)

> **Disclaimer:** This is a strictly experimental, non-commercial open-source project. The author assumes **no liability** for any loss of funds or damages. By using this software, you agree to the terms outlined in the [DISCLAIMER.md](./DISCLAIMER.md).

## Installation

SOLWALL is an extension for Chromium browsers (Manifest V3).

### Option 1: Easy Install (No coding required)
*This is the simplest method for everyday users on Windows and Mac.*

1. **Download the Wallet:** Go to the **Releases** section on the right side of this GitHub page and download the `solwall.zip` file from the latest release.
2. **Extract the Folder:** Once downloaded, extract (unzip) the file somewhere safe on your computer.
   - **Windows:** Right-click the `.zip` file and select "Extract All...".
   - **Mac:** Double-click the `.zip` file to extract it.
3. **Open Chrome Extensions:** Open Google Chrome (or Brave/Edge) and type `chrome://extensions` in the address bar, then press Enter.
4. **Enable Developer Mode:** Turn on the **"Developer mode"** switch in the top right corner of the Extensions page.
5. **Load the Wallet:** Click the **"Load unpacked"** button in the top left. Select the extracted folder.
6. **Pin it:** Click the puzzle piece icon in Chrome's top right menu and pin SOLWALL for quick access.

### Option 2: Build from Source (For developers)

If you prefer to compile the wallet yourself directly from the source code:

1. `npm ci`, then `npm run build` → produces the `dist/` folder.
2. Chrome → `chrome://extensions` → enable **Developer mode** → **Load unpacked** → select the `dist` folder

### Check a download

Releases from 1.1 on carry a GitHub attestation: proof that the file was built from this repository by its release workflow. With the [GitHub CLI](https://cli.github.com):

```
gh attestation verify solwall.zip --repo 0xtrizzey/solwall
```

You can also build the same tag yourself with Node 24 and compare the files in `dist/` with the unpacked zip.

### Updating

SOLWALL does not auto-update. You must manually check for updates on this GitHub repository.
- **Easy Install:** Download the new release, replace your old extracted folder with the new one, and click the **Reload** icon on the extension in `chrome://extensions`.
- **Build from Source:** Pull the latest changes, run `npm run build`, and click the **Reload** icon in Chrome.

*(Note: Your wallets and settings will remain intact as long as you do not click "Remove" in Chrome. Overwriting the files and reloading preserves your storage).*

## What it does

- **Wallets:** create one with 12 words or import a recovery phrase (12 or 24 words) or private key. Importing finds accounts made with Phantom, Solflare and Ledger paths. Several wallets and accounts side by side.
- **Balances:** SOL and tokens with price, 24-hour change and value in twelve currencies.
- **Send:** checks the recipient first, warns about look-alike addresses and token contracts, and shows the whole address before you confirm.
- **Receive:** QR code and address.
- **Swap:** through Jupiter, with 0.5% slippage. A swap is signed only if a simulation confirms the amounts you were shown.
- **Activity and collectibles:** history with names from your contacts. NFT pictures load when you ask for them.
- **Apps:** works with sites that support Wallet Standard or the Phantom interface. Before you sign, you see what leaves and what arrives.

## Security

Keys are encrypted with AES-256-GCM and Argon2id, and only the background worker ever uses them. [SECURITY.md](./SECURITY.md) lists what is protected, what isn't, and which services see what. [SECURITY_AUDIT.md](./SECURITY_AUDIT.md) has the results of the last review.

**No outside firm has audited SOLWALL. Don't keep more in it than you can afford to lose.**

## Development

```
npm ci
npm run check    # types and tests
npm run dev      # http://127.0.0.1:8331/dev.html
npm run build    # dist/
```

The preview runs the real screens and the real background code in one page. `dev.html?demo` fills it with invented data, `?demo=empty`, `offline`, `limited` and `slow` show other states, and `&ask=connect`, `siws`, `message`, `swap`, `drain` or `broken` opens a request from a site.

## Architecture

```
src/background/   router (who may ask for what), handlers (vault, signing, requests), index
src/content/      bridge and page provider
src/popup/        screens, components, styles
src/lib/          crypto, keys, transaction preview, recipient check, network, prices, swap
src/dev/          browser preview with demo data
tests/            attack cases and ordinary cases
```

## Network server

The default is PublicNode, which is free and needs no key. It doesn't list all tokens of an account, so SOLWALL asks for the well-known ones one by one. To see every token, collectibles and full history, enter your own server under Settings, Network. Helius, QuickNode and Alchemy have free plans.

## Limits

- No staking and no hardware wallets.
- Version 1 transactions show up in the history but can't be signed yet.
- Going back from 1.1 to 1.0 doesn't work with the same wallet data. Your recovery phrase works in both.

## Donations

If you find this project useful and want to support its development, you can send tips to the following addresses:

- **SOLANA:** `gAJ9YBNnNrevtKDi2aFw2WiPWR93KhftCvJWV2Q8qEQ`
- **MONERO:** `88YUhLmDGqgJbFBHVaSsywVZ6B5HBHUKuhx2tvx8iQWyLJ3EgtRXkxCjVV8M5t64akf6HAGUzhuCGBgtBqDjQwMjM4FFPon`
