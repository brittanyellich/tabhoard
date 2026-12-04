import express from "express";
import { fileURLToPath } from "node:url";
import { requireBearerAuth } from "@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js";
import { getOAuthProtectedResourceMetadataUrl } from "@modelcontextprotocol/sdk/server/auth/router.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { listSaves, saveBook, saveUrl } from "./native.js";
import { installOAuth, MCP_SCOPE } from "./oauth.js";
import { landing, publicPage } from "./view.js";

export function createApp({ origin, atproto, example }) {
  const app = express();
  app.disable("x-powered-by");
  app.use((_req, res, next) => {
    res.set({
      "Content-Security-Policy":
        "default-src 'none'; style-src 'self'; script-src 'self'; base-uri 'none'; frame-ancestors 'none'",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    });
    next();
  });
  const { provider, resource } = installOAuth(app, origin, atproto);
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
    const server = new McpServer({ name: "tabhoard", version: "1.0.0" });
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
          "Save a public article, website or movie URL as a Semble card. An existing card is preserved.",
        inputSchema: { url: z.string().trim().min(1).max(8192) },
        annotations: {
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: true,
        },
      },
      async ({ url }) => saveUrl(await atproto.agentRepo(did), url),
    );
    const bookText = z.string().trim().min(1).max(512).optional();
    tool(
      "save_book",
      {
        description:
          "Add an identified BookHive catalog book to your public Want to Read list. If the result is clarify, ask the user which choice they mean and retry with its hiveId. Any existing library entry is preserved with its current status.",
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

  app.get("/", (_req, res) => res.send(landing(origin, example)));
  app.get("/lookup", (req, res) => {
    const actor = req.query.actor;
    if (typeof actor !== "string" || !actor.trim() || actor.length > 256)
      return res.sendStatus(400);
    res.redirect(303, "/u/" + encodeURIComponent(actor.trim()));
  });
  app.get("/u/:actor", async (req, res) => {
    const { actor } = req.params;
    const account = actor.length <= 256 && (await atproto.publicRepo(actor));
    if (!account) return res.status(404).send("AT Protocol account not found.");
    if (actor !== account.did)
      return res.redirect(302, "/u/" + encodeURIComponent(account.did));
    res
      .set("Cache-Control", "no-store")
      .send(publicPage(origin, account.did, await listSaves(account.repo)));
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
      return res
        .status(400)
        .send(
          "Could not connect the account. Start again from your MCP client.",
        );
    const status =
      error.status >= 400 && error.status < 500 ? error.status : 502;
    res.status(status).send("The request could not be completed. Try again.");
  });
  return app;
}
