import { createSafeFetch } from "@atproto-labs/fetch-node";
import { getHandle, getPdsEndpoint } from "@atproto/common-web";
import { IdResolver } from "@atproto/identity";
import { NodeOAuthClient } from "@atproto/oauth-client-node";
import { isValidDid, isValidHandle } from "@atproto/syntax";
import { BOOK, CARD, COLLECTION, COLLECTION_LINK } from "./native.js";
import { expiringStore } from "./store.js";

const writeScopes = [CARD, BOOK, COLLECTION, COLLECTION_LINK].map(
  (collection) => "repo:" + collection + "?action=create",
);
const scope = ["atproto", ...writeScopes].join(" ");

export function requireSaveScopes(grantedScope) {
  const granted = new Set(grantedScope.split(/\s+/));
  if (!["atproto", ...writeScopes].every((required) => granted.has(required))) {
    throw new Error(
      "Approve create access for Tabhoard saves and its Semble collection to connect.",
    );
  }
}

const safeFetch = createSafeFetch({
  allowImplicitRedirect: true,
  timeout: 12000,
  // A listRecords page holds at most 100 records; 1 MB leaves room for long reviews.
  responseMaxSize: 1024 * 1024,
});

const oauthFetch = createSafeFetch({
  allowImplicitRedirect: true,
  timeout: 12000,
  responseMaxSize: 64 * 1024,
});

export async function xrpc(fetcher, method, { params, body, signal } = {}) {
  const query = new URLSearchParams(
    Object.entries(params ?? {}).filter(([, value]) => value != null),
  );
  let response;
  try {
    response = await fetcher(
      "/xrpc/" + method + (query.size ? "?" + query : ""),
      {
        redirect: "error",
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(15000)])
          : AbortSignal.timeout(15000),
        ...(body && {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
      },
    );
  } catch (cause) {
    throw Object.assign(
      new Error("Could not reach the upstream service.", { cause }),
      { retryable: true },
    );
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    throw Object.assign(
      new Error("Upstream request failed (" + response.status + ")."),
      {
        code: data?.error,
        retryable: response.status >= 500 || response.ok,
      },
    );
  }
  return data;
}

async function blueskyProfile(did) {
  try {
    const profile = await xrpc(
      (path, init) =>
        oauthFetch(new URL(path, "https://public.api.bsky.app"), {
          ...init,
          signal: AbortSignal.timeout(2500),
        }),
      "app.bsky.actor.getProfile",
      { params: { actor: did } },
    );
    if (profile.did !== did) return;
    const displayName =
      typeof profile.displayName === "string"
        ? profile.displayName.trim()
        : undefined;
    const avatar =
      typeof profile.avatar === "string" &&
      URL.canParse(profile.avatar) &&
      new URL(profile.avatar).origin === "https://cdn.bsky.app"
        ? profile.avatar
        : undefined;
    return { displayName, avatar };
  } catch {
    // A hoard still works for accounts without a Bluesky profile.
  }
}

export function repoClient({ did, publicFetch, writeFetch }) {
  return {
    read: (method, params, signal) =>
      xrpc(publicFetch, method, {
        signal,
        params: {
          ...params,
          ...(method === "com.atproto.sync.getLatestCommit"
            ? { did }
            : { repo: did }),
        },
      }),
    create: (record) =>
      xrpc(writeFetch, "com.atproto.repo.createRecord", {
        body: { ...record, repo: did },
      }),
  };
}

export function createAtproto(
  origin,
  {
    catalogOrigin = "https://bookhive.buzz",
    key,
    store = (_name, ttl) => expiringStore(ttl),
  } = {},
) {
  const resolver = new IdResolver({ fetch: oauthFetch });
  const callbackUrl = origin + "/oauth/atproto";
  const local = origin.startsWith("http:");
  const clientMetadata = {
    client_id: local
      ? "http://localhost?" +
        new URLSearchParams({ redirect_uri: callbackUrl, scope })
      : origin + "/oauth-client-metadata.json",
    ...(local ? {} : { client_name: "Tabhoard", client_uri: origin }),
    redirect_uris: [callbackUrl],
    application_type: local ? "native" : "web",
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    ...(key
      ? {
          token_endpoint_auth_method: "private_key_jwt",
          token_endpoint_auth_signing_alg: "ES256",
          jwks_uri: origin + "/oauth/jwks.json",
        }
      : { token_endpoint_auth_method: "none" }),
    dpop_bound_access_tokens: true,
    scope,
  };
  const state = store("pds-state", 10 * 60_000);
  const sessions = store("pds-sessions", 100 * 86400_000);
  const locks = new Map();
  const oauth = new NodeOAuthClient({
    clientMetadata,
    ...(key && { keyset: [key] }),
    fetch: oauthFetch,
    stateStore: state,
    sessionStore: sessions,
    async requestLock(key, fn) {
      const next = (locks.get(key) ?? Promise.resolve())
        .catch(() => {})
        .then(fn);
      locks.set(key, next);
      try {
        return await next;
      } finally {
        if (locks.get(key) === next) locks.delete(key);
      }
    },
  });

  async function identity(actor) {
    const handle = actor.toLowerCase();
    const byDid = isValidDid(actor);
    const did = byDid
      ? actor
      : isValidHandle(handle)
        ? await resolver.handle.resolve(handle)
        : null;
    if (!did) return;
    const doc = await resolver.did.resolve(did);
    if (!doc) return;
    const claimedHandle = getHandle(doc);
    if (!byDid && claimedHandle !== handle) return;
    const pds = getPdsEndpoint(doc);
    if (!pds) return;
    return {
      did,
      handle:
        !byDid ||
        (claimedHandle &&
          isValidHandle(claimedHandle) &&
          (await resolver.handle.resolve(claimedHandle).catch(() => null)) ===
            did)
          ? claimedHandle
          : undefined,
      publicFetch: (path, init) => safeFetch(new URL(path, pds), init),
    };
  }

  async function confirm(session) {
    const info = await session.getTokenInfo();
    requireSaveScopes(info.scope);
    return info;
  }

  return {
    clientMetadata: oauth.clientMetadata,
    ...(key && { jwks: oauth.jwks }),
    authorize: (actor, state) => {
      if (!isValidDid(actor) && !isValidHandle(actor))
        throw new Error("Enter an AT Protocol handle or DID.");
      return oauth.authorize(actor, {
        scope,
        state,
        signal: AbortSignal.timeout(15000),
      });
    },
    async callback(params, acceptsState) {
      // Validate the browser binding before exchanging the upstream code.
      const saved = await state.get(params.get("state"));
      if (!saved || !(await acceptsState(saved.appState)))
        throw new Error("Sign-in expired. Start again.");
      const { session, state: appState } = await oauth.callback(params);
      await confirm(session);
      return { did: session.did, state: appState };
    },
    async publicRepo(actor) {
      const account = await identity(actor);
      return (
        account && {
          did: account.did,
          handle: account.handle,
          repo: repoClient(account),
        }
      );
    },
    publicProfile: blueskyProfile,
    async agentRepo(did) {
      const session = await oauth.restore(did);
      // Use the session's current audience for both the CAS scan and write.
      const { aud } = await confirm(session);
      return repoClient({
        did,
        publicFetch: (path, init) => safeFetch(new URL(path, aud), init),
        writeFetch: session.fetchHandler.bind(session),
      });
    },
    search: (params) =>
      xrpc(
        (path, init) => safeFetch(new URL(path, catalogOrigin), init),
        "buzz.bookhive.searchBooks",
        { params },
      ),
  };
}
