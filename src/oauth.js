import express from "express";
import {
  InvalidClientMetadataError,
  InvalidGrantError,
  InvalidTargetError,
  InvalidTokenError,
} from "@modelcontextprotocol/sdk/server/auth/errors.js";
import { mcpAuthRouter } from "@modelcontextprotocol/sdk/server/auth/router.js";
import { expiringStore, nonce } from "./store.js";
import { escapeHtml, layout } from "./view.js";

export const MCP_SCOPE = "saves";
const CODE_TTL = 120_000;
const CONNECT_TTL = 10 * 60_000;
const ACCESS_TTL = 3600;
const GRANT_TTL = 30 * 86400_000;

export function installOAuth(app, origin, atproto) {
  const resource = new URL("/mcp", origin);
  const clients = expiringStore(GRANT_TTL);
  const pending = expiringStore(CONNECT_TTL);
  const codes = expiringStore(CODE_TTL);
  const access = expiringStore(ACCESS_TTL * 1000);
  const refresh = expiringStore(GRANT_TTL);
  const secure = resource.protocol === "https:";

  function verifyResource(target) {
    if (target && target.href !== resource.href)
      throw new InvalidTargetError("Unknown resource.");
  }

  function verifyScopes(scopes) {
    if (scopes?.some((scope) => scope !== MCP_SCOPE))
      throw new InvalidGrantError("Unsupported scope.");
  }

  function issue(grant) {
    const accessToken = nonce();
    const refreshToken = nonce();
    refresh.set(refreshToken, grant);
    access.set(accessToken, {
      token: accessToken,
      clientId: grant.clientId,
      scopes: [MCP_SCOPE],
      resource,
      expiresAt: Math.floor(Date.now() / 1000) + ACCESS_TTL,
      extra: { did: grant.did },
    });
    return {
      token_type: "Bearer",
      access_token: accessToken,
      expires_in: ACCESS_TTL,
      refresh_token: refreshToken,
      scope: MCP_SCOPE,
    };
  }

  function getGrant(store, token, client) {
    const grant = store.get(token);
    if (grant?.clientId !== client.client_id)
      throw new InvalidGrantError("Invalid or expired grant.");
    return grant;
  }

  const provider = {
    clientsStore: {
      getClient: clients.get,
      async registerClient(metadata) {
        const validRedirects = metadata.redirect_uris.every((uri) => {
          const url = new URL(uri);
          const loopback = ["127.0.0.1", "[::1]", "localhost"].includes(
            url.hostname,
          );
          return (
            !url.username &&
            !url.password &&
            !url.hash &&
            (url.protocol === "https:" ||
              (url.protocol === "http:" && loopback))
          );
        });
        if (!validRedirects || metadata.token_endpoint_auth_method !== "none") {
          throw new InvalidClientMetadataError(
            "Use a public PKCE client with HTTPS or loopback redirect URLs.",
          );
        }
        const client = { ...metadata, client_id: nonce() };
        clients.set(client.client_id, client);
        return client;
      },
    },
    async authorize(client, params, res) {
      verifyResource(params.resource);
      verifyScopes(params.scopes);
      const transaction = nonce();
      const browser = nonce();
      pending.set(transaction, { clientId: client.client_id, params, browser });
      res.cookie("save_connect", browser, {
        httpOnly: true,
        secure,
        sameSite: "lax",
        maxAge: CONNECT_TTL,
        path: "/oauth",
      });
      res.redirect(303, "/oauth/connect?transaction=" + transaction);
    },
    async challengeForAuthorizationCode(client, code) {
      return getGrant(codes, code, client).params.codeChallenge;
    },
    async exchangeAuthorizationCode(
      client,
      code,
      _verifier,
      redirectUri,
      target,
    ) {
      verifyResource(target);
      const grant = getGrant(codes, code, client);
      if (grant.params.redirectUri !== redirectUri)
        throw new InvalidGrantError("Redirect mismatch.");
      codes.del(code);
      return issue(grant);
    },
    async exchangeRefreshToken(client, token, scopes, target) {
      verifyResource(target);
      verifyScopes(scopes);
      const grant = getGrant(refresh, token, client);
      if (grant.expires <= Date.now())
        throw new InvalidGrantError("Connection expired.");
      refresh.del(token);
      return issue(grant);
    },
    async verifyAccessToken(token) {
      const grant = access.get(token);
      if (!grant) throw new InvalidTokenError("Invalid or expired MCP token.");
      return grant;
    },
  };

  app.use(
    mcpAuthRouter({
      provider,
      issuerUrl: new URL(origin),
      resourceServerUrl: resource,
      scopesSupported: [MCP_SCOPE],
      resourceName: "Tabhoard",
      serviceDocumentationUrl: new URL(origin),
    }),
  );

  app.use("/oauth", (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  function browserGrant(req, transaction) {
    const browser = req.headers.cookie?.match(
      /(?:^|;\s*)save_connect=([\w-]+)/,
    )?.[1];
    const grant = pending.get(transaction);
    return grant && browser === grant.browser ? grant : undefined;
  }

  app.get("/oauth/connect", (req, res) => {
    const transaction = req.query.transaction;
    if (!browserGrant(req, transaction))
      return res.status(400).send("Start again from your MCP client.");
    res.send(
      layout(
        "Connect your account",
        `
      <h1>Connect your account</h1>
      <p>Allow your agent to save public links and books to your AT Protocol account and list your saves.</p>
      <form method="post" action="/oauth/connect">
        <input name="transaction" type="hidden" value="${escapeHtml(transaction)}">
        <label>AT Protocol handle or DID <input name="actor" required maxlength="256" autocomplete="username"></label>
        <button>Continue</button>
      </form>`,
      ),
    );
  });

  app.post(
    "/oauth/connect",
    express.urlencoded({ extended: false, limit: "4kb" }),
    async (req, res) => {
      const { transaction, actor } = req.body;
      if (
        !browserGrant(req, transaction) ||
        typeof actor !== "string" ||
        actor.length > 256
      ) {
        return res.status(400).send("Start again from your MCP client.");
      }
      if (req.get("Origin") !== origin) return res.sendStatus(403);
      const url = await atproto.authorize(actor.trim(), transaction);
      res.redirect(303, url.href);
    },
  );

  app.get("/oauth/atproto", async (req, res) => {
    const params = new URL(req.originalUrl, origin).searchParams;
    const { did, state } = await atproto.callback(params, (transaction) =>
      Boolean(browserGrant(req, transaction)),
    );
    const grant = browserGrant(req, state);
    if (!grant)
      return res.status(400).send("Start again from your MCP client.");
    pending.del(state);
    const code = nonce();
    codes.set(code, { ...grant, did, expires: Date.now() + GRANT_TTL });
    const redirect = new URL(grant.params.redirectUri);
    redirect.searchParams.set("code", code);
    if (grant.params.state !== undefined)
      redirect.searchParams.set("state", grant.params.state);
    res.clearCookie("save_connect", {
      path: "/oauth",
      secure,
      sameSite: "lax",
      httpOnly: true,
    });
    res.redirect(303, redirect.href);
  });

  app.get("/oauth-client-metadata.json", (_req, res) =>
    res.json(atproto.clientMetadata),
  );
  return { provider, resource };
}
