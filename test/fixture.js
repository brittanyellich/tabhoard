import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { P256Keypair, Secp256k1Keypair } from "@atproto/crypto";
import { PDS } from "@atproto/pds";
import { TID } from "@atproto/common-web";
import { createApp } from "../src/app.js";
import { repoClient } from "../src/atproto.js";
import { appOrigin } from "../src/config.js";
import { BOOK, CARD, WANT } from "../src/native.js";
import { nonce, expiringStore } from "../src/store.js";

export const DID = "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa";
export const HANDLE = "reader.fixture.test";
export const ARTICLE = "https://example.org/articles/ocean";
export const EARTHSEA = {
  id: "bk_fixture_earthsea",
  title: "A Wizard of Earthsea",
  authors: "Ursula K. Le Guin",
};
export const REVIEWED = {
  id: "bk_fixture_tehanu",
  title: "Tehanu",
  authors: "Ursula K. Le Guin",
};
export const EXTERNAL = {
  id: "bk_fixture_other",
  title: "The Tombs of Atuan",
  authors: "Ursula K. Le Guin",
};
export const OTHER_EARTHSEA = {
  id: "bk_fixture_anthology",
  title: EARTHSEA.title,
  authors: "Fixture Author",
};

export function bookRecord(book, extra) {
  return {
    $type: BOOK,
    title: book.title,
    authors: book.authors,
    hiveId: book.id,
    createdAt: new Date().toISOString(),
    status: WANT,
    ...extra,
  };
}

export function cardRecord(url) {
  return {
    $type: CARD,
    type: "URL",
    url,
    content: { $type: CARD + "#urlContent", url },
    createdAt: new Date().toISOString(),
  };
}

async function listen(listener, port = 0) {
  const server = createServer(listener);
  const listening = once(server, "listening");
  server.listen(port, "127.0.0.1");
  await listening;
  return server;
}

function close(server) {
  return new Promise((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
}

export async function startFixture({
  port = 0,
  seed = false,
  resolveClient,
} = {}) {
  const directory = await mkdtemp(join(tmpdir(), "tabhoard-"));
  const cleanup = [() => rm(directory, { recursive: true, force: true })];
  async function stop() {
    for (const dispose of cleanup.reverse()) await dispose();
  }
  try {
    const pds = await PDS.fromEnv({
      dataDirectory: directory,
      blobstoreDiskLocation: join(directory, "blobs"),
      adminPassword: nonce(),
      jwtSecret: nonce(),
      dpopSecret: randomBytes(32).toString("hex"),
      devMode: true,
      plcRotationKeyK256PrivateKeyHex: Buffer.from(
        await (await Secp256k1Keypair.create({ exportable: true })).export(),
      ).toString("hex"),
      crawlers: [],
    });
    cleanup.push(() => pds.destroy());
    await pds.ctx.sequencer.start();
    const signingKey = await Secp256k1Keypair.create({ exportable: true });
    const kemKey = await P256Keypair.create({ exportable: true });
    await pds.ctx.actorStore.create(DID, signingKey, kemKey);
    const commit = await pds.ctx.actorStore.transact(DID, (actor) =>
      actor.repo.createRepo([]),
    );
    const { accessJwt } = await pds.ctx.accountManager.createAccountAndSession({
      did: DID,
      handle: HANDLE,
      repoCid: commit.cid,
      repoRev: commit.rev,
    });
    const pdsServer = await listen(pds.app);
    cleanup.push(() => close(pdsServer));
    const pdsOrigin = "http://127.0.0.1:" + pdsServer.address().port;
    const publicFetch = (path, init) => fetch(pdsOrigin + path, init);
    const writeFetch = (path, init) =>
      fetch(pdsOrigin + path, {
        ...init,
        headers: { ...init.headers, Authorization: "Bearer " + accessJwt },
      });
    const repo = repoClient({ did: DID, publicFetch, writeFetch });
    const nativeCreate = (record) =>
      repo.create({ collection: record.$type, rkey: TID.nextStr(), record });
    if (seed) {
      await nativeCreate(cardRecord(ARTICLE));
      await nativeCreate(bookRecord(EARTHSEA));
    }

    const approvals = expiringStore(600_000);
    let origin;
    const atproto = {
      clientMetadata: { fixture: true },
      authorize(actor, state) {
        if (![DID, HANDLE].includes(actor)) throw new Error("Use " + HANDLE);
        const code = nonce();
        approvals.set(code, state);
        return new URL("/oauth/atproto?code=" + code, origin);
      },
      async callback(params, acceptsState) {
        const code = params.get("code");
        const state = approvals.get(code);
        if (!state || !(await acceptsState(state)))
          throw new Error("Invalid fixture consent.");
        approvals.del(code);
        return { did: DID, state };
      },
      publicProfile: async (did) =>
        did === DID && {
          displayName: "Fixture Reader",
          avatar: "https://cdn.bsky.app/img/avatar/plain/fixture",
        },
      publicRepo: async (actor) =>
        [DID, HANDLE].includes(actor)
          ? {
              did: DID,
              handle: HANDLE,
              repo: repoClient({ did: DID, publicFetch }),
            }
          : undefined,
      agentRepo: async (did) => {
        if (did !== DID) throw new Error("Unknown fixture account.");
        return repo;
      },
      async search({ id, q, offset = 0 }) {
        const books = [EARTHSEA, REVIEWED, EXTERNAL, OTHER_EARTHSEA].filter(
          (book) =>
            id
              ? book.id === id
              : q.toLowerCase().startsWith(book.title.toLowerCase()) &&
                (q.length === book.title.length ||
                  q.toLowerCase().endsWith(book.authors.toLowerCase())),
        );
        const next = offset + 1;
        return {
          books: books.slice(offset, next),
          offset: next < books.length ? next : undefined,
        };
      },
    };
    let app;
    const appServer = await listen((req, res) => app(req, res), port);
    cleanup.push(() => close(appServer));
    origin = appOrigin("http://127.0.0.1:" + appServer.address().port);
    app = createApp({ origin, atproto, example: HANDLE, resolveClient });
    return { origin, repo, nativeCreate, stop, pdsOrigin };
  } catch (error) {
    await stop();
    throw error;
  }
}
