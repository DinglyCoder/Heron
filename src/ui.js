export function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

export function escapeAttribute(value) {
  return escapeHtml(value).replaceAll('"', "&quot;");
}

const styles = `
  :root {
    color-scheme: light dark;
    --bg: #f5f7fa; --card: #fff; --text: #17202a; --muted: #5b6875; --border: #d9e0e7;
    --accent: #1d6fd8; --accent-text: #fff;
    --ok: #127a43; --ok-bg: #e6f6ed; --bad: #b42318; --bad-bg: #fdecea; --warn: #8a5a00; --warn-bg: #fff4dc;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #0f1419; --card: #182028; --text: #e7edf3; --muted: #9aa8b5; --border: #2c3946;
      --accent: #4c9bff; --accent-text: #08111b;
      --ok: #5fd896; --ok-bg: #12301f; --bad: #ff8a80; --bad-bg: #3a1714; --warn: #ffcb6b; --warn-bg: #352a10;
    }
  }
  * { box-sizing: border-box; }
  body { font: 1rem/1.5 system-ui, sans-serif; background: var(--bg); color: var(--text); margin: 0; padding: 2rem 1rem; }
  main { max-width: 44rem; margin: 0 auto; }
  header { display: flex; align-items: center; gap: .75rem; flex-wrap: wrap; margin-bottom: 1.25rem; }
  header h1 { font-size: 1.4rem; margin: 0; }
  header .subtitle { color: var(--muted); }
  .badge { font-size: .75rem; font-weight: 600; padding: .15rem .55rem; border-radius: 999px; background: var(--warn-bg); color: var(--warn); border: 1px solid currentColor; }
  .card { background: var(--card); border: 1px solid var(--border); border-radius: .75rem; padding: 1.1rem 1.25rem; margin-bottom: 1rem; }
  .step { display: grid; grid-template-columns: 2rem 1fr; gap: .25rem .75rem; }
  .step-number { width: 2rem; height: 2rem; border-radius: 50%; display: grid; place-items: center; font-weight: 700; background: var(--border); }
  .step.done .step-number { background: var(--ok); color: var(--card); }
  .step h2 { font-size: 1.05rem; margin: .2rem 0 0; }
  .step-body { grid-column: 2; }
  .step-body p { margin: .25rem 0 .6rem; color: var(--muted); }
  form { margin: 0; }
  .row { display: flex; gap: .5rem; flex-wrap: wrap; align-items: center; }
  input { font: inherit; flex: 1 1 16rem; padding: .5rem .65rem; border: 1px solid var(--border); border-radius: .5rem; background: var(--bg); color: var(--text); }
  button, .button { font: inherit; font-weight: 600; padding: .5rem .9rem; border-radius: .5rem; border: 1px solid var(--accent); background: var(--accent); color: var(--accent-text); cursor: pointer; text-decoration: none; display: inline-block; }
  button.secondary, .button.secondary { background: transparent; color: var(--accent); }
  button:disabled { opacity: .45; cursor: not-allowed; }
  code { font-family: ui-monospace, monospace; font-size: .9em; background: var(--bg); border: 1px solid var(--border); border-radius: .3rem; padding: 0 .3rem; overflow-wrap: anywhere; }
  .samples { margin: .6rem 0 0; padding: 0; list-style: none; display: flex; flex-wrap: wrap; gap: .4rem; font-size: .875rem; }
  .samples a { color: var(--accent); }
  .verdict { border-width: 2px; }
  .verdict h2 { margin: 0 0 .25rem; font-size: 1.2rem; }
  .verdict p { margin: 0; }
  .verdict.ok { border-color: var(--ok); background: var(--ok-bg); color: var(--ok); }
  .verdict.bad { border-color: var(--bad); background: var(--bad-bg); color: var(--bad); }
  .verdict.warn { border-color: var(--warn); background: var(--warn-bg); color: var(--warn); }
  .verdict .version { margin-top: .4rem; font-weight: 600; }
  dl { display: grid; grid-template-columns: max-content 1fr; gap: .4rem 1rem; margin: 0; }
  dt { color: var(--muted); }
  dd { margin: 0; }
  .yes { color: var(--ok); font-weight: 700; }
  .no { color: var(--bad); font-weight: 700; }
  details { margin-top: 1rem; }
  summary { cursor: pointer; color: var(--muted); }
  pre { overflow: auto; padding: 1rem; border: 1px solid var(--border); border-radius: .5rem; background: var(--bg); font-size: .85rem; }
  .error { border-color: var(--bad); }
  .error h2 { color: var(--bad); margin: 0 0 .5rem; font-size: 1.1rem; }
  .accounts { display: grid; gap: .5rem; }
  .muted { color: var(--muted); }
`;

export function page(status, body, headers = {}, { badge = "" } = {}) {
  return {
    status,
    headers: {
      ...headers,
      "content-type": "text/html; charset=utf-8",
      "content-security-policy":
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https://x.com; frame-ancestors 'none'; base-uri 'none'",
    },
    body: `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Heron · X integration test</title>
  <style>${styles}</style>
</head>
<body>
  <main>
    <header>
      <h1>Heron</h1>
      <span class="subtitle">X integration test</span>
      ${badge ? `<span class="badge">${escapeHtml(badge)}</span>` : ""}
    </header>
    ${body}
  </main>
</body>
</html>`,
  };
}
