import { createServer } from "node:http";
import { once } from "node:events";
import { connectClient } from "./client.js";

const [
  server = "http://127.0.0.1:3000/mcp",
  action = "list_saves",
  args = "{}",
] = process.argv.slice(2);
const callback = createServer();
const opened = once(callback, "listening");
callback.listen(0, "127.0.0.1");
await opened;
const origin = "http://127.0.0.1:" + callback.address().port;
const redirectUrl = origin + "/callback";
let client;
let timeout;
try {
  client = await connectClient(
    server,
    redirectUrl,
    (authorizationUrl) =>
      new Promise((resolve, reject) => {
        timeout = setTimeout(
          () => reject(new Error("Sign-in timed out.")),
          5 * 60_000,
        );
        callback.on("request", (req, res) => {
          const url = new URL(req.url, origin);
          if (url.pathname !== "/callback") return res.writeHead(404).end();
          res
            .writeHead(200, {
              "Content-Type": "text/plain",
              "Cache-Control": "no-store",
            })
            .end(
              "Authorization received. Return to the terminal to see the result.",
            );
          resolve(url.href);
        });
        console.log("Open this URL to connect:\n" + authorizationUrl.href);
      }),
  );
  const result = await client.callTool({
    name: action,
    arguments: JSON.parse(args),
  });
  console.log(
    JSON.stringify(result.structuredContent ?? result.content, null, 2),
  );
  if (result.isError) process.exitCode = 1;
} finally {
  clearTimeout(timeout);
  await client?.close();
  callback.close();
}
