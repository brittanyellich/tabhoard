import { appOrigin } from "../src/config.js";
import { BOOK, CARD, COLLECTION, COLLECTION_LINK } from "../src/native.js";

export function appProfile(origin, createdAt = new Date().toISOString()) {
  return {
    $type: "community.lexicon.app.profile",
    name: "Tabhoard",
    description:
      "Ask your agent to save public links and books. Share your Semble links and BookHive Want to Read shelf on one AT Protocol page.",
    status: "community.lexicon.app.defs#unreleased",
    links: [
      {
        uri: appOrigin(origin) + "/",
        label: "Tabhoard",
        role: "community.lexicon.app.defs#linkRoleWebsite",
      },
    ],
    platforms: ["community.lexicon.app.defs#platformWeb"],
    lexicons: {
      produces: [CARD, BOOK, COLLECTION, COLLECTION_LINK],
      consumes: [CARD, BOOK, COLLECTION, COLLECTION_LINK],
    },
    createdAt,
  };
}
