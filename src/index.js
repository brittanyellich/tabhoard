import { createApp } from "./app.js";
import { createAtproto } from "./atproto.js";
import { appOrigin } from "./config.js";

const origin = appOrigin(process.env.APP_ORIGIN);
const port = Number(process.env.PORT || new URL(origin).port || 3000);
const app = createApp({ origin, atproto: createAtproto(origin) });
app.listen(port, "127.0.0.1", () => console.log("Tabhoard at " + origin));
