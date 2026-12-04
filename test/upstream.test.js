import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { Lexicons } from "@atproto/lexicon";
import ts from "typescript";
import {
  BOOK,
  CARD,
  COLLECTION,
  COLLECTION_LINK,
  WANT,
  listRecords,
  normalizeUrl,
  saveBook,
  saveUrlToCollection,
} from "../src/native.js";
import { ARTICLE, DID, EARTHSEA, startFixture } from "./fixture.js";

const semble = resolve(
  process.env.SEMBLE_REF || "/private/tmp/savelater-ref-semble",
);
const bookhive = resolve(
  process.env.BOOKHIVE_REF || "/private/tmp/savelater-ref-bookhive",
);

test(
  "Semble normalization and BookHive’s generated validator recognize actual PDS records",
  {
    skip:
      !existsSync(semble) || !existsSync(bookhive)
        ? "Set SEMBLE_REF and BOOKHIVE_REF to the pinned upstream checkouts."
        : false,
  },
  async (t) => {
    const validations = new Map([
      ["@atcute/lexicons", import.meta.resolve("@atcute/lexicons")],
      [
        "@atcute/lexicons/validations",
        import.meta.resolve("@atcute/lexicons/validations"),
      ],
    ]);
    const sembleRoot = pathToFileURL(semble).href + "/";
    const bookhiveRoot = pathToFileURL(bookhive).href + "/";
    const hooks = registerHooks({
      load(url, context, next) {
        if (url.startsWith(sembleRoot) && url.endsWith(".ts")) {
          // Semble uses TypeScript import elision for types imported without the type modifier.
          const { outputText } = ts.transpileModule(
            readFileSync(new URL(url), "utf8"),
            {
              compilerOptions: {
                target: ts.ScriptTarget.ES2022,
                module: ts.ModuleKind.ESNext,
              },
            },
          );
          return { format: "module", source: outputText, shortCircuit: true };
        }
        return next(url, context);
      },
      resolve(specifier, context, next) {
        const parent = context.parentURL;
        if (parent?.startsWith(sembleRoot) && specifier.startsWith(".")) {
          return next(specifier + ".ts", context);
        }
        if (parent?.startsWith(bookhiveRoot)) {
          if (validations.has(specifier))
            return next(validations.get(specifier), context);
          if (specifier.startsWith(".") && specifier.endsWith(".js")) {
            return next(specifier.replace(/\.js$/, ".ts"), context);
          }
        }
        return next(specifier, context);
      },
    });
    t.after(() => hooks.deregister());
    const { URL: SembleUrl } = await import(
      pathToFileURL(
        join(semble, "src/modules/cards/domain/value-objects/URL.ts"),
      ).href
    );
    const { validateBookRecord } = await import(
      pathToFileURL(join(bookhive, "src/bsky/lexicon/validators.ts")).href
    );
    const schema = new Lexicons(
      ["card", "strongRef", "collection", "collectionLink"].map((name) =>
        JSON.parse(
          readFileSync(
            join(
              semble,
              "src/modules/atproto/infrastructure/lexicons",
              name + ".json",
            ),
          ),
        ),
      ),
    );
    const fixture = await startFixture();
    t.after(() => fixture.stop());
    const { repo } = fixture;
    await saveUrlToCollection(repo, DID, ARTICLE);
    await saveBook(repo, async () => ({ books: [EARTHSEA] }), {
      hiveId: EARTHSEA.id,
    });
    const [{ value: urlRecord }] = await listRecords(repo, CARD);
    const [{ value: bookRecord }] = await listRecords(repo, BOOK);
    assert.doesNotThrow(() => schema.assertValidRecord(CARD, urlRecord));
    for (const collection of [COLLECTION, COLLECTION_LINK]) {
      const [{ value }] = await listRecords(repo, collection);
      schema.assertValidRecord(collection, value);
    }
    for (const input of [
      " https://example.org ",
      "https://example.org/",
      "https://example.org?q=one",
      ARTICLE,
    ]) {
      assert.equal(SembleUrl.create(input).value.value, normalizeUrl(input));
    }
    const parsed = validateBookRecord(bookRecord);
    assert.equal(parsed.success, true, parsed.error?.message);
    assert.equal(parsed.value.hiveId, EARTHSEA.id);
    assert.equal(parsed.value.status, WANT);
  },
);
