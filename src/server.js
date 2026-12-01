import { createServer } from "node:http";
import { createMockX } from "./mock-x.js";
import { createSmokeTest } from "./smoke-app.js";

const hostname = "127.0.0.1";
const port = 3210;
const origin = `http://${hostname}:${port}`;
const mock = process.argv.includes("--mock")
  ? createMockX({ origin })
  : undefined;
const clientId = mock ? "heron-mock-client" : process.env.X_CLIENT_ID;

if (!clientId) {
  console.error(
    "Set X_CLIENT_ID for the local OAuth test. See the README for setup.",
  );
  process.exit(1);
}

const handleRequest = createSmokeTest({
  origin,
  clientId,
  clientSecret: mock ? undefined : process.env.X_CLIENT_SECRET,
  mock,
});

createServer(async (request, response) => {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("Referrer-Policy", "same-origin");
  response.setHeader("X-Content-Type-Options", "nosniff");
  try {
    const result = await handleRequest({
      method: request.method,
      target: request.url,
      headers: request.headers,
    });
    response.writeHead(result.status, result.headers).end(result.body);
  } catch {
    response
      .writeHead(500, { "content-type": "text/plain; charset=utf-8" })
      .end("The local test hit an unexpected error.");
  }
}).listen(port, hostname, () =>
  console.log(
    `Heron X integration test listening at ${origin}${mock ? " (mock X, no credentials or network)" : ""}`,
  ),
);
