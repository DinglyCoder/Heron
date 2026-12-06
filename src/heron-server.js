import { createPrivateKey, generateKeyPairSync } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { createHeronApp } from "./heron-app.js";
import { createRealIdentity } from "./heron-identity.js";
import { openHeronStore } from "./heron-store.js";

const demo = process.argv.includes("--demo");
const port = 3211;
const origin = demo ? `http://localhost:${port}` : process.env.HERON_ORIGIN;
if (!demo && !/^https:\/\/[^/?#]+$/.test(origin ?? ""))
  throw new Error(
    "Set HERON_ORIGIN to the HTTPS origin of the real Heron service.",
  );
const host = new URL(origin).host;
const directory = resolve(".heron-data", demo ? "demo" : "real");
const identity = demo ? null : createRealIdentity(process.env);
await mkdir(directory, { recursive: true, mode: 0o700 });

async function loadKey() {
  if (!demo) {
    if (!process.env.HERON_RECEIPT_SIGNING_KEY)
      throw new Error(
        "Set HERON_RECEIPT_SIGNING_KEY to a base64 PKCS#8 Ed25519 key.",
      );
    const key = createPrivateKey({
      key: Buffer.from(process.env.HERON_RECEIPT_SIGNING_KEY, "base64"),
      type: "pkcs8",
      format: "der",
    });
    if (key.asymmetricKeyType !== "ed25519")
      throw new Error("Heron receipts require Ed25519.");
    return key;
  }
  const path = resolve(directory, "receipt-key.pem");
  try {
    return createPrivateKey(await readFile(path));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    const { privateKey } = generateKeyPairSync("ed25519");
    await writeFile(path, privateKey.export({ type: "pkcs8", format: "pem" }), {
      mode: 0o600,
      flag: "wx",
    });
    return privateKey;
  }
}

const store = openHeronStore(resolve(directory, "heron.sqlite"));
const app = createHeronApp({
  origin,
  demo,
  store,
  issuerKey: await loadKey(),
  identity,
});
const assets = await build({
  entryPoints: [fileURLToPath(new URL("./heron-client.js", import.meta.url))],
  bundle: true,
  platform: "browser",
  format: "esm",
  target: "chrome131",
  write: false,
  minify: true,
});
const extensionFile = (path) =>
  readFile(new URL(`../extension/${path}`, import.meta.url));
const css = `${await extensionFile("theme.css")}\n${await readFile(new URL("./heron.css", import.meta.url), "utf8")}`;
const staticFiles = {
  "/icons/heron.svg": {
    type: "image/svg+xml",
    body: await extensionFile("icons/heron.svg"),
  },
};
const maximumBodySize = 128 * 1024;

function page() {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Heron</title>
  <meta name="theme-color" content="#10121e">
  <link rel="icon" href="/icons/heron.svg" type="image/svg+xml">
  <link rel="stylesheet" href="/heron.css">
  <script type="module" src="/heron.js"></script>
</head>
<body data-demo="${demo}">
  <div class="gate" aria-hidden="true"></div>
  <div class="shell">
    <header><a class="brand" href="/"><img src="/icons/heron.svg" alt="" width="40" height="40">Heron</a>${demo ? '<span class="mode">Demo mode</span><a class="nav" href="/demo">Demo feed</a>' : ""}</header>
    <main id="app"><h1>Heron</h1><p>Loading…</p></main>
    <noscript>Enable JavaScript to view this proof or use your passkey.</noscript>
  </div>
  <footer>Human-approved posts, verified by Heron.</footer>
</body>
</html>`;
}

async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maximumBodySize) throw new Error("Request too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

createServer(async (request, response) => {
  response.setHeader("cache-control", "no-store");
  response.setHeader("referrer-policy", "no-referrer");
  response.setHeader("x-content-type-options", "nosniff");
  response.setHeader(
    "content-security-policy",
    "default-src 'self'; connect-src 'self' https://bridge.worldcoin.org; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  );
  try {
    if (request.headers.host !== host)
      return response
        .writeHead(400)
        .end("Open Heron at its configured origin.");
    const url = new URL(request.url, origin);
    if (url.origin !== origin) return response.writeHead(400).end();
    if (url.pathname.startsWith("/api/")) {
      const init = { method: request.method, headers: request.headers };
      if (request.method === "POST") {
        try {
          init.body = await readBody(request);
        } catch {
          return response.writeHead(413).end();
        }
      }
      const result = await app.api(new Request(url, init));
      response
        .writeHead(result.status, Object.fromEntries(result.headers))
        .end(await result.text());
      return;
    }
    if (request.method !== "GET") return response.writeHead(405).end();
    if (url.pathname === "/heron.js")
      return response
        .writeHead(200, { "content-type": "text/javascript" })
        .end(assets.outputFiles[0].contents);
    const file = staticFiles[url.pathname];
    if (file)
      return response
        .writeHead(200, { "content-type": file.type })
        .end(file.body);
    if (url.pathname === "/heron.css")
      return response.writeHead(200, { "content-type": "text/css" }).end(css);
    if (
      url.pathname === "/" ||
      url.pathname === "/certify" ||
      url.pathname.startsWith("/proof/") ||
      (demo && url.pathname === "/demo")
    ) {
      if (!url.pathname.startsWith("/proof/")) {
        const { cookie } = app.openSession(request.headers.cookie, true);
        if (cookie) response.setHeader("set-cookie", cookie);
      }
      return response
        .writeHead(200, { "content-type": "text/html; charset=utf-8" })
        .end(page());
    }
    return response.writeHead(404).end("Page not found");
  } catch {
    response.writeHead(500).end("Heron could not complete this request.");
  }
}).listen(port, "127.0.0.1", () => {
  console.log(
    demo
      ? `Heron demo at ${origin}`
      : `Heron listens on 127.0.0.1:${port} for ${origin}`,
  );
});
