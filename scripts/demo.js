import { once } from "node:events";
import { HANDLE, startFixture } from "../test/fixture.js";

const fixture = await startFixture({
  port: Number(process.env.PORT || 3000),
  seed: true,
});
console.log(
  `Tabhoard demo at ${fixture.origin}\nConnect as ${HANDLE}. Uses a disposable local PDS and simulated account consent.`,
);
await Promise.race([once(process, "SIGINT"), once(process, "SIGTERM")]);
await fixture.stop();
