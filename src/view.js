export const escapeHtml = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[character],
  );

export function layout(title, body, canonical) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
${canonical ? `<link rel="canonical" href="${escapeHtml(canonical)}">` : ""}
<link rel="stylesheet" href="/style.css">
</head>
<body><main>${body}</main></body>
</html>`;
}

export function landing(origin, example) {
  const mcp = escapeHtml(origin + "/mcp");
  return layout(
    "Tabhoard",
    `
    <h1>Tabhoard</h1>
    <p class="intro">Ask your agent to save an article, a book, or a movie link. Share one public page for everything you want to come back to.</p>
    <blockquote>Save this article and add <cite>A Wizard of Earthsea</cite> to my reading list.</blockquote>
    <p>Saves are public on AT Protocol and express interest only. Your page includes Semble URL cards and BookHive books marked Want to Read, including saves made directly in those apps.</p>
    <section>
      <h2>Connect your agent</h2>
      <p>Add this URL as a remote MCP server in your client. Sign in with your AT Protocol account and approve access to create public saves.</p>
      <div class="copy"><input aria-label="MCP URL" id="mcp-url" readonly value="${mcp}"><button data-copy="mcp-url">Copy URL</button></div>
      <details><summary>Quick connect with the reference CLI</summary>
        <p>From this app’s checkout, run the command and open the sign-in link it prints.</p>
        <div class="copy"><input aria-label="Reference CLI command" id="quick" readonly value="npm run connect -- ${mcp}"><button data-copy="quick">Copy command</button></div>
      </details>
    </section>
    <section>
      <h2>Open a public page</h2>
      <form action="/lookup" method="get">
        <label>AT Protocol handle or DID <input name="actor" required maxlength="256" placeholder="you.example.com"></label>
        <button>View saves</button>
      </form>
      ${example ? `<p><a href="/u/${encodeURIComponent(example)}">View the local example</a></p>` : ""}
    </section>
    <script src="/copy.js" defer></script>`,
    origin + "/",
  );
}

export function publicPage(origin, did, saves) {
  const title = "Public saves · " + did;
  const list = (items, render, empty) =>
    items.length
      ? "<ul>" +
        items.map((item) => "<li>" + render(item) + "</li>").join("") +
        "</ul>"
      : "<p>" + empty + "</p>";
  return layout(
    title,
    `
    <nav><a href="/">Tabhoard</a></nav>
    <h1>Public saves</h1><p class="identity">${escapeHtml(did)}</p>
    <section><h2>Links</h2>
      ${list(saves.urls, ({ url }) => `<a rel="noreferrer" href="${escapeHtml(url)}">${escapeHtml(url)}</a>`, "No links saved yet.")}
    </section>
    <section><h2>Want to read</h2>
      ${list(saves.books, ({ title, authors }) => `<strong>${escapeHtml(title)}</strong><br>${escapeHtml(String(authors ?? "").replaceAll("\t", ", "))}`, "No books on the reading list yet.")}
    </section>`,
    origin + "/u/" + encodeURIComponent(did),
  );
}
