# Heron

Heron is a browser extension project for public proof-of-personhood on X. This repository starts with a local X integration test for the data Heron needs before it can certify a post.

The Chrome side panel passes a post ID to a local test page. The page runs read-only OAuth 2.0 with PKCE, gets the connected account's stable ID, and compares it with the author and edit history returned by X. The result is an integration diagnostic. It hashes the text returned by X and keeps post text and OAuth tokens out of the result.

## Run the local tests

Use Node.js 22 or newer. The tests use X API fixtures and run without dependencies, credentials, or network access.

```sh
npm test
```

## Run the mock test

Mock mode replaces X's consent screen and API with a local stand-in, so you can run the full connect and lookup flow in a browser without credentials, network access, or API cost.

```sh
npm run dev
```

Open `http://127.0.0.1:3210/`, click **Connect X (read only)**, and sign in as `@heron_owner` (account `111`) or `@someone_else` (account `222`). The page links four sample posts: one by `@heron_owner`, one by `@someone_else`, and the older and current versions of an edited `@heron_owner` post. The extension works with mock mode too. Any other post ID returns a not-found error.

## Run the live test

1. In the [X Developer Console](https://console.x.com/), enable OAuth 2.0 user authentication on a test app with read access. Register `http://127.0.0.1:3210/oauth/callback` as an exact callback URL. Use the OAuth 2.0 Client ID as `X_CLIENT_ID`. For a confidential client such as a Web App, also set `X_CLIENT_SECRET`. Check that the app can use `/2/users/me` and `/2/tweets/:id`. X charges for API usage.
2. Store the values in a SOPS-encrypted dotenv file at `secrets/x.sops.env` and start the test server.

   ```sh
   with-secrets secrets/x.sops.env -- npm start
   ```

3. In Chrome, open `chrome://extensions`, enable **Developer mode**, then **Load unpacked** and select `extension/`. Open a public X post you own, click Heron’s toolbar icon, and choose **Check this post**. The side panel opens the test page at `http://127.0.0.1:3210/`. You can also open that URL directly and paste a post link or ID.
4. Click **Connect X (read only)** and authorize using the account that wrote the post. Click **Run post lookup**. Expect `authorMatches: true`, the same signed-in account and author IDs, and `exactVersionReturned: true` for a current, unedited post.
5. Open a second account’s public post and run the lookup again. Expect `authorMatches: false`. With access to both accounts, disconnect, switch accounts on X, reconnect, then repeat. Expect the match to flip. If you have an edited post, try the current and older IDs and compare the requested ID, returned ID, and version list.

The loopback server keeps authorization state and short-lived X access tokens in memory. Disconnecting or restarting clears the local session. The extension sends the selected post ID using Chrome’s `activeTab` permission. No X write scope or refresh-token scope is requested.

References: [X OAuth 2.0 with PKCE](https://docs.x.com/fundamentals/authentication/oauth-2-0/authorization-code), [X user lookup](https://docs.x.com/x-api/users/get-my-user), [X post lookup examples](https://github.com/xdevplatform/docs/blob/main/x-api/posts/lookup/quickstart.mdx), and [X API pricing](https://docs.x.com/x-api/getting-started/pricing).
