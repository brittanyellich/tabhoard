// Structure follows agent-app-kit templates/for-agents (pinned 7039de2). Every fact here is
// checked against src/oauth.js and src/app.js; keep them in sync.
export function llmsTxt(origin) {
  return `# Tabhoard

> Tabhoard saves public links and books to a person's Atmosphere (atproto) account: links go to a "Tabhoard" Semble collection, books go to their BookHive Want to Read shelf. Everything saved is public. Public hoards are at ${origin}/u/{handle-or-did}.

## For agents

- MCP server (Streamable HTTP, POST only): ${origin}/mcp
- Sign-in: OAuth 2.1 with PKCE (S256). Register your client with Dynamic Client Registration at ${origin}/register, or use an HTTPS client ID metadata document URL as your client_id (public clients with HTTPS redirect URIs only); authorization server metadata is at ${origin}/.well-known/oauth-authorization-server. The person signs in with their Atmosphere handle in a browser.
- Protected-resource metadata: ${origin}/.well-known/oauth-protected-resource and ${origin}/.well-known/oauth-protected-resource/mcp
- Scopes: \`saves\` (save links and books, and list them). It is the only scope.
- Lifetimes: access tokens 15 minutes. Refresh tokens are single-use and rotate on every refresh. A connection lasts 45 days from sign-in; refreshing does not extend it, so sign in again after that. A client registration expires 90 days after its last authorization.
- First call: \`list_saves\`, which confirms the connection works and shows what is already saved, so you don't save duplicates.
- Limits: MCP request bodies up to 32 KB; URLs up to 8192 characters; book fields up to 512 characters.

## Tools

- \`save_url {url}\`: save a public article, website or movie URL to the Semble Tabhoard collection. Idempotent: an existing card is kept.
- \`save_book {title?, author?, hiveId?}\`: add a book to the BookHive Want to Read shelf. Give a title (and author if known) or a hiveId. If the result is \`clarify\`, ask the person which choice they mean and retry with its hiveId. An existing library entry keeps its status.
- \`list_saves {}\`: list public Semble links and BookHive Want to Read books, including saves from other apps.

Successful results include \`publicUrl\`, the person's public hoard page.

## Rules

- Re-read state before acting again. After a timeout or an unclear error, call \`list_saves\` first; never re-post a write, because it may already have happened.
- Unknown query parameters on the MCP URL are ignored (for example a client-added \`?codemode=false\`), so they never change behavior or cause an error.
- A 401 means sign in (or refresh) through OAuth; follow \`resource_metadata\` in the \`WWW-Authenticate\` header. A 403 means the request came from a browser page on another origin; asking again won't help.
- A 405 means use POST; /mcp accepts nothing else.
- \`invalid_grant\` from /token means the code or refresh token was already used, or the 45-day connection ended. Start a new sign-in.
- Tool results with \`isError: true\` carry a plain-language message (for example an unreachable URL or a book that wasn't found). Tell the person; don't retry blindly.

## More

- [Tabhoard](${origin})
`;
}
