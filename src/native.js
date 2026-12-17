import { TID } from "@atproto/common-web";

export const CARD = "network.cosmik.card";
export const COLLECTION = "network.cosmik.collection";
export const COLLECTION_LINK = "network.cosmik.collectionLink";
export const BOOK = "buzz.bookhive.book";
export const WANT = "buzz.bookhive.defs#wantToRead";
const URL_CONTENT = CARD + "#urlContent";
const MAX_REPO_PAGES = 100;
const MAX_REPO_RECORD_BYTES = 16 * 1024 * 1024;

export function normalizeUrl(input) {
  const text = input.trim();
  const url = new URL(text);
  if (!/^https?:\/\/[^/\\?#]/i.test(text) || url.username || url.password) {
    throw new Error("Enter an HTTP or HTTPS URL without credentials.");
  }
  if (url.pathname === "/" && !url.search && !url.hash && !text.endsWith("/")) {
    return text + "/";
  }
  return text;
}

function cardUrl(value) {
  if (value.type !== "URL" || value.content?.$type !== URL_CONTENT) return;
  try {
    return normalizeUrl(value.content.url);
  } catch {
    // Ignore malformed or unsupported URLs from other clients.
  }
}

export async function listRecords(
  repo,
  collection,
  budget = { bytes: MAX_REPO_RECORD_BYTES },
) {
  const records = [];
  const cursors = new Set();
  const signal = AbortSignal.timeout(20_000);
  let cursor;
  do {
    signal.throwIfAborted();
    const page = await repo.read(
      "com.atproto.repo.listRecords",
      { collection, limit: 100, cursor },
      signal,
    );
    if (
      !Array.isArray(page.records) ||
      page.records.length > 100 ||
      (page.cursor != null && typeof page.cursor !== "string")
    )
      throw new Error("The PDS returned an invalid record page.");
    budget.bytes -= Buffer.byteLength(JSON.stringify(page.records));
    if (budget.bytes < 0)
      throw new Error("This collection exceeds Tabhoard’s scan limit.");
    records.push(...page.records);
    cursor = page.cursor;
    if (!cursor) return records;
    if (cursors.has(cursor))
      throw new Error("The PDS repeated a pagination cursor.");
    cursors.add(cursor);
  } while (cursors.size < MAX_REPO_PAGES);
  throw new Error("This collection exceeds Tabhoard’s scan limit.");
}

// maxBytes is shared by both collections so one request can't hold two full budgets.
// The scans run in parallel, so a request can briefly exceed it by the other scan's one
// in-flight page (capped at 1 MB by safeFetch); both stop before reading another page.
export async function listSaves(repo, maxBytes = MAX_REPO_RECORD_BYTES) {
  const budget = { bytes: maxBytes };
  const [cards, books] = await Promise.all([
    listRecords(repo, CARD, budget),
    listRecords(repo, BOOK, budget),
  ]);
  return {
    urls: cards.flatMap(({ uri, value }) => {
      const url = cardUrl(value);
      const { title, description } = value.content?.metadata ?? {};
      return url
        ? [
            {
              uri,
              url,
              createdAt: value.createdAt,
              ...(typeof title === "string" && title.trim() && { title }),
              ...(typeof description === "string" &&
                description.trim() && {
                  description: description.trim().slice(0, 500),
                }),
            },
          ]
        : [];
    }),
    books: books.flatMap(({ uri, value }) =>
      value.status === WANT
        ? [
            {
              uri,
              hiveId: value.hiveId,
              title: value.title,
              authors: value.authors,
              createdAt: value.createdAt,
            },
          ]
        : [],
    ),
  };
}

async function createOnce(repo, collection, matches, record) {
  const existing = ({ uri, cid, value }) => ({
    outcome: "already_exists",
    uri,
    cid,
    ...(collection === BOOK && { status: value.status ?? null }),
  });
  for (let attempt = 0; attempt < 4; attempt++) {
    // Read the commit before scanning. Any intervening change invalidates creation.
    const { cid: swapCommit } = await repo.read(
      "com.atproto.sync.getLatestCommit",
    );
    if (!swapCommit) throw new Error("The PDS returned no repository commit.");
    const match = (await listRecords(repo, collection)).find(({ value }) =>
      matches(value),
    );
    if (match) return existing(match);
    try {
      const { uri, cid } = await repo.create({
        collection,
        swapCommit,
        rkey: TID.nextStr(),
        record,
      });
      return { outcome: "created", uri, cid };
    } catch (error) {
      // A timed-out response can hide a committed write. Check again from a fresh commit.
      if (error.code !== "InvalidSwap" && !error.retryable) throw error;
    }
  }
  const match = (await listRecords(repo, collection)).find(({ value }) =>
    matches(value),
  );
  if (match) return existing(match);
  throw new Error("The repository changed while saving. Retry the save.");
}

export function saveUrl(repo, input) {
  const url = normalizeUrl(input);
  return createOnce(repo, CARD, (value) => cardUrl(value) === url, {
    $type: CARD,
    type: "URL",
    url,
    content: { $type: URL_CONTENT, url },
    createdAt: new Date().toISOString(),
  });
}

export async function saveUrlToCollection(repo, did, input) {
  const card = await saveUrl(repo, input);
  const createdAt = new Date().toISOString();
  try {
    const collection = await createOnce(
      repo,
      COLLECTION,
      (value) =>
        typeof value.name === "string" &&
        value.name.trim().toLowerCase() === "tabhoard",
      { $type: COLLECTION, name: "Tabhoard", accessType: "CLOSED", createdAt },
    );
    const membership = await createOnce(
      repo,
      COLLECTION_LINK,
      (value) =>
        value.collection?.uri === collection.uri &&
        value.card?.uri === card.uri,
      {
        $type: COLLECTION_LINK,
        collection: { uri: collection.uri, cid: collection.cid },
        card: { uri: card.uri, cid: card.cid },
        addedBy: did,
        addedAt: createdAt,
        createdAt,
      },
    );
    return {
      ...card,
      collectionUri: collection.uri,
      collectionLinkUri: membership.uri,
    };
  } catch (cause) {
    throw new Error(
      "The URL is in your Semble library. Retry to finish adding it to your Tabhoard collection.",
      { cause },
    );
  }
}

export async function saveBook(repo, search, input) {
  const { title, author, hiveId } = input;
  if (!hiveId && !title)
    throw new Error("Provide the book title or a confirmed BookHive ID.");
  const fold = (value) => value.normalize("NFKC").trim().toLowerCase();
  let offset = 0;
  const matches = new Map();
  const suggestions = new Map();
  do {
    const page = await search(
      hiveId
        ? { id: hiveId }
        : {
            q: title,
            limit: 100,
            offset,
          },
    );
    for (const book of page.books) {
      const { id, title: name, authors } = book;
      if (!id || !name || !authors) continue;
      const choice = { hiveId: id, title: name, authors };
      if (suggestions.size < 8) suggestions.set(id, choice);
      if (
        hiveId
          ? id === hiveId
          : fold(name) === fold(title) &&
            (!author ||
              authors.split("\t").some((item) => fold(item) === fold(author)))
      ) {
        matches.set(id, choice);
      }
    }
    if (hiveId || !page.books.length || page.offset == null) break;
    if (!Number.isSafeInteger(page.offset) || page.offset <= offset) {
      throw new Error("BookHive returned an invalid catalog offset.");
    }
    offset = page.offset;
    if (offset > 1000)
      throw new Error(
        "Narrow the search with the author or a confirmed BookHive ID.",
      );
  } while (true);
  if (matches.size !== 1) {
    return {
      outcome: matches.size > 1 || suggestions.size ? "clarify" : "not_found",
      choices: [...(matches.size ? matches : suggestions).values()].slice(0, 8),
    };
  }
  const book = matches.values().next().value;
  return createOnce(repo, BOOK, (value) => value.hiveId === book.hiveId, {
    $type: BOOK,
    ...book,
    status: WANT,
    createdAt: new Date().toISOString(),
  });
}
