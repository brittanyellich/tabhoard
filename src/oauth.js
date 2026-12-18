import express from "express";
import {
  InvalidClientMetadataError,
  InvalidGrantError,
  InvalidTargetError,
  InvalidTokenError,
} from "@modelcontextprotocol/sdk/server/auth/errors.js";
import {
  createOAuthMetadata,
  mcpAuthRouter,
} from "@modelcontextprotocol/sdk/server/auth/router.js";
import {
  createClientMetadataResolver,
  isUrlClientId,
  MUSE_PATH,
  museClient,
} from "./client-metadata.js";
import { expiringStore, nonce } from "./store.js";
import { connectPage, connectionStatus } from "./view.js";

export const MCP_SCOPE = "saves";
const CODE_TTL = 120_000;
const CONNECT_TTL = 10 * 60_000;
const ACCESS_TTL = 900;
const GRANT_TTL = 45 * 86400_000;
const REGISTRATION_TTL = 90 * 86400_000;

export function installOAuth(
  app,
  origin,
  atproto,
  store = (_name, ttl) => expiringStore(ttl),
  connectLimit = [],
  resolveClient = createClientMetadataResolver(origin),
) {
  const resource = new URL("/mcp", origin);
  const clients = store("clients", REGISTRATION_TTL);
  const pending = store("pending", CONNECT_TTL);
  const codes = store("codes", CODE_TTL);
  const access = store("access", ACCESS_TTL * 1000);
  const refresh = store("refresh", GRANT_TTL);
  const secure = resource.protocol === "https:";

  function verifyResource(target) {
    if (target && target.href !== resource.href)
      throw new InvalidTargetError("Unknown resource.");
  }

  function verifyScopes(scopes) {
    if (scopes?.some((scope) => scope !== MCP_SCOPE))
      throw new InvalidGrantError("Unsupported scope.");
  }

  async function issue(grant) {
    const expiresIn = Math.min(
      ACCESS_TTL,
      Math.floor((grant.expires - Date.now()) / 1000),
    );
    if (expiresIn <= 0) throw new InvalidGrantError("Connection expired.");
    const accessToken = nonce();
    const refreshToken = nonce();
    await refresh.set(refreshToken, grant);
    await access.set(accessToken, {
      clientId: grant.clientId,
      scopes: [MCP_SCOPE],
      expiresAt: Math.floor(Date.now() / 1000) + expiresIn,
      extra: { did: grant.did },
    });
    return {
      token_type: "Bearer",
      access_token: accessToken,
      expires_in: expiresIn,
      refresh_token: refreshToken,
      scope: MCP_SCOPE,
    };
  }

  async function getGrant(store, token, client) {
    const grant = await store.get(token);
    if (grant?.clientId !== client.client_id)
      throw new InvalidGrantError("Invalid or expired grant.");
    return grant;
  }

  const muse = museClient(origin);
  const metadataClient = (id) => id === muse.client_id || isUrlClientId(id);

  const provider = {
    clientsStore: {
      getClient: (id) =>
        id === muse.client_id
          ? { ...muse }
          : isUrlClientId(id)
            ? resolveClient(id)
            : clients.get(id),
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
        if (
          !validRedirects ||
          !["none", "client_secret_post"].includes(
            metadata.token_endpoint_auth_method,
          )
        ) {
          throw new InvalidClientMetadataError(
            "Use PKCE with HTTPS or loopback redirect URLs.",
          );
        }
        const client = { ...metadata, client_id: nonce() };
        await clients.set(client.client_id, client);
        return client;
      },
    },
    async authorize(client, params, res) {
      verifyResource(params.resource);
      verifyScopes(params.scopes);
      if (!metadataClient(client.client_id))
        await clients.set(client.client_id, client);
      const transaction = nonce();
      const browser = nonce();
      await pending.set(transaction, {
        clientId: client.client_id,
        clientName:
          typeof client.client_name === "string"
            ? client.client_name.slice(0, 100)
            : "",
        params,
        browser,
      });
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
      return (await getGrant(codes, code, client)).params.codeChallenge;
    },
    async exchangeAuthorizationCode(
      client,
      code,
      _verifier,
      redirectUri,
      target,
    ) {
      verifyResource(target);
      const grant = await getGrant(codes, code, client);
      if (grant.params.redirectUri !== redirectUri)
        throw new InvalidGrantError("Redirect mismatch.");
      if (!(await codes.take(code)))
        throw new InvalidGrantError("Code already used.");
      return issue({
        did: grant.did,
        clientId: grant.clientId,
        expires: Date.now() + GRANT_TTL,
      });
    },
    async exchangeRefreshToken(client, token, scopes, target) {
      verifyResource(target);
      verifyScopes(scopes);
      const grant = await getGrant(refresh, token, client);
      if (grant.expires <= Date.now())
        throw new InvalidGrantError("Connection expired.");
      if (!(await refresh.take(token)))
        throw new InvalidGrantError("Refresh token already used.");
      return issue(grant);
    },
    async verifyAccessToken(token) {
      const grant = await access.get(token);
      if (!grant) throw new InvalidTokenError("Invalid or expired MCP token.");
      return { ...grant, token, resource };
    },
  };

  const authOptions = {
    provider,
    issuerUrl: new URL(origin),
    resourceServerUrl: resource,
    scopesSupported: [MCP_SCOPE],
    resourceName: "Tabhoard",
    serviceDocumentationUrl: new URL(origin),
  };
  const authMetadata = {
    ...createOAuthMetadata(authOptions),
    client_id_metadata_document_supported: true,
  };
  app.get("/.well-known/oauth-authorization-server", (_req, res) =>
    res.set("Access-Control-Allow-Origin", "*").json(authMetadata),
  );
  app.get(MUSE_PATH, (_req, res) =>
    res
      .set({
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "public, max-age=300",
      })
      .json(muse),
  );
  app.use(mcpAuthRouter(authOptions));

  // Some clients probe the root path before the path-suffixed RFC 9728 URL.
  app.get("/.well-known/oauth-protected-resource", (_req, res) =>
    res.json({
      resource: resource.href,
      authorization_servers: [new URL(origin).href],
      scopes_supported: [MCP_SCOPE],
      resource_name: "Tabhoard",
      resource_documentation: new URL(origin).href,
    }),
  );

  app.use("/oauth", (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  function requester(grant) {
    const redirect = new URL(grant.params.redirectUri);
    return { name: grant.clientName, redirectHost: redirect.host };
  }

  async function browserGrant(req, transaction) {
    if (typeof transaction !== "string" || !/^[\w-]{43}$/.test(transaction))
      return;
    const browser = req.headers.cookie?.match(
      /(?:^|;\s*)save_connect=([\w-]+)/,
    )?.[1];
    const grant = await pending.get(transaction);
    return grant && browser === grant.browser ? grant : undefined;
  }

  app.get("/oauth/connect", async (req, res) => {
    const transaction = req.query.transaction;
    const grant = await browserGrant(req, transaction);
    if (!grant) return res.status(400).send(connectionStatus());
    // Keep the same-origin form's Origin header available for the CSRF check.
    res
      .set("Referrer-Policy", "same-origin")
      .send(connectPage(transaction, requester(grant)));
  });

  app.post(
    "/oauth/connect",
    connectLimit,
    express.urlencoded({ extended: false, limit: "4kb" }),
    async (req, res) => {
      const { transaction, actor } = req.body ?? {};
      const grant = await browserGrant(req, transaction);
      if (!grant || typeof actor !== "string" || actor.length > 256) {
        return res.status(400).send(connectionStatus());
      }
      if (req.get("Origin") !== origin) return res.sendStatus(403);
      const cleaned = actor.trim().replace(/^@/, "");
      try {
        const url = await atproto.authorize(cleaned, transaction);
        res.redirect(303, url.href);
      } catch {
        res
          .status(400)
          .set("Referrer-Policy", "same-origin")
          .send(
            connectPage(
              transaction,
              requester(grant),
              actor,
              "We couldn’t start sign-in for that Atmosphere account. Check the spelling and try again.",
            ),
          );
      }
    },
  );

  app.get("/oauth/atproto", async (req, res) => {
    const params = new URL(req.originalUrl, origin).searchParams;
    const { did, state } = await atproto.callback(params, async (transaction) =>
      Boolean(await browserGrant(req, transaction)),
    );
    const grant = await browserGrant(req, state);
    if (!grant) return res.status(400).send(connectionStatus());
    if (!(await pending.take(state)))
      return res.status(400).send(connectionStatus());
    const code = nonce();
    await codes.set(code, { ...grant, did });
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

  if (atproto.jwks)
    app.get("/oauth/jwks.json", (_req, res) => res.json(atproto.jwks));
  app.get("/oauth-client-metadata.json", (_req, res) =>
    res.json(atproto.clientMetadata),
  );
  return { provider, resource };
}
