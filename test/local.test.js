import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { JoseKey } from "@atproto/jwk-jose";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Lexicons } from "@atproto/lexicon";
import { createAtproto, requireSaveScopes } from "../src/atproto.js";
import { connectPage } from "../src/view.js";
import {
  BOOK,
  listSaves,
  CARD,
  COLLECTION,
  COLLECTION_LINK,
  WANT,
  listRecords,
  normalizeUrl,
  saveUrl,
  saveUrlToCollection,
} from "../src/native.js";
import { MCP_INSTRUCTIONS, concurrencyLimit } from "../src/app.js";
import { connectClient } from "../scripts/client.js";
import { appProfile } from "../scripts/profile.js";
import {
  ARTICLE,
  DID,
  EARTHSEA,
  EXTERNAL,
  HANDLE,
  REVIEWED,
  bookRecord,
  cardRecord,
  startFixture,
} from "./fixture.js";

async function connect(fixture, captureTokens) {
  const { origin } = fixture;
  let tokenRequest;
  const client = await connectClient(
    origin + "/mcp",
    "http://127.0.0.1:32123/callback",
    async (authUrl) => {
      const auth = await fetch(authUrl, { redirect: "manual" });
      assert.equal(auth.status, 303);
      const cookie = auth.headers.get("set-cookie").split(";")[0];
      const connectUrl = new URL(auth.headers.get("location"), authUrl);
      const rejected = await fetch(connectUrl);
      assert.equal(rejected.status, 400);
      const consent = await fetch(connectUrl, { headers: { Cookie: cookie } });
      const consentHtml = await consent.text();
      assert.match(consentHtml, /save public links and books/);
      assert.match(consentHtml, /Tabhoard Reference CLI/);
      assert.match(consentHtml, /not verified/);
      assert.match(consentHtml, /<strong>127\.0\.0\.1:32123<\/strong>/);
      assert.match(consentHtml, /Approve and continue/);
      const invalid = await fetch(connectUrl.origin + "/oauth/connect", {
        method: "POST",
        headers: { Cookie: cookie, Origin: origin },
        body: new URLSearchParams({
          transaction: connectUrl.searchParams.get("transaction"),
          actor: "unknown.example",
        }),
      });
      assert.equal(invalid.status, 400);
      assert.match(await invalid.text(), /aria-invalid="true"/);
      const form = await fetch(connectUrl.origin + "/oauth/connect", {
        method: "POST",
        redirect: "manual",
        headers: { Cookie: cookie, Origin: origin },
        body: new URLSearchParams({
          transaction: connectUrl.searchParams.get("transaction"),
          actor: HANDLE,
        }),
      });
      assert.equal(form.status, 303);
      const callbackUrl = form.headers.get("location");
      assert.equal(
        (await fetch(callbackUrl, { redirect: "manual" })).status,
        400,
      );
      const response = await fetch(callbackUrl, {
        redirect: "manual",
        headers: { Cookie: cookie },
      });
      assert.equal(response.status, 303);
      return response.headers.get("location");
    },
    async (url, options) => {
      if (new URL(url).pathname === "/token" && options?.method === "POST") {
        tokenRequest = [url, options];
        const modified = new URLSearchParams(options.body);
        modified.set("code_verifier", "A".repeat(43));
        const wrongVerifier = await fetch(url, { ...options, body: modified });
        assert.equal(wrongVerifier.status, 400);
        assert.equal((await wrongVerifier.json()).error, "invalid_grant");
      }
      const response = await fetch(url, options);
      if (captureTokens && tokenRequest?.[0] === url && response.ok) {
        captureTokens(
          await response.clone().json(),
          new URLSearchParams(options.body).get("client_id"),
        );
      }
      return response;
    },
  );
  assert.ok(tokenRequest);
  assert.equal(
    (await fetch(...tokenRequest)).status,
    400,
    "authorization code is single-use",
  );
  return client;
}

test("SDK MCP OAuth, native PDS records, retries, existing CID and signed-out combined page", async (t) => {
  const fixture = await startFixture();
  t.after(() => fixture.stop());
  const { origin, nativeCreate, repo } = fixture;
  const unauthorized = await fetch(origin + "/mcp");
  assert.equal(unauthorized.status, 401);
  assert.match(
    unauthorized.headers.get("www-authenticate"),
    /oauth-protected-resource\/mcp/,
  );
  assert.equal(
    (
      await fetch(origin + "/mcp", {
        headers: { Authorization: "Bearer wrong" },
      })
    ).status,
    401,
  );
  const discovery = await (
    await fetch(origin + "/.well-known/oauth-protected-resource/mcp")
  ).json();
  assert.equal(discovery.resource, origin + "/mcp");
  assert.deepEqual(discovery.scopes_supported, ["saves"]);

  const empty = await fetch(origin + "/u/" + HANDLE + "?view=books");
  assert.match(await empty.text(), /No books on the Want to Read list yet/);
  const notFound = await fetch(origin + "/lookup?actor=%40unknown.example");
  assert.equal(notFound.status, 404);
  assert.match(await notFound.text(), /We couldn’t find that hoard/);
  const reviewedRecord = bookRecord(REVIEWED, {
    status: "buzz.bookhive.defs#finished",
    review: "Worth revisiting.",
    stars: 9,
    bookProgress: { kind: "page", current: 244 },
    finishedAt: new Date().toISOString(),
  });
  const reviewed = await nativeCreate(reviewedRecord);
  const existingLink = await nativeCreate(cardRecord("https://example.net"));
  const client = await connect(fixture);
  t.after(() => client.close());
  assert.deepEqual(
    (await client.listTools()).tools.map((item) => item.name),
    ["save_url", "save_book", "list_saves"],
  );
  const call = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    assert.equal(result.isError, undefined, JSON.stringify(result));
    return result.structuredContent;
  };

  const article = await call("save_url", { url: ARTICLE });
  assert.equal(article.outcome, "created");
  const retry = await call("save_url", { url: ARTICLE });
  assert.equal(retry.outcome, "already_exists");
  assert.equal(retry.cid, article.cid);
  assert.equal(retry.collectionUri, article.collectionUri);
  assert.equal(retry.collectionLinkUri, article.collectionLinkUri);
  const [collection] = await listRecords(repo, COLLECTION);
  assert.equal(collection.uri, article.collectionUri);
  assert.equal(collection.value.name, "Tabhoard");
  const [membership] = await listRecords(repo, COLLECTION_LINK);
  assert.deepEqual(membership.value.card, {
    uri: article.uri,
    cid: article.cid,
  });
  assert.deepEqual(membership.value.collection, {
    uri: collection.uri,
    cid: collection.cid,
  });
  assert.equal(membership.value.addedBy, DID);
  assert.equal(
    (await call("save_url", { url: " https://example.net/ " })).cid,
    existingLink.cid,
  );

  const matches = await call("save_book", { title: EARTHSEA.title });
  assert.equal(matches.outcome, "clarify");
  assert.equal(matches.choices.length, 2);
  assert.equal((await listRecords(repo, BOOK)).length, 1);
  const book = await call("save_book", {
    title: EARTHSEA.title,
    author: EARTHSEA.authors,
  });
  assert.equal(book.outcome, "created");
  assert.equal(
    (await call("save_book", { hiveId: EARTHSEA.id })).cid,
    book.cid,
  );
  const existing = await call("save_book", { hiveId: REVIEWED.id });
  assert.equal(existing.outcome, "already_exists");
  assert.equal(existing.status, reviewedRecord.status);
  assert.equal(existing.cid, reviewed.cid);
  const previous = (await listRecords(repo, BOOK)).find(
    ({ uri }) => uri === reviewed.uri,
  );
  assert.equal(previous.cid, reviewed.cid);
  assert.deepEqual(previous.value, reviewedRecord);

  const afterConnectLink = "https://example.net/movie?name=arrival";
  await nativeCreate(cardRecord(afterConnectLink));
  await nativeCreate(bookRecord(EXTERNAL));
  const listing = await call("list_saves");
  assert.ok(listing.urls.some(({ url }) => url === afterConnectLink));
  assert.ok(listing.books.some(({ hiveId }) => hiveId === EXTERNAL.id));
  assert.ok(!listing.books.some(({ hiveId }) => hiveId === REVIEWED.id));
  const page = await fetch(origin + "/u/" + HANDLE);
  assert.equal(page.url, listing.publicUrl);
  const html = await page.text();
  for (const text of [
    ARTICLE,
    EARTHSEA.title,
    EXTERNAL.title,
    afterConnectLink,
  ]) {
    assert.ok(html.includes(text), text);
  }
  assert.ok(html.includes(`href="https://bookhive.buzz/books/${EARTHSEA.id}"`));
  assert.ok(html.includes(`href="https://bookhive.buzz/books/${EXTERNAL.id}"`));
  assert.match(html, /<h1>Fixture Reader<\/h1>/);
  assert.ok(
    html.includes('src="https://cdn.bsky.app/img/avatar/plain/fixture"'),
  );
  assert.ok(
    html.includes(
      `src="https://bookhive.buzz/images/books/${EARTHSEA.id}?w=192"`,
    ),
  );
  assert.ok(
    html.includes(
      `target="_blank" rel="noopener noreferrer" href="${ARTICLE}"`,
    ),
  );
  assert.doesNotMatch(html, /Tehanu|Worth revisiting/);
  const landing = await (await fetch(origin)).text();
  assert.match(landing, /Tabhoard.*\/mcp/s);
  assert.ok(landing.includes('href="https://bookhive.buzz/search"'));
});

test("repository CAS prevents races and resolves a lost response using the committed CID", async (t) => {
  const fixture = await startFixture();
  t.after(() => fixture.stop());
  const { repo, nativeCreate } = fixture;
  const pair = await Promise.all([
    saveUrl(repo, ARTICLE),
    saveUrl(repo, ARTICLE),
  ]);
  assert.deepEqual(pair.map(({ outcome }) => outcome).sort(), [
    "already_exists",
    "created",
  ]);
  assert.equal(pair[0].cid, pair[1].cid);

  let external;
  const competingUrl = "https://example.org/external-race";
  const raced = await saveUrl(
    {
      ...repo,
      async create(body) {
        external ??= await nativeCreate(cardRecord(competingUrl));
        return repo.create(body);
      },
    },
    competingUrl,
  );
  assert.equal(raced.outcome, "already_exists");
  assert.equal(raced.cid, external.cid);

  let committed;
  const uncertain = await saveUrl(
    {
      ...repo,
      async create(body) {
        committed = await repo.create(body);
        throw Object.assign(new Error("Transport lost after commit"), {
          retryable: true,
        });
      },
    },
    "https://example.org/lost",
  );
  assert.equal(uncertain.cid, committed.cid);
  assert.equal((await listRecords(repo, CARD)).length, 3);
});

test("every page is read before a create", async () => {
  for (const collection of [CARD, BOOK]) {
    const calls = [];
    const url = "https://example.org/";
    const record = collection === CARD ? cardRecord(url) : bookRecord(EARTHSEA);
    const repo = {
      async read(method, { cursor } = {}) {
        if (method.endsWith("getLatestCommit")) return { cid: "commit" };
        calls.push(cursor);
        return cursor
          ? { records: [{ uri: "existing", cid: "unchanged", value: record }] }
          : { records: [], cursor: "next" };
      },
      create() {
        assert.fail("Existing record must never be overwritten.");
      },
    };
    const result =
      collection === CARD
        ? await saveUrl(repo, url)
        : await (
            await import("../src/native.js")
          ).saveBook(repo, async () => ({ books: [EARTHSEA] }), {
            hiveId: EARTHSEA.id,
          });
    assert.equal(result.cid, "unchanged");
    assert.deepEqual(calls, [undefined, "next"]);
  }
});

test("a PDS with endlessly changing cursors cannot keep a save running or trigger a create", async () => {
  let pages = 0;
  const repo = {
    async read(method) {
      if (method.endsWith("getLatestCommit")) return { cid: "commit" };
      return { records: [], cursor: String(++pages) };
    },
    create() {
      assert.fail("A partial scan must never permit a write.");
    },
  };
  await assert.rejects(saveUrl(repo, "https://example.org/"), /scan limit/);
  assert.equal(pages, 100);
});

test("app profile matches its upstream schema and the PDS OAuth metadata requests create-only access", () => {
  const load = (name) =>
    JSON.parse(
      readFileSync(new URL("./schema/" + name + ".json", import.meta.url)),
    );
  const schema = "community.lexicon.app.profile";
  const lexicons = new Lexicons([
    load("community.lexicon.app.defs"),
    load(schema),
  ]);
  const profile = appProfile("https://tabhoard.at");
  assert.equal(profile.links[0].uri, "https://tabhoard.at/");
  assert.doesNotThrow(() => lexicons.assertValidRecord(schema, profile));
  const { clientMetadata } = createAtproto("https://tabhoard.at");
  assert.equal(
    clientMetadata.client_id,
    "https://tabhoard.at/oauth-client-metadata.json",
  );
  assert.equal(
    clientMetadata.scope,
    "atproto repo:network.cosmik.card?action=create repo:buzz.bookhive.book?action=create repo:network.cosmik.collection?action=create repo:network.cosmik.collectionLink?action=create",
  );
  assert.equal(clientMetadata.dpop_bound_access_tokens, true);
  assert.equal(normalizeUrl(" https://example.test "), "https://example.test/");
  assert.equal(
    normalizeUrl("https://example.test?x=1"),
    "https://example.test?x=1",
  );
  assert.throws(() => normalizeUrl("javascript:alert(1)"));
  assert.throws(() => normalizeUrl("https:example.test"));
  assert.equal(bookRecord(EARTHSEA).status, WANT);
});

test("named Semble collection is reused across concurrent saves and membership retries", async (t) => {
  const fixture = await startFixture();
  t.after(() => fixture.stop());
  const { repo, nativeCreate } = fixture;
  const existing = await nativeCreate({
    $type: COLLECTION,
    name: "Tabhoard",
    accessType: "CLOSED",
    description: "My original collection",
  });
  const target = "https://example.org/retry";
  await assert.rejects(
    saveUrlToCollection(
      {
        ...repo,
        create(body) {
          if (body.collection === COLLECTION_LINK)
            throw new Error("Permission interrupted");
          return repo.create(body);
        },
      },
      DID,
      target,
    ),
    /Retry to finish/,
  );
  const results = await Promise.all(
    [target, target, ARTICLE].map((url) => saveUrlToCollection(repo, DID, url)),
  );
  assert.ok(
    results.every(({ collectionUri }) => collectionUri === existing.uri),
  );
  assert.equal(results[0].collectionLinkUri, results[1].collectionLinkUri);
  assert.notEqual(results[0].collectionLinkUri, results[2].collectionLinkUri);
  assert.equal((await listRecords(repo, CARD)).length, 2);
  assert.equal((await listRecords(repo, COLLECTION_LINK)).length, 2);
  const collections = await listRecords(repo, COLLECTION);
  assert.equal(collections.length, 1);
  assert.equal(collections[0].cid, existing.cid);
});

test("hosted OAuth publishes only the public signing key and requires every scoped grant", async () => {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const key = await JoseKey.fromJWK({
    ...privateKey.export({ format: "jwk" }),
    kid: "fixture-key",
  });
  const { clientMetadata, jwks } = createAtproto("https://tabhoard.at", {
    key,
  });
  assert.equal(clientMetadata.token_endpoint_auth_method, "private_key_jwt");
  assert.equal(clientMetadata.jwks_uri, "https://tabhoard.at/oauth/jwks.json");
  assert.equal(jwks.keys[0].kid, "fixture-key");
  assert.equal(jwks.keys[0].d, undefined);
  const scopes = clientMetadata.scope.split(" ");
  assert.equal(scopes.length, 5);
  requireSaveScopes(clientMetadata.scope);
  for (const omitted of scopes) {
    assert.throws(
      () =>
        requireSaveScopes(
          scopes.filter((scope) => scope !== omitted).join(" "),
        ),
      /Approve create access/,
    );
  }
});

test("MCP refresh still works on day 31 and accepts only one concurrent rotation", async (t) => {
  const fixture = await startFixture();
  t.after(() => fixture.stop());
  let tokens;
  let clientId;
  const client = await connect(fixture, (result, id) => {
    tokens = result;
    clientId = id;
  });
  await client.close();
  assert.equal(tokens.expires_in, 900);
  const connectedAt = Date.now();
  t.mock.timers.enable({ apis: ["Date"], now: connectedAt + 31 * 86400_000 });
  try {
    const rotate = () =>
      fetch(fixture.origin + "/token", {
        method: "POST",
        body: new URLSearchParams({
          grant_type: "refresh_token",
          client_id: clientId,
          refresh_token: tokens.refresh_token,
        }),
      });
    const results = await Promise.all([rotate(), rotate()]);
    assert.deepEqual(
      results.map((response) => response.status).sort(),
      [200, 400],
    );
    const rotated = await results.find((response) => response.ok).json();
    assert.notEqual(rotated.refresh_token, tokens.refresh_token);
    assert.equal(rotated.scope, "saves");
    tokens = rotated;
    t.mock.timers.setTime(connectedAt + 45 * 86400_000 - 60_000);
    const last = await rotate();
    assert.equal(last.status, 200);
    tokens = await last.json();
    assert.ok(tokens.expires_in > 0 && tokens.expires_in <= 60);
    t.mock.timers.setTime(connectedAt + 45 * 86400_000);
    assert.equal((await rotate()).status, 400);
  } finally {
    t.mock.timers.reset();
  }
});

test("agent docs, root resource metadata, instructions and /mcp query params", async (t) => {
  const fixture = await startFixture();
  t.after(() => fixture.stop());
  const { origin } = fixture;
  const llms = await fetch(origin + "/llms.txt");
  assert.equal(llms.status, 200);
  assert.match(llms.headers.get("content-type"), /^text\/plain/);
  const text = await llms.text();
  for (const needle of [
    origin + "/mcp",
    origin + "/register",
    "Scopes: `saves`",
    "15 minutes",
    "45 days from sign-in; refreshing does not extend it",
    "?codemode=false",
    "list_saves",
    "save_url",
    "save_book",
    "## Rules",
    "invalid_grant",
  ])
    assert.ok(text.includes(needle), needle);

  const root = await (
    await fetch(origin + "/.well-known/oauth-protected-resource")
  ).json();
  const suffixed = await (
    await fetch(origin + "/.well-known/oauth-protected-resource/mcp")
  ).json();
  assert.equal(root.resource, origin + "/mcp");
  assert.deepEqual(root, suffixed);
  assert.deepEqual(root.scopes_supported, ["saves"]);

  assert.equal((await fetch(origin + "/mcp?codemode=false")).status, 401);
  let tokens;
  const client = await connect(fixture, (result) => (tokens = result));
  t.after(() => client.close());
  assert.equal(client.getInstructions(), MCP_INSTRUCTIONS);
  const response = await fetch(origin + "/mcp?codemode=false&x=1", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + tokens.access_token,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "test", version: "1" },
      },
    }),
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.result.serverInfo.name, "tabhoard");
  assert.equal(body.result.instructions, MCP_INSTRUCTIONS);
});

test("connect page escapes the client name and shows the redirect host", () => {
  const html = connectPage("t", {
    name: "<script>alert(1)</script>",
    redirectHost: "attacker.example",
  });
  assert.ok(!html.includes("<script>alert(1)"));
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /<strong>attacker\.example<\/strong>/);
  assert.match(
    connectPage("t", { name: "", redirectHost: "x.example" }),
    /Not given/,
  );
});

test("public listing shares one byte budget across both collections", async () => {
  const big = { uri: "at://x", cid: "c", value: { pad: "x".repeat(600_000) } };
  let reads = 0;
  const repo = {
    async read() {
      reads++;
      return { records: [big], cursor: "c" + reads };
    },
  };
  await assert.rejects(listSaves(repo, 1_000_000), /scan limit/);
  assert.ok(reads <= 3, `stopped after ${reads} pages`);
});

test("concurrency limit returns 503 with Retry-After when full and frees slots", () => {
  const limit = concurrencyLimit(1);
  const listeners = [];
  const response = () => {
    const res = {
      status(code) {
        res.code = code;
        return res;
      },
      set(key, value) {
        res[key] = value;
        return res;
      },
      send() {
        return res;
      },
      once(event, fn) {
        listeners.push(fn);
      },
    };
    return res;
  };
  let passed = 0;
  limit({}, response(), () => passed++);
  const busy = response();
  limit({}, busy, () => passed++);
  assert.equal(passed, 1);
  assert.equal(busy.code, 503);
  assert.equal(busy["Retry-After"], "5");
  listeners[0]();
  listeners[1]();
  limit({}, response(), () => passed++);
  assert.equal(passed, 2);
});

test("hoard pages are rate limited per client", async (t) => {
  const fixture = await startFixture();
  t.after(() => fixture.stop());
  let status;
  for (let i = 0; i < 31; i++)
    status = (await fetch(fixture.origin + "/u/unknown.example")).status;
  assert.equal(status, 429);
});

test("security.txt is served at both paths as plain text", async (t) => {
  const fixture = await startFixture();
  t.after(() => fixture.stop());
  for (const path of ["/.well-known/security.txt", "/security.txt"]) {
    const response = await fetch(fixture.origin + path);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /^text\/plain/);
    assert.equal(
      await response.text(),
      [
        "Contact: https://github.com/brittanyellich/tabhoard/security/advisories/new",
        "Expires: 2027-12-18T00:00:00.000Z",
        "Preferred-Languages: en",
        `Canonical: ${fixture.origin}/.well-known/security.txt`,
        "",
      ].join("\n"),
    );
  }
});
