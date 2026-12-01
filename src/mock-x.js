import { escapeAttribute, escapeHtml, page } from "./ui.js";

export const mockAccounts = {
  owner: { id: "111", username: "heron_owner" },
  other: { id: "222", username: "someone_else" },
};

export const mockPosts = [
  {
    id: "1800000000000000001",
    label: "Post by @heron_owner",
    authorId: mockAccounts.owner.id,
  },
  {
    id: "1800000000000000002",
    label: "Post by @someone_else",
    authorId: mockAccounts.other.id,
  },
  {
    id: "1800000000000000004",
    label: "Older version of an edited @heron_owner post",
    authorId: mockAccounts.owner.id,
    returnedId: "1800000000000000003",
  },
  {
    id: "1800000000000000003",
    label: "Current version of the edited @heron_owner post",
    authorId: mockAccounts.owner.id,
    previousId: "1800000000000000004",
  },
];

export const mockAuthorizePath = "/mock-x/authorize";

export function createMockX({ origin }) {
  const callback = `${origin}/oauth/callback`;

  async function fetcher(url, options = {}) {
    if (url.pathname === "/2/oauth2/token") {
      const key = new URLSearchParams(options.body).get("code")?.slice(5);
      if (!mockAccounts[key])
        return Response.json({ error: "invalid_grant" }, { status: 400 });
      return Response.json({ access_token: `mock-${key}`, expires_in: 7200 });
    }
    const key = options.headers?.authorization?.slice("Bearer mock-".length);
    if (!mockAccounts[key]) return Response.json({}, { status: 401 });
    if (url.pathname === "/2/users/me")
      return Response.json({ data: mockAccounts[key] });
    const id = /^\/2\/tweets\/(\d+)$/.exec(url.pathname)?.[1];
    const post = mockPosts.find((candidate) => candidate.id === id);
    if (!post) return Response.json({ errors: [{ title: "Not Found Error" }] });
    return Response.json({
      data: {
        id: post.returnedId ?? post.id,
        author_id: post.authorId,
        text: `Mock post ${post.id}`,
        created_at: "2026-11-01T14:00:00Z",
        edit_history_tweet_ids: post.returnedId
          ? [post.id, post.returnedId]
          : post.previousId
            ? [post.previousId, post.id]
            : [post.id],
      },
    });
  }

  function authorize(url) {
    const state = url.searchParams.get("state") ?? "";
    if (url.searchParams.get("redirect_uri") !== callback || !state) {
      return page(
        400,
        `<div class="card error"><h2>Invalid mock authorization request</h2></div>`,
      );
    }
    const choice = (code, label, detail, secondary = false) => `
      <form method="get" action="/oauth/callback">
        <input type="hidden" name="state" value="${escapeAttribute(state)}" />
        <input type="hidden" name="${code ? "code" : "error"}" value="${code || "access_denied"}" />
        <button type="submit"${secondary ? ' class="secondary"' : ""}>${escapeHtml(label)}</button>
        ${detail ? `<span class="muted">${escapeHtml(detail)}</span>` : ""}
      </form>`;
    return page(
      200,
      `<div class="card">
        <h2>Authorize Heron?</h2>
        <p class="muted">This is a local stand-in for X's consent screen. Choose which X account to sign in as.</p>
        <div class="accounts">
          ${Object.entries(mockAccounts)
            .map(([key, account]) =>
              choice(
                `mock-${key}`,
                `Sign in as @${account.username}`,
                `account ID ${account.id}`,
              ),
            )
            .join("")}
          ${choice("", "Cancel", "", true)}
        </div>
      </div>`,
      {},
      { badge: "Mock X" },
    );
  }

  return { fetcher, authorizeUrl: `${origin}${mockAuthorizePath}`, authorize };
}
