import express from "express";
import { rateLimit } from "express-rate-limit";
import { fileURLToPath } from "node:url";
import { requireBearerAuth } from "@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js";
import { getOAuthProtectedResourceMetadataUrl } from "@modelcontextprotocol/sdk/server/auth/router.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { listSaves, saveBook, saveUrlToCollection } from "./native.js";
import { installOAuth, MCP_SCOPE } from "./oauth.js";
import { llmsTxt } from "./llms.js";
import { connectionStatus, landing, lookupError, publicPage } from "./view.js";

export const MCP_INSTRUCTIONS =
  "Save public URLs or books to the signed-in person's Semble Tabhoard. Call list_saves before saving to avoid duplicates; save_url is idempotent.";

const PUBLIC_PAGE_BYTES = 4 * 1024 * 1024;

// Bounds work that unauthenticated visitors can make the single container do at once.
export function concurrencyLimit(max) {
  let active = 0;
  return (_req, res, next) => {
    if (active >= max)
      return res
        .status(503)
        .set("Retry-After", "5")
        .send("Tabhoard is busy. Try again in a few seconds.");
    active++;
    let done = false;
    const release = () => {
      if (!done) {
        done = true;
        active--;
      }
    };
    res.once("finish", release);
    res.once("close", release);
    next();
  };
}

export function createApp({
  origin,
  atproto,
  example,
  store,
  proxy = false,
  resolveClient,
}) {
  const app = express();
  app.disable("x-powered-by");
  if (proxy) app.set("trust proxy", 1);
  app.use((_req, res, next) => {
    res.set({
      "Content-Security-Policy":
        "default-src 'none'; style-src 'self'; img-src 'self' https://bookhive.buzz https://cdn.bsky.app; font-src 'self'; script-src 'self'; base-uri 'none'; frame-ancestors 'none'",
      "Referrer-Policy": "no-referrer",
      "Strict-Transport-Security": "max-age=31536000",
      "X-Content-Type-Options": "nosniff",
    });
    next();
  });
  const publicLimit = [
    rateLimit({
      windowMs: 60_000,
      limit: 30,
      standardHeaders: "draft-8",
      legacyHeaders: false,
    }),
    concurrencyLimit(4),
  ];
  const { provider, resource } = installOAuth(
    app,
    origin,
    atproto,
    store,
    publicLimit,
    resolveClient,
  );
  app.use(
    "/mcp",
    (req, res, next) => {
      if (req.get("Origin") && req.get("Origin") !== origin)
        return res.sendStatus(403);
      res.set("Cache-Control", "no-store");
      next();
    },
    requireBearerAuth({
      verifier: provider,
      requiredScopes: [MCP_SCOPE],
      expectedResource: resource,
      resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(resource),
    }),
  );
  app.post("/mcp", express.json({ limit: "32kb" }), async (req, res) => {
    const { did } = req.auth.extra;
    const server = new McpServer(
      { name: "tabhoard", version: "1.0.0" },
      { instructions: MCP_INSTRUCTIONS },
    );
    const publicUrl = origin + "/u/" + encodeURIComponent(did);
    const tool = (name, options, fn) =>
      server.registerTool(name, options, async (input) => {
        try {
          const data = { ...(await fn(input)), publicUrl };
          return {
            content: [{ type: "text", text: JSON.stringify(data) }],
            structuredContent: data,
          };
        } catch (error) {
          return {
            isError: true,
            content: [{ type: "text", text: error.message }],
          };
        }
      });
    tool(
      "save_url",
      {
        description:
          "Save a public article, website or movie URL to your Semble Tabhoard collection. An existing card is preserved.",
        inputSchema: { url: z.string().trim().min(1).max(8192) },
        annotations: {
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: true,
        },
      },
      async ({ url }) =>
        saveUrlToCollection(await atproto.agentRepo(did), did, url),
    );
    const bookText = z.string().trim().min(1).max(512).optional();
    tool(
      "save_book",
      {
        description:
          "Add a book to the public BookHive Want to Read shelf. Tabhoard searches the BookHive catalog when given a title; include the author if known. Browse https://bookhive.buzz/search to check titles and authors. If the result is clarify, ask the user which choice they mean and retry with that choice’s hiveId. If no book is found, check the catalog for the exact title or edition and ask the user before saving a different match. An existing library entry keeps its current status.",
        inputSchema: { title: bookText, author: bookText, hiveId: bookText },
        annotations: {
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: true,
        },
      },
      async (input) =>
        saveBook(await atproto.agentRepo(did), atproto.search, input),
    );
    tool(
      "list_saves",
      {
        description:
          "List your public Semble links and BookHive Want to Read books, including saves from other clients.",
        inputSchema: {},
        annotations: { readOnlyHint: true, openWorldHint: true },
      },
      async () => {
        const account = await atproto.publicRepo(did);
        if (!account)
          throw new Error("The connected account could not be resolved.");
        return listSaves(account.repo);
      },
    );
    const transport = new StreamableHTTPServerTransport({
      enableJsonResponse: true,
    });
    res.once("close", () => {
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });
  app.all("/mcp", (_req, res) => res.set("Allow", "POST").sendStatus(405));

  app.get("/llms.txt", (_req, res) =>
    res.type("text/plain; charset=utf-8").send(llmsTxt(origin)),
  );
  const securityTxt = [
    "Contact: https://github.com/brittanyellich/tabhoard/security/advisories/new",
    "Expires: 2027-12-18T00:00:00.000Z",
    "Preferred-Languages: en",
    `Canonical: ${origin}/.well-known/security.txt`,
    "",
  ].join("\n");
  app.get(["/.well-known/security.txt", "/security.txt"], (_req, res) =>
    res.type("text/plain; charset=utf-8").send(securityTxt),
  );
  app.get("/health", (_req, res) => res.sendStatus(204));
  app.get("/", (_req, res) => res.send(landing(origin, example)));
  app.get("/lookup", (req, res) => {
    const actor = req.query.actor;
    const cleaned = typeof actor === "string" && actor.trim().replace(/^@/, "");
    if (!cleaned || cleaned.length > 256)
      return res.status(400).send(lookupError(""));
    res.redirect(303, "/u/" + encodeURIComponent(cleaned));
  });
  app.get("/u/:actor", publicLimit, async (req, res) => {
    const { actor } = req.params;
    const selected = req.query.view === "books" ? "books" : "links";
    res.set("Cache-Control", "no-store");
    try {
      const account = actor.length <= 256 && (await atproto.publicRepo(actor));
      if (!account)
        return res.status(404).send(lookupError(actor.slice(0, 256)));
      if (actor !== account.did) {
        const query = selected === "books" ? "?view=books" : "";
        return res.redirect(
          302,
          "/u/" + encodeURIComponent(account.did) + query,
        );
      }
      const [saves, profile] = await Promise.all([
        listSaves(account.repo, PUBLIC_PAGE_BYTES),
        atproto.publicProfile(account.did),
      ]);
      res.send(publicPage(origin, { ...account, ...profile }, saves, selected));
    } catch {
      res.status(502).send(lookupError(actor, true));
    }
  });
  app.use(
    express.static(fileURLToPath(new URL("../public", import.meta.url)), {
      index: false,
    }),
  );
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    // OAuth errors can contain response state or credentials. Keep them out of logs and pages.
    if (req.path.startsWith("/oauth/"))
      return res.status(400).send(connectionStatus());
    const status =
      error.status >= 400 && error.status < 500 ? error.status : 502;
    res.status(status).send("The request could not be completed. Try again.");
  });
  return app;
}
