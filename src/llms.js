export function llmsTxt(origin) {
  return `# Tabhoard

> Tabhoard saves public links and books to a person's Atmosphere (atproto) account: links go to a "Tabhoard" Semble collection, books go to their BookHive Want to Read shelf. Everything saved is public. Public hoards are at ${origin}/u/{handle-or-did}.

## Connect

- MCP endpoint (Streamable HTTP, POST only): ${origin}/mcp
- Protected resource metadata: ${origin}/.well-known/oauth-protected-resource/mcp (also at ${origin}/.well-known/oauth-protected-resource)
- Authorization server metadata: ${origin}/.well-known/oauth-authorization-server
- Dynamic client registration (RFC 7591): ${origin}/register
- OAuth: authorization code with PKCE (S256). The person signs in with their Atmosphere handle in a browser.
- Scope: saves (the only scope)
- Resource: ${origin}/mcp
- Access tokens last 15 minutes. Refresh tokens rotate on use; a connection lasts up to 45 days. Client registrations expire after 90 days of no use.

## First call

Call list_saves to see what is already saved, then save_url or save_book.

## Tools

- save_url {url}: save a public article, website or movie URL to the Semble Tabhoard collection. Idempotent: an existing card is kept.
- save_book {title?, author?, hiveId?}: add a book to the BookHive Want to Read shelf. Give a title (and author if known) or a hiveId. If the result is "clarify", ask the person which choice they mean and retry with its hiveId. An existing library entry keeps its status.
- list_saves {}: list public Semble links and BookHive Want to Read books, including saves from other apps.

Every result includes publicUrl, the person's public hoard page.

## Errors

- 401 with WWW-Authenticate: missing, invalid or expired token. Refresh, or reconnect if the refresh fails.
- 403: request sent with a browser Origin other than ${origin}.
- 405: /mcp only accepts POST.
- invalid_grant from /token: the code, refresh token or connection expired or was already used. Start a new connection.
- Tool results with isError: true carry a plain-language message (for example an unreachable URL or a book that wasn't found). Tell the person; don't retry blindly.
`;
}
