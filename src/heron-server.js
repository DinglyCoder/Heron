import { createPrivateKey, generateKeyPairSync } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { createHeronApp } from "./heron-app.js";
import { createRealIdentity } from "./heron-identity.js";
import { homeIntro, informationPages } from "./heron-pages.js";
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
  "/fonts/fraunces.woff2": {
    type: "font/woff2",
    body: await extensionFile("fonts/fraunces.woff2"),
  },
  "/icons/heron.svg": {
    type: "image/svg+xml",
    body: await extensionFile("icons/heron.svg"),
  },
};
const tide = `<svg class="tide" viewBox="0 0 1440 480" preserveAspectRatio="none" aria-hidden="true">
    <path class="foam" d="M0 0H1440V392C1250 452 1080 336 860 376S430 486 0 404Z"/>
    <path class="light" d="M0 0H1440V336C1230 404 1040 282 820 330S400 438 0 352Z"/>
    <path class="mid" d="M0 0H1440V272C1200 352 1010 214 780 270S360 372 0 290Z"/>
    <path class="deep" d="M0 0H1440V186C1220 262 1000 128 760 188S330 286 0 210Z"/>
    <path class="line" d="M0 120C240 60 470 190 760 124S1210 46 1440 104"/>
    <path class="line" d="M0 162C300 112 520 236 820 168S1250 96 1440 150"/>
  </svg>`;
const shore = `<svg class="shore" viewBox="0 0 1440 200" preserveAspectRatio="none" aria-hidden="true">
    <path class="light" d="M0 92C220 40 430 150 720 96S1200 20 1440 70V200H0Z"/>
    <path class="foam" d="M0 132C260 86 470 186 760 132S1230 70 1440 116V200H0Z"/>
  </svg>`;
const maximumBodySize = 128 * 1024;

function page(pathname) {
  const info = informationPages[pathname];
  const home = pathname === "/";
  const current = (path) => (pathname === path ? ' aria-current="page"' : "");
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${info ? `${info.title} | Heron` : "Heron"}</title>
  <meta name="theme-color" content="#c9d5c7" media="(prefers-color-scheme: light)">
  <meta name="theme-color" content="#091a24" media="(prefers-color-scheme: dark)">
  <link rel="icon" href="/icons/heron.svg" type="image/svg+xml">
  <link rel="preload" href="/fonts/fraunces.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="/heron.css">
  ${info ? "" : '<script type="module" src="/heron.js"></script>'}
</head>
<body data-demo="${demo}">
  ${tide}
  <div class="shell">
    <header>
      <div class="brand-group"><a class="brand" href="/"${current("/")}><img src="/icons/heron.svg" alt="" width="40" height="40">Heron</a>${demo ? '<span class="mode">Demo mode</span>' : ""}</div>
      <nav aria-label="Main navigation">
        <a href="/about"${current("/about")}>About</a>
        <a href="/install"${current("/install")}>Install &amp; use</a>
        ${demo ? `<a href="/demo"${current("/demo")}>Demo feed</a>` : ""}
      </nav>
    </header>
    ${
      info
        ? `<main class="page-card info-page">${info.content}</main>`
        : `<main class="${home ? "home-page" : "flow-page"}">
      ${home ? homeIntro : ""}
      <div id="app" class="page-card"><p role="status">Loading…</p></div>
      <noscript>Enable JavaScript to view this proof or use your passkey.</noscript>
    </main>`
    }
  </div>
  <footer>${shore}Human-approved posts, verified by Heron.</footer>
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
      Object.hasOwn(informationPages, url.pathname) ||
      url.pathname.startsWith("/proof/") ||
      (demo && url.pathname === "/demo")
    ) {
      if (
        !url.pathname.startsWith("/proof/") &&
        !Object.hasOwn(informationPages, url.pathname)
      ) {
        const { cookie } = app.openSession(request.headers.cookie, true);
        if (cookie) response.setHeader("set-cookie", cookie);
      }
      return response
        .writeHead(200, { "content-type": "text/html; charset=utf-8" })
        .end(page(url.pathname));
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
