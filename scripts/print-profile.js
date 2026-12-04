import { appProfile } from "./profile.js";

console.log(
  JSON.stringify(
    {
      collection: "community.lexicon.app.profile",
      rkey: "self",
      record: appProfile(process.env.APP_ORIGIN || "https://tabhoard.at"),
    },
    null,
    2,
  ),
);
