# Heron

Heron adds proof badges to matching X posts in Chrome. An author approves the exact published text with a passkey. A Heron-signed receipt binds the text hash, the X post ID, and a proof reference included in the post. The badge means a verified human approved the text. X remains the composer and feed.

## Run the free local demo

Use Node.js 22.13 or newer and Chrome 137 or newer.

```sh
npm ci
npm run dev
```

1. Open `chrome://extensions`, turn on **Developer mode**, and **Load unpacked** using this repo's `extension/` folder. Reload Heron if it's already installed.
2. Go to [local Heron](http://localhost:3211/) and click **Create passkey → Enable test credential → Prepare proof**. Copy the `heron:…` reference.
3. Click **Open the local demo feed**. Paste the reference on its own final line and click **Publish sample**. Keep this tab open.
4. On the demo feed tab, click the Heron toolbar icon, then **Certify this post**. Review the text in the new Heron tab and click **Approve with passkey**. The public proof page opens after approval.
5. Return to the demo feed tab. Open Heron from the toolbar and click **Check post proofs**. The sample now shows **Heron demo proof** beside its timestamp. Clicking it opens the public receipt.

To try the same workflow on X, prepare a fresh reference, add it on the final line of a plain-text post, and publish through X. Open the published post's permalink before clicking **Certify this post**. The badge stays labeled as a demo when signed with a local test credential. Badge checks use only the proof references on the selected tab; the extension compares rendered text locally. X OAuth, API credits, and an X API key are unnecessary. X restricts scraping. Review its terms before distributing the overlay. [X Terms of Service](https://x.com/en/tos)

The local demo uses a file-backed SQLite database and a local receipt key under `.heron-data/demo/`. The server only listens on loopback. Use `http://localhost:3211` as the passkey origin. A sample remains visible on its demo tab until that tab reloads or publishes another sample.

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

Real accounts and receipts use `.heron-data/real/`. Keep the issuer key and database backed up together. Demo enrollment is available only under `npm run dev`. The initial format covers visible plain-text bodies. The extension checks up to 25 marked posts per click. Recheck to refresh credential status.

## Tests

```sh
npm test
```

The optional legacy X OAuth diagnostic runs separately on port 3210 via `npm run x:diagnostic`. Run it only if you want to test X account lookup and post versions through the official API. It uses `X_CLIENT_ID` and, for confidential apps, `X_CLIENT_SECRET`. Register `http://127.0.0.1:3210/oauth/callback` for that diagnostic. It is independent of the badge workflow.
