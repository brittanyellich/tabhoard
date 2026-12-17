export const escapeHtml = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        character
      ],
  );

const iconPaths = {
  search: '<circle cx="11" cy="11" r="7"/><path d="m16 16 4 4"/>',
  globe:
    '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>',
  link: '<path d="M10 13a4 4 0 0 0 6 0l4-4a4 4 0 0 0-6-6l-2 2m2 6a4 4 0 0 0-6 0l-4 4a4 4 0 0 0 6 6l2-2"/>',
  book: '<path d="M5 4h14v16H5a2 2 0 0 1 0-4h14M5 4a2 2 0 0 0-2 2v12m5-10h7"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
  arrow: '<path d="M5 12h14m-6-6 6 6-6 6"/>',
};

function icon(name) {
  return `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${iconPaths[name]}</svg>`;
}

function logo(home = "/") {
  return `<a class="logo" href="${escapeHtml(home)}" aria-label="Tabhoard home"><img src="/brand/logo.png" alt="tabhoard.at"></a>`;
}

function layout(title, body, canonical, pageClass) {
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
${
  title === "Tabhoard"
    ? `<meta name="description" content="Save books and links with your agent and browse your public reading list.">
<meta property="og:type" content="website">
<meta property="og:title" content="Tabhoard">
<meta property="og:description" content="Save books and links with your agent and browse your public reading list.">
<meta property="og:image" content="https://tabhoard.at/favicon-512.png">
<meta property="og:image:alt" content="Tabhoard icon">
<meta name="twitter:card" content="summary">`
    : ""
}

${canonical ? `<link rel="canonical" href="${escapeHtml(canonical)}">` : ""}
<link rel="icon" href="/favicon.ico">
${[16, 32, 48, 192, 512].map((size) => `<link rel="icon" type="image/png" sizes="${size}x${size}" href="/favicon-${size}.png">`).join("\n")}
<link rel="apple-touch-icon" sizes="180x180" href="/favicon-180.png">
<link rel="stylesheet" href="/style.css">
<script src="/copy.js" defer></script>
</head><body${pageClass ? ` class="${pageClass}"` : ""}>${body}</body></html>`;
}

function lookup(id, { compact = false, value = "" } = {}) {
  return `<form class="lookup-form ${compact ? "compact" : ""}" role="search" action="/lookup" method="get">
    <label class="${compact ? "sr-only" : ""}" for="${id}">${compact ? "Find a hoard by handle" : "Handle or DID"}</label>
    <div class="lookup-row">
      <div class="lookup-input">${compact ? icon("search") : '<span aria-hidden="true">@</span>'}
        <input id="${id}" name="actor" required maxlength="256" aria-describedby="${id}-feedback" autocomplete="off" autocapitalize="none" spellcheck="false"
          placeholder="${compact ? "Find a hoard by handle" : "alice.bsky.social"}" value="${escapeHtml(value)}">
      </div>
      <button class="button secondary ${compact ? "compact-submit" : ""}">${compact ? "Find" : icon("search") + " Look up hoard"}</button>
    </div>
    <p class="lookup-feedback" id="${id}-feedback" role="alert"></p>
  </form>`;
}

function publicHeader(hoard = false) {
  return `<header class="public-header"><div class="narrow bar">${logo()}
    <div class="header-actions">${lookup("header-lookup", { compact: true })}
    ${hoard ? `<a class="mobile-hoard-search" href="/#lookup" aria-label="Find a hoard">${icon("search")}</a>` : ""}
    <a class="button pill" href="/#connect">${hoard ? '<span class="desktop-connect">Connect your agent</span><span class="mobile-connect">Connect agent</span>' : "Connect your agent"}</a></div>
  </div></header><script src="/lookup.js" defer></script>`;
}

function footer(landingPage = false) {
  return `<footer><div class="${landingPage ? "wide" : "narrow"} bar">
    <p class="tagline">Hoard happily. Browse freely.</p>
    ${landingPage ? '<nav aria-label="Footer"><a href="https://brittanyellich.com/">Brittany Ellich</a><a href="https://agentapps.at/">Agent Apps</a><a href="https://atproto.com/">AT Protocol</a><a href="https://github.com/brittanyellich/tabhoard">Source code</a><a href="https://agentapps.at/apps/tabhoard.md">For agents</a><a href="https://modelcontextprotocol.io">Model Context Protocol</a></nav>' : '<a href="/#connect">Start your own hoard</a>'}
  </div></footer>`;
}

export function landing(origin, example) {
  const mcp = escapeHtml(origin + "/mcp");
  return layout(
    "Tabhoard",
    `
    <header class="landing-header wide bar">${logo()}<nav aria-label="Main">
      <a href="#lookup">Find a hoard</a><a href="#agents">Agent setup</a>
      <a class="button pill" href="#connect">Connect your agent</a>
    </nav></header>
    <main>
      <section class="hero wide">
        <div class="hero-copy stack">
          <p class="eyebrow">Links and books, saved to your AT Protocol account</p>
          <h1>Save it for later with your AI agent.</h1>
          <p class="intro">Tabhoard keeps two lists: links you want to come back to and books you want to read. Your agent adds to them over MCP, and anyone can browse them on your page.</p>
          <div class="connect-box card stack" id="connect">
            <label for="mcp-url">MCP server URL</label>
            <div class="copy-row">
              <input id="mcp-url" readonly value="${mcp}">
              <button class="button" type="button" data-copy="mcp-url">${icon("copy")}<span>Copy</span></button>
            </div>
            <p class="quick-title">Quick connect</p>
            <div class="quick-options" aria-label="Client setup">
              <a class="chip active" href="#reference-cli">Reference CLI</a>
              <a class="chip" href="#agents">Other MCP clients</a>
            </div>
            <p id="reference-cli" class="muted">From the Tabhoard checkout, run this in your terminal.</p>
            <pre>npm run connect -- ${mcp}</pre>
          </div>
          <aside class="notice">${icon("globe")}<p><strong>Every save is public.</strong> Saves are written to your <a href="https://atproto.com">Atmosphere account</a>. Anyone can see them on your Tabhoard page and in compatible apps.</p></aside>
        </div>
        <img class="hero-art" src="/brand/hero.webp" alt="">
      </section>
      <section class="lookup-band" id="lookup" aria-labelledby="lookup-title"><div class="wide split">
        <div class="stack"><h2 id="lookup-title">Browse someone’s hoard</h2><p>Enter an Atmosphere handle to see their public links and reading list.</p>
        ${example ? `<a href="/u/${encodeURIComponent(example)}">View the local example</a>` : ""}</div>
        ${lookup("lookup-handle")}
      </div></section>
      <section class="wide split features">
        <div class="stack"><h2>What it saves</h2>
          <div class="feature"><span class="feature-icon">${icon("link")}</span><div><h3>Links</h3><p>Articles, docs, and movie links to revisit. Link saves also go to your Tabhoard collection in Semble.</p></div></div>
          <div class="feature"><span class="feature-icon purple">${icon("book")}</span><div><h3>Want to Read</h3><p>Books you plan to read, saved to your BookHive Want to Read shelf.</p><p><a href="#find-books">Find a book to save</a></p></div></div>
        </div>
        <div class="stack"><h2>Things to ask your agent</h2><ul class="prompts">
          <li>“Save this article to my Tabhoard.”</li>
          <li>“Add A Wizard of Earthsea to my Want to Read list.”</li>
          <li>“What links have I saved this week?”</li>
        </ul></div>
      </section>
      <section class="wide agents" id="agents"><div class="card stack">
        <h2>Setup notes for agents</h2>
        <ol><li>Add <code>${mcp}</code> as a remote MCP server.</li>
          <li>Share the authorization link. The person enters their handle or DID and approves access.</li>
          <li>Save and list the person’s public links and books. Check with them before saving anything private.</li>
          <li>Share the public page URL returned by Tabhoard.</li></ol>
        <section id="find-books" class="stack" aria-labelledby="find-books-title">
          <h3 id="find-books-title">Find a book to save</h3>
          <p><a href="https://bookhive.buzz/search">Search BookHive</a> by title or author. Open the matching result and give your connected agent the title and author. If Tabhoard offers multiple matches, tell the agent which one you mean.</p>
          <p>Try asking your agent: “Add A Wizard of Earthsea by Ursula K. Le Guin to my Tabhoard Want to Read shelf.”</p>
        </section>
      </div></section>
    </main>${footer(true)}<script src="/lookup.js" defer></script>`,
    origin + "/",
  );
}

function savedDate(createdAt) {
  if (typeof createdAt !== "string") return "";
  const date = new Date(createdAt);
  if (!Number.isFinite(date.getTime())) return "";
  return `<time datetime="${escapeHtml(createdAt)}">Saved ${date.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}</time>`;
}

function renderLink({ url, title, description, createdAt }) {
  const domain = new URL(url).hostname;
  const date = savedDate(createdAt);
  return `<li class="save-row"><span class="link-initial" aria-hidden="true">${escapeHtml(domain.charAt(0).toUpperCase())}</span>
    <div><a class="save-title" target="_blank" rel="noopener noreferrer" href="${escapeHtml(url)}">${escapeHtml(title || url)}</a>
    <p class="save-meta">${escapeHtml(domain)}${date ? " · " + date : ""}</p>
    ${description ? `<p class="save-description">${escapeHtml(description)}</p>` : ""}</div></li>`;
}

function renderBook({ hiveId, title, authors, createdAt }) {
  const safeTitle = escapeHtml(title);
  const bookId =
    typeof hiveId === "string" && /^bk_[\w-]+$/.test(hiveId)
      ? encodeURIComponent(hiveId)
      : undefined;
  const titleContent = bookId
    ? `<a class="save-title" rel="noreferrer" href="https://bookhive.buzz/books/${bookId}">${safeTitle}</a>`
    : safeTitle;
  return `<li class="save-row"><span class="book-cover" aria-hidden="true">${icon("book")}
    ${bookId ? `<img data-shelf-image src="https://bookhive.buzz/images/books/${bookId}?w=192" alt="" width="64" height="96" loading="lazy" decoding="async">` : ""}
    </span>
    <div><h3 class="save-title">${titleContent}</h3>
      <p class="book-author">${escapeHtml(String(authors ?? "").replaceAll("\t", ", "))}</p>
      <p class="save-meta">${savedDate(createdAt)}</p></div></li>`;
}

export function publicPage(origin, account, saves, selected) {
  const { did, handle, displayName, avatar } = account;
  const name = displayName || handle?.split(".")[0] || "Public saves";
  const identity = escapeHtml(handle ? "@" + handle : did);
  const url = origin + "/u/" + encodeURIComponent(did);
  const tabs = [
    {
      label: "Links",
      id: "links",
      items: saves.urls,
      render: renderLink,
      empty: "No links saved yet",
    },
    {
      label: "Want to Read",
      id: "books",
      items: saves.books,
      render: renderBook,
      empty: "No books on the Want to Read list yet",
    },
  ];
  return layout(
    `Public saves · ${displayName || handle || did}`,
    `${publicHeader(true)}
    <main class="narrow shelf">
      <section class="profile" aria-label="Account">
        <div class="profile-info"><span class="avatar" aria-hidden="true">${escapeHtml((displayName || handle || "T").charAt(0).toUpperCase())}
          ${avatar ? `<img data-shelf-image src="${escapeHtml(avatar)}" alt="" width="80" height="80" decoding="async">` : ""}
        </span>
          <div class="profile-details"><h1>${escapeHtml(name)}</h1><p class="identity">${identity}</p></div><p class="public-note">${icon("globe")} Public saves. Anyone can see this page.</p></div>
        ${saves.urls.length || saves.books.length ? `<img class="shelf-art" src="/brand/${selected}.webp" alt="">` : ""}
      </section>
      <nav class="shelf-tabs" aria-label="Saves">${tabs.map(({ label, id, items }) => `<a href="${url}?view=${id}" ${selected === id ? 'aria-current="page"' : ""}>${label} <span>${items.length}</span></a>`).join("")}</nav>
      ${tabs
        .map(
          ({ label, id, items, render, empty }) =>
            `<section aria-label="${label}" ${selected === id ? "" : "hidden"}>${
              items.length
                ? `<ul class="save-list">${items.map(render).join("")}</ul>`
                : `<div class="empty-state"><img src="/brand/empty.webp" alt=""><h2>${empty}</h2>
          <p>New saves will show up here.</p><p>Is this your page? <a href="/#connect">Connect your agent</a> to start saving.</p></div>`
            }</section>`,
        )
        .join("")}
    </main>${footer()}<script src="/shelf-images.js" defer></script>`,
    url,
    "hoard-page",
  );
}

export function lookupError(actor, unavailable = false) {
  const title = unavailable
    ? "We couldn’t load that hoard"
    : "We couldn’t find that hoard";
  return layout(
    title,
    `${publicHeader()}<main class="narrow lookup-error">
    <img src="/brand/missing.webp" alt="">
    <h1>${title}</h1><p role="status">${
      unavailable
        ? "The account service didn’t respond. Try again in a moment."
        : actor
          ? `<strong>${escapeHtml(actor)}</strong> doesn’t match an Atmosphere account. Check the spelling, or try someone else’s handle.`
          : "Enter an Atmosphere handle or DID to find a public hoard."
    }</p>
    ${lookup("retry-handle", { value: actor })}<a href="/">Back to tabhoard.at</a>
  </main>${footer()}`,
  );
}

export function connectPage(
  transaction,
  { name, redirectHost },
  actor = "",
  error = "",
) {
  return layout(
    "Connect your agent · Tabhoard",
    `<main class="auth-shell">${logo()}
    <section class="auth-card card stack"><div class="stack">
      <h1>Connect your agent</h1>
      <p>An app is asking to save public links and books to your Tabhoard lists and read them back. Tabhoard will create a Semble collection with your first link save.</p>
      <dl class="connect-requester">
        <dt>App name (set by the app, not verified)</dt><dd>${name ? escapeHtml(name) : "Not given"}</dd>
        <dt>Access will be sent to</dt><dd><strong>${escapeHtml(redirectHost)}</strong></dd>
      </dl>
      <p>Only approve if you started this connection and recognize <strong>${escapeHtml(redirectHost)}</strong>. Anyone who controls that site can save to your public lists for up to 45 days.</p>
    </div>
    <form method="post" action="/oauth/connect" class="stack">
      <input name="transaction" type="hidden" value="${escapeHtml(transaction)}">
      <div class="stack auth-field"><label for="actor">Atmosphere handle or DID</label>
        <input id="actor" name="actor" required maxlength="256" autocomplete="username" autocapitalize="none" spellcheck="false"
          placeholder="alice.bsky.social or did:plc:…" value="${escapeHtml(actor)}" aria-describedby="actor-help"${error ? ' aria-invalid="true"' : ""}>
        <p id="actor-help" ${error ? 'class="field-error" role="alert"' : ""}>${error ? escapeHtml(error) : "Next, you’ll approve access on your account’s sign-in page."}</p>
      </div>
      <button class="button">Approve and continue ${icon("arrow")}</button>
    </form></section>
    <p>Don’t have an account? <a href="https://bsky.app">Create one on Bluesky</a></p>
  </main>`,
  );
}

export function connectionStatus({
  connected = false,
  publicPath,
  message,
  home = "/",
} = {}) {
  const title = connected
    ? "Your agent is connected"
    : "Couldn’t connect your agent";
  return layout(
    title + " · Tabhoard",
    `<main class="auth-shell">${logo(home)}
    <section class="auth-card card stack status-card" role="status">
      <img src="/brand/${connected ? "connected" : "missing"}.webp" alt="">
      <h1>${title}</h1>
      <p>${escapeHtml(
        message ||
          (connected
            ? "You can close this tab and go back to your agent."
            : "Start again from your MCP client to get a new sign-in link."),
      )}</p>
      ${publicPath ? `<a class="button" href="${escapeHtml(publicPath)}">View your public page</a>` : `<a href="${escapeHtml(home + (home.endsWith("/") ? "" : "/") + "#connect")}">Back to Tabhoard</a>`}
    </section></main>`,
  );
}
