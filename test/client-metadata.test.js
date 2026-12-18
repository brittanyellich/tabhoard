import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import {
  createClientMetadataResolver,
  MUSE_REDIRECT,
} from "../src/client-metadata.js";
import { startFixture } from "./fixture.js";

const ORIGIN = "https://tabhoard.at";
const ID = "https://client.example/oauth/client.json";
const MUSE_JSON =
  '{"client_id":"https://tabhoard.at/.well-known/muse-client.json","client_name":"Muse for Tabhoard","grant_types":["authorization_code","refresh_token"],"redirect_uris":["https://agent.meta.ai/api/hatch/oauth/callback"],"response_types":["code"],"scope":"saves","token_endpoint_auth_method":"none"}';

function documentFetch(body, init = {}) {
  const calls = [];
  const fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    return new Response(
      typeof body === "string" ? body : JSON.stringify(body),
      {
        status: init.status ?? 200,
        headers: { "content-type": init.type ?? "application/json" },
      },
    );
  };
  return { fetch, calls };
}

const doc = (extra = {}) => ({
  client_id: ID,
  client_name: "Example Agent",
  redirect_uris: ["https://client.example/callback"],
  token_endpoint_auth_method: "none",
  ...extra,
});

test("resolves a valid document without redirects and caches it", async () => {
  const { fetch, calls } = documentFetch(doc());
  let now = 0;
  const resolve = createClientMetadataResolver(ORIGIN, {
    fetch,
    now: () => now,
  });
  const client = await resolve(ID);
  assert.deepEqual(client, {
    client_id: ID,
    client_name: "Example Agent",
    redirect_uris: ["https://client.example/callback"],
    token_endpoint_auth_method: "none",
  });
  assert.equal(calls[0].url, ID);
  assert.equal(calls[0].options.redirect, "error");
  await resolve(ID);
  assert.equal(calls.length, 1, "cached");
  now = 5 * 60_000 + 1;
  await resolve(ID);
  assert.equal(calls.length, 2, "cache expires");
});

test("rejects documents that don't match or aren't public clients", async () => {
  for (const [name, body, init] of [
    ["client_id mismatch", doc({ client_id: ID + "?x" })],
    ["http redirect", doc({ redirect_uris: ["http://client.example/cb"] })],
    ["loopback http redirect", doc({ redirect_uris: ["http://127.0.0.1/cb"] })],
    ["no redirects", doc({ redirect_uris: [] })],
    ["secret", doc({ client_secret: "s" })],
    ["confidential", doc({ token_endpoint_auth_method: "client_secret_post" })],
    ["grant", doc({ grant_types: ["client_credentials"] })],
    ["array", [doc()]],
    ["not json", "{", {}],
    ["wrong type", doc(), { type: "text/html" }],
    ["redirect status", doc(), { status: 302 }],
    ["not found", doc(), { status: 404 }],
    ["too big", doc({ client_name: "x".repeat(6000) })],
  ]) {
    const { fetch } = documentFetch(body, init);
    const resolve = createClientMetadataResolver(ORIGIN, { fetch });
    assert.equal(await resolve(ID), undefined, name);
  }
});

test("failures are cached briefly", async () => {
  const { fetch, calls } = documentFetch("nope", { status: 500 });
  let now = 0;
  const resolve = createClientMetadataResolver(ORIGIN, {
    fetch,
    now: () => now,
  });
  await resolve(ID);
  await resolve(ID);
  assert.equal(calls.length, 1);
  now = 60_001;
  await resolve(ID);
  assert.equal(calls.length, 2);
});

test("refuses unsafe client_id URLs before fetching", async () => {
  const { fetch, calls } = documentFetch(doc());
  const resolve = createClientMetadataResolver(ORIGIN, { fetch });
  for (const id of [
    "http://client.example/client.json",
    "https://client.example/",
    "https://client.example:8443/client.json",
    "https://user@client.example/client.json",
    "https://client.example/client.json#x",
    "https://client.example/a/../client.json",
    "https://tabhoard.at/other.json",
    "https://" + "a".repeat(2050) + ".example/c",
  ])
    assert.equal(await resolve(id), undefined, id);
  assert.equal(calls.length, 0);
});

test("the default fetcher refuses loopback and private addresses", async () => {
  const resolve = createClientMetadataResolver(ORIGIN);
  for (const id of [
    "https://127.0.0.1/client.json",
    "https://10.0.0.1/client.json",
    "https://[::1]/client.json",
    "https://localhost/client.json",
  ])
    assert.equal(await resolve(id), undefined, id);
});

test("the Muse document is served locally and never fetched", async () => {
  const { fetch, calls } = documentFetch(doc());
  const resolve = createClientMetadataResolver(ORIGIN, { fetch });
  assert.equal(
    JSON.stringify(await resolve(JSON.parse(MUSE_JSON).client_id)),
    MUSE_JSON,
  );
  assert.equal(calls.length, 0);
});

async function authorize(origin, clientId, redirectUri) {
  const challenge = createHash("sha256")
    .update("v".repeat(43))
    .digest("base64url");
  const url = new URL("/authorize", origin);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    code_challenge: challenge,
    code_challenge_method: "S256",
    scope: "saves",
    resource: origin + "/mcp",
  });
  return fetch(url, { redirect: "manual" });
}

test("served Muse document, metadata flag, consent page and exact redirect matching", async (t) => {
  const { fetch: docFetch } = documentFetch(doc());
  const fixture = await startFixture({
    resolveClient: createClientMetadataResolver("http://127.0.0.1", {
      fetch: docFetch,
    }),
  });
  t.after(() => fixture.stop());
  const { origin } = fixture;
  const museId = origin + "/.well-known/muse-client.json";

  const served = await fetch(museId);
  assert.equal(served.status, 200);
  assert.match(served.headers.get("content-type"), /^application\/json/);
  assert.equal(
    await served.text(),
    MUSE_JSON.replaceAll("https://tabhoard.at", origin),
  );

  const metadata = await (
    await fetch(origin + "/.well-known/oauth-authorization-server")
  ).json();
  assert.equal(metadata.client_id_metadata_document_supported, true);
  assert.equal(metadata.registration_endpoint, origin + "/register");

  assert.equal(
    (await authorize(origin, ID, "https://client.example/callback")).status,
    303,
  );
  assert.equal(
    (await authorize(origin, ID, "https://client.example/callback/")).status,
    400,
  );
  assert.equal(
    (await authorize(origin, ID + "?other", "https://client.example/callback"))
      .status,
    400,
  );

  assert.equal(
    (await authorize(origin, museId, MUSE_REDIRECT + "x")).status,
    400,
  );
  const auth = await authorize(origin, museId, MUSE_REDIRECT);
  assert.equal(auth.status, 303);
  const cookie = auth.headers.get("set-cookie").split(";")[0];
  const page = await (
    await fetch(new URL(auth.headers.get("location"), origin), {
      headers: { Cookie: cookie },
    })
  ).text();
  assert.match(page, /Muse for Tabhoard/);
  assert.match(page, /not verified/);
  assert.match(page, /<strong>agent\.meta\.ai<\/strong>/);
});
