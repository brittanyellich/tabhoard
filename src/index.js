import { JoseKey } from "@atproto/jwk-jose";
import { createApp } from "./app.js";
import { createAtproto } from "./atproto.js";
import { appOrigin } from "./config.js";
import { cloudStore } from "./cloud-store.js";

const origin = appOrigin(process.env.APP_ORIGIN);
const port = Number(process.env.PORT || new URL(origin).port || 3000);
const cloud = process.env.TABHOARD_CLOUDFLARE === "1";
const key = cloud
  ? await JoseKey.fromJWK(JSON.parse(process.env.ATPROTO_SIGNING_JWK))
  : undefined;
const store = cloud ? cloudStore : undefined;
const app = createApp({
  origin,
  atproto: createAtproto(origin, { store, key }),
  store,
  proxy: cloud,
});
app.listen(port, cloud ? "0.0.0.0" : "127.0.0.1", () =>
  console.log("Tabhoard at " + origin),
);
