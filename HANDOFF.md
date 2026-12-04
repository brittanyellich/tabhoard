# Tabhoard handoff for Agent App Kit

Tabhoard’s canonical landing page is `https://tabhoard.at/`. It explains public saves, offers a copyable `/mcp` URL, and provides quick connect with the local SDK reference CLI.

| Native collection                                             | Create                                                                                                        | Public view                                   |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| `network.cosmik.card`                                         | TID record, `type: "URL"`, typed `network.cosmik.card#urlContent`, URL in both native fields                  | URL cards, including articles and movie links |
| `network.cosmik.collection` / `network.cosmik.collectionLink` | On the first link save, create or reuse a named Tabhoard collection and link the card by strong reference.    | Link membership in Semble                     |
| `buzz.bookhive.book`                                          | TID record with catalog `hiveId`, title, tab-separated authors, timestamp and `buzz.bookhive.defs#wantToRead` | Books currently marked Want to Read           |
| `community.lexicon.app.profile/self`                          | Local generator prints a publication draft with the canonical landing page first in `links`                   | App discovery metadata                        |

The view queries the user’s own PDS on demand. The MCP authorizer issues an audience-bound `saves` grant. Separately, the AT Protocol OAuth client requests `atproto` and `repo:<collection>?action=create` for the card, named collection, collection link, and book. The server derives the target DID from the authorized account. The agent chooses a BookHive result after user clarification if multiple editions or matches remain. An existing BookHive entry is returned unchanged even if its current status keeps it off Want to Read.

```mermaid
sequenceDiagram
    actor User
    participant Client as Agent MCP client
    participant App as Tabhoard
    participant PDS as AT Protocol issuer and user PDS
    participant Catalog as BookHive catalog
    actor Reader
    Client->>App: Discover and start OAuth with PKCE
    User->>App: Enter AT Protocol handle or DID
    App->>PDS: Request a separate DPoP grant for native creates
    User->>PDS: Approve account access
    PDS-->>App: AT Protocol authorization code
    App->>PDS: Exchange and store DPoP session
    App-->>Client: MCP code and separate bearer grant
    Client->>App: save_url or save_book
    opt Book
      App->>Catalog: Search title or resolve confirmed hiveId
      Catalog-->>App: Catalog matches
    end
    App->>PDS: Read commit, then list all collection pages
    alt Native record already exists
      App-->>Client: Existing URI and unchanged CID
    else Create at the observed commit
      App->>PDS: createRecord with swapCommit
      PDS-->>App: URI and CID, or conflict
      Note over App,PDS: Rescan after conflict or uncertain response
    end
    opt Link save, including existing cards
      App->>PDS: Find or create Tabhoard, then add card membership
    end
    App-->>Client: Save result and public page URL
    Reader->>App: GET /u/{did} signed out
    App->>PDS: List Semble URL cards and BookHive records
    App-->>Reader: Combined public page
```

## Reproduce the local evidence

1. Run `npm ci`, then `npm test` and `npm run check`.
2. Use [the README demo steps](README.md#local-demo) to connect the reference CLI and open the public page. Its PDS database is disposable. The fixture provides account consent and a small BookHive catalog.
3. Use the read-only upstream checkouts for the optional runtime compatibility test. Their default paths are in the README. The public upstream HEADs matched the pins when checked.
   - [Semble 14a76341](https://github.com/cosmik-network/semble/commit/14a76341ccdb939b91bef2be4ec277696c65fe19). Run the upstream URL value object on identical inputs and validate the PDS records with Semble’s card, collection, and collection-link schemas.
   - [BookHive a2178f45](https://github.com/nperez0111/bookhive/commit/a2178f456d926f23d3c5a32ae3908d2c7b66b742). Run the same generated record validator that BookHive’s ingester calls, against the actual PDS record.
4. Generate the discovery draft with `npm run profile`. The test validates it against the [Lexicon Community app profile schema](https://tangled.org/lexicon.community/lexicons/blob/main/community/lexicon/app/profile.json), vendored with its definitions and MIT license in `test/schema`.

The local suite checks MCP discovery, PKCE, single-use codes, account binding, both collections, signed-out visibility, external native records, existing reviewed-book CID and payload, pagination, CAS conflicts and a lost write response.

## Interoperability limits and live acceptance

- Semble matches a curator’s URL using trim and bare-root slash handling. Tabhoard keeps path, query and fragment identity and accepts web URLs. Metadata fetching and Semble collections are outside this reference flow.
- BookHive indexes a book by its catalog ID. Titles and authors help select a catalog record, and a confirmed ID resolves edition ambiguity. The public page filters the native status on every read.
- Commit CAS protects a save against records written before it commits. Another client can still create a duplicate after that commit if its own flow bypasses the native match check. The PDS must honor `swapCommit`.
- The app runs as a single process with in-memory OAuth registrations, pending flows and tokens. A restart requires reconnection. The verified MCP client is the SDK reference CLI with public-client registration.
- A card may be saved before its collection membership succeeds. A retry reuses the card and collection and fills in missing membership. The Semble link ingester resolves both referenced records, so verify live indexing of a first save.
- Live acceptance is pending Brittany’s approval. Confirm the federated PDS OAuth consent and scoped DPoP write, real catalog resolution, both upstream AppViews’ indexing, a separate writer’s saves, and a signed-out read through the final host. Publish the app-profile draft only after approval.
