import { createSafeFetch } from "@atproto-labs/fetch-node";

// OAuth Client ID Metadata Documents: an HTTPS URL is the client_id, and the JSON at that URL
// describes the client. Tabhoard hosts the Muse document itself and serves it without a fetch.
export const MUSE_PATH = "/.well-known/muse-client.json";
export const MUSE_REDIRECT = "https://agent.meta.ai/api/hatch/oauth/callback";

const MAX_BYTES = 5 * 1024;
const TIMEOUT = 5000;
const CACHE_TTL = 5 * 60_000;
const FAILURE_TTL = 60_000;
const CACHE_SIZE = 200;

export function museClient(origin) {
  return {
    client_id: new URL(MUSE_PATH, origin).href,
    client_name: "Muse for Tabhoard",
    grant_types: ["authorization_code", "refresh_token"],
    redirect_uris: [MUSE_REDIRECT],
    response_types: ["code"],
    scope: "saves",
    token_endpoint_auth_method: "none",
  };
}

export function isUrlClientId(id) {
  return typeof id === "string" && id.startsWith("https://");
}

function validClientIdUrl(id, origin) {
  if (id.length > 2048) return;
  let url;
  try {
    url = new URL(id);
  } catch {
    return;
  }
  if (
    url.href !== id ||
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password ||
    url.hash ||
    url.pathname === "/" ||
    /\/\.\.?(\/|$)/.test(url.pathname) ||
    // Never fetch ourselves; our own documents are served from memory.
    url.origin === new URL(origin).origin
  )
    return;
  return url;
}

function validRedirect(uri) {
  if (typeof uri !== "string" || uri.length > 2048) return false;
  try {
    const url = new URL(uri);
    return (
      url.href === uri &&
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.hash
    );
  } catch {
    return false;
  }
}

export function parseClientDocument(doc, id) {
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return;
  const { client_id, client_name, redirect_uris, token_endpoint_auth_method } =
    doc;
  if (client_id !== id) return;
  if (
    !Array.isArray(redirect_uris) ||
    redirect_uris.length === 0 ||
    redirect_uris.length > 10 ||
    !redirect_uris.every(validRedirect)
  )
    return;
  // Public clients only: the document can't carry a secret.
  if ((token_endpoint_auth_method ?? "none") !== "none") return;
  if ("client_secret" in doc || "client_secret_expires_at" in doc) return;
  if (client_name !== undefined && typeof client_name !== "string") return;
  for (const [key, allowed] of [
    ["grant_types", ["authorization_code", "refresh_token"]],
    ["response_types", ["code"]],
  ])
    if (
      doc[key] !== undefined &&
      !(
        Array.isArray(doc[key]) &&
        doc[key].every((value) => allowed.includes(value))
      )
    )
      return;
  return {
    client_id,
    client_name: client_name?.slice(0, 100),
    redirect_uris: [...redirect_uris],
    token_endpoint_auth_method: "none",
  };
}

export function createClientMetadataResolver(
  origin,
  {
    fetch = createSafeFetch({
      allowImplicitRedirect: false,
      timeout: TIMEOUT,
      responseMaxSize: MAX_BYTES,
    }),
    now = Date.now,
  } = {},
) {
  const muse = museClient(origin);
  const cache = new Map();

  async function load(url) {
    const response = await fetch(url, {
      redirect: "error",
      headers: { Accept: "application/json" },
    });
    if (response.status !== 200) return;
    if (
      !/^application\/json\b/i.test(response.headers.get("content-type") ?? "")
    )
      return;
    const text = await response.text();
    if (Buffer.byteLength(text) > MAX_BYTES) return;
    return parseClientDocument(JSON.parse(text), url.href);
  }

  return async function resolve(id) {
    if (id === muse.client_id) return { ...muse };
    const url = validClientIdUrl(id, origin);
    if (!url) return;
    const hit = cache.get(id);
    if (hit && hit.expires > now()) return hit.client && { ...hit.client };
    let client;
    try {
      client = await load(url);
    } catch {
      // Network, size, timeout, redirect and parse failures all mean "unknown client".
    }
    cache.delete(id);
    if (cache.size >= CACHE_SIZE) cache.delete(cache.keys().next().value);
    cache.set(id, {
      client,
      expires: now() + (client ? CACHE_TTL : FAILURE_TTL),
    });
    return client && { ...client };
  };
}
