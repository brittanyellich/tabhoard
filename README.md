# Tabhoard

Ask an agent to save an article, a movie URL, or a book. Share a public page that combines your Semble URL cards and the books on your BookHive Want to Read shelf. A save expresses interest. Your first link save creates or reuses a Semble collection called **Tabhoard**. Tabhoard adds each subsequent link save to that collection. Book saves use BookHive’s built-in Want to Read shelf.

## Use Tabhoard

Open [tabhoard.at](https://tabhoard.at/) to browse public saves or connect an agent. In an MCP client that supports remote HTTP and OAuth, add `https://tabhoard.at/mcp` and complete consent. Ask it to list your saves with `list_saves`. To try a write, choose a link you want to save publicly and ask the agent to save it. Open the public hoard URL from the result.

## Local demo

Requires Node.js 22.22.3+, 24.11.1+, or 25.1.0+. The disposable PDS uses a native SQLite dependency.

```sh
npm ci
npm run demo
```

Open [the local landing page](http://127.0.0.1:3000/) or [the example public page](http://127.0.0.1:3000/u/reader.fixture.test). The demo runs on loopback and uses a real, disposable PDS, a fixture catalog and simulated AT Protocol consent. Use `reader.fixture.test` at the consent screen.

In a second terminal, run one of the following and open the authorization URL the reference CLI prints. Each invocation runs its own OAuth connection.

```sh
npm run connect -- http://127.0.0.1:3000/mcp
npm run connect -- http://127.0.0.1:3000/mcp save_url '{"url":"https://example.org/an-article"}'
npm run connect -- http://127.0.0.1:3000/mcp save_book '{"title":"A Wizard of Earthsea","author":"Ursula K. Le Guin"}'
```

The seeded Earthsea save returns `already_exists`. For a new book, try `{"title":"The Tombs of Atuan","author":"Ursula K. Le Guin"}`. A title-only Earthsea request returns two fixture choices.

## Find a book to save

Search [BookHive’s catalog](https://bookhive.buzz/search) by title or author. Open the matching result, then ask your connected agent to save the title and author. For example, “Add A Wizard of Earthsea by Ursula K. Le Guin to my Tabhoard Want to Read shelf.”

The agent passes the title and author to `save_book`, which searches BookHive. If Tabhoard returns multiple matches, tell the agent which result to use so it can retry with that result’s `hiveId`.

## Application entry point

`npm start` runs the actual application on loopback. It resolves AT Protocol accounts and uses BookHive’s public catalog. `APP_ORIGIN` defaults to `http://127.0.0.1:3000`. The selected production origin is `https://tabhoard.at`. With an HTTPS origin configured, the server expects the canonical domain to reach it through an HTTPS reverse proxy. `PORT` sets the local listen port.

`POST /mcp` is stateless Streamable HTTP with OAuth discovery and public-client dynamic registration. The three tools are `save_url`, `save_book`, and `list_saves`. Successful tool responses include the canonical public URL, `/u/<did>`. Handles are accepted and redirected to the stable DID URL.

`npm run profile` prints the draft `community.lexicon.app.profile/self` record for `https://tabhoard.at/`. Set `APP_ORIGIN` to preview another origin.

## Verification

```sh
npm test
npm run check
```

Set `SEMBLE_REF` and `BOOKHIVE_REF` to run the upstream compatibility test against the pinned checkouts described in [the kit handoff](HANDOFF.md). The default paths are `/private/tmp/savelater-ref-semble` and `/private/tmp/savelater-ref-bookhive`.

## License

Original code is available under the [MIT License](LICENSE). Third-party assets, trademarks and dependencies retain their respective terms.
