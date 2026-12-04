import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { nonce } from "../src/store.js";

export async function connectClient(
  server,
  redirectUrl,
  authorize,
  fetcher = fetch,
) {
  let metadata;
  let tokens;
  let verifier;
  let authorizationUrl;
  const state = nonce();
  const provider = {
    redirectUrl,
    clientMetadata: {
      client_name: "Tabhoard Reference CLI",
      redirect_uris: [redirectUrl],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
    },
    state: () => state,
    clientInformation: () => metadata,
    saveClientInformation: (value) => {
      metadata = value;
    },
    tokens: () => tokens,
    saveTokens: (value) => {
      tokens = value;
    },
    saveCodeVerifier: (value) => {
      verifier = value;
    },
    codeVerifier: () => verifier,
    redirectToAuthorization: (url) => {
      authorizationUrl = url;
    },
  };
  const makeTransport = () =>
    new StreamableHTTPClientTransport(new URL(server), {
      authProvider: provider,
      fetch: fetcher,
    });
  const transport = makeTransport();
  const client = new Client({
    name: "tabhoard-reference-cli",
    version: "1.0.0",
  });
  try {
    await client.connect(transport);
  } catch (error) {
    if (!(error instanceof UnauthorizedError) || !authorizationUrl) throw error;
    const callbacks = new URL(await authorize(authorizationUrl)).searchParams;
    const code = callbacks.get("code");
    if (!code || callbacks.get("state") !== state)
      throw new Error("The OAuth response was invalid.");
    await transport.finishAuth(code);
    await client.close();
    await client.connect(makeTransport());
  }
  return client;
}
