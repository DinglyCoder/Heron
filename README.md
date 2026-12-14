# Heron

Heron is a Chrome extension and companion website that adds proof badges to matching X posts. An author approves the exact draft with a passkey. A Heron-signed receipt binds its text hash to the X post ID without adding a public marker. Readers can open the badge to inspect the receipt.

## From Hawkeye to Heron

Heron extends and rebuilds [Hawkeye](https://devfolio.co/projects/hawkeye-6756), a Texas Blockchain project built at ETHDenver to make human participation easier to recognize on X. Hawkeye used Humanity Protocol and Chainlink and published through a separate website. Heron keeps publishing in X and adds a Chrome extension for approving and checking posts. Live personhood verification uses World ID and a revocable attestation on Base Sepolia.

The goal is to help people find each other, choose where to join a conversation, and build communities around accountable participation. Public attestations let readers check credential status. Passkey approval puts the author in control of the text they certify, and the extension compares displayed text locally when readers check proofs.

## Install the Chrome extension

Use Node.js 22.13 or newer and Chrome 137 or newer. From the Heron repository root, run the following and leave the server running.

```sh
npm ci
npm run dev
```

1. Open `chrome://extensions` in Chrome and turn on **Developer mode**.
2. Click **Load unpacked** and select this repository's `extension/` folder. Reload Heron if it's already installed.
3. Open [local Heron](http://localhost:3211/) in Chrome. Use this exact origin for your passkey.

Once the server is running, the site has an [About page](http://localhost:3211/about) and an [Install & use guide](http://localhost:3211/install).
You can open the [sample proof](http://localhost:3211/sample-proof) before loading the extension or creating a passkey.

## Run the free local demo

1. On the Heron home page, click **Create passkey** or **Sign in**, then **Enable test credential** if prompted.
2. Write a question in **Post with Heron** and publish it. Approve the exact draft with your passkey; Heron adds no marker to the post.
3. Open the receipt from the **Heron verified** outcome.
4. With the published demo post visible, open Heron from the Chrome toolbar and choose **Check post proofs**. Click its **Heron demo proof** badge to inspect the receipt.
5. Open the badge placement demo, assign two tags to an account, then use **My tags** to rename, recolor, remove, or delete labels and see the badges update.

The local server listens on loopback and stores a SQLite database and a receipt key under `.heron-data/demo/`. A sample remains visible until its demo tab reloads or publishes another sample.

## Use Heron on X

The marker-free composer and X browser observer share the same publishing-adapter contract: approve the final plain-text draft, publish ordinary text, observe the resulting post ID and text, then confirm one receipt. The local composer is the working hackathon demo; the X adapter is isolated behind that contract for browser integration. Legacy marked receipts remain readable and can still be certified from **Certify legacy marked post**.
Select **Copy proof link** on the receipt to share it with any reader who can reach your Heron server. Readers can open the link in a browser without the extension. Local demo links point to your own machine.

To find proof badges while reading, open Heron on the X tab you want to check and click **Check post proofs**. Local test credentials produce demo badges on X as well. For live personhood verification, use the configuration below.

Badge checks batch visible X post IDs, hash rendered text locally, and compare it with signed receipts. X OAuth, API credits, and an X API key are unnecessary. X restricts scraping. Review its terms before distributing the overlay. [X Terms of Service](https://x.com/en/tos)

## Connect World ID and Base Sepolia

The real configuration uses the same flow with a World ID Proof of Human enrollment and a revocable Ethereum Attestation Service credential on Base Sepolia. Heron checks the declared issuer, schema, commitment, expiration, and revocation when serving a live receipt. The receipt signature is issued by Heron after passkey approval. The proof page shows the attestation link separately.

Configure a World ID app and action with v4 Proof of Human. Register a revocable EAS schema on Base Sepolia with `bytes32 credentialCommitment`, using the [EAS schema registry](https://base-sepolia.easscan.org/schemas). Fund the issuer wallet with Base Sepolia test ETH. [World ID integration](https://docs.world.org/world-id/idkit/integrate) · [EAS deployments](https://github.com/ethereum-attestation-service/eas-contracts)

Set these environment variables in a SOPS-encrypted dotenv file under `secrets/`:

| Variable                                                        | Value                                              |
| --------------------------------------------------------------- | -------------------------------------------------- |
| `HERON_ORIGIN`                                                  | Public HTTPS origin of the Heron companion service |
| `HERON_WORLD_APP_ID`, `HERON_WORLD_RP_ID`, `HERON_WORLD_ACTION` | World Developer Portal configuration               |
| `HERON_WORLD_SIGNING_KEY`                                       | World ID relying-party signing key                 |
| `HERON_BASE_RPC_URL`, `HERON_EAS_SCHEMA`                        | Base Sepolia RPC URL and the schema UID            |
| `HERON_EAS_SIGNER`                                              | Base Sepolia issuer wallet private key             |
| `HERON_RECEIPT_SIGNING_KEY`                                     | Ed25519 private key as base64 PKCS#8 DER           |

Set `heronOrigin` in `extension/config.js` and the matching host permission in `extension/manifest.json` to that HTTPS origin before building the extension. Route the public HTTPS origin to `127.0.0.1:3211`, preserving the host header. Run a single Heron process for this pilot.

```sh
npm run build
with-secrets secrets/heron.sops.env -- npm start
```

Real accounts and receipts use `.heron-data/real/`. Keep the issuer key and database backed up together. Demo enrollment is available only under `npm run dev`. The initial format covers visible plain-text bodies. The extension checks up to 25 visible posts per click. Recheck to refresh credential status.

## Tests

```sh
npm test
```

The optional legacy X OAuth diagnostic runs separately on port 3210 via `npm run x:diagnostic`. Run it only if you want to test X account lookup and post versions through the official API. It uses `X_CLIENT_ID` and, for confidential apps, `X_CLIENT_SECRET`. Register `http://127.0.0.1:3210/oauth/callback` for that diagnostic. It is independent of the badge workflow.
