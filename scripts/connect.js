import { createServer } from "node:http";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { connectClient } from "./client.js";
import { connectionStatus } from "../src/view.js";

const [
  server = "http://127.0.0.1:3000/mcp",
  action = "list_saves",
  args = "{}",
] = process.argv.slice(2);
const appOrigin = new URL(server).origin;
const callback = createServer();
const opened = once(callback, "listening");
callback.listen(0, "127.0.0.1");
await opened;
const origin = "http://127.0.0.1:" + callback.address().port;
const redirectUrl = origin + "/callback";
const assets = {
  "/style.css": "text/css",
  "/brand/logo.png": "image/png",
  "/brand/mark.png": "image/png",
  "/brand/connected.webp": "image/webp",
  "/brand/missing.webp": "image/webp",
  "/brand/nunito.woff2": "font/woff2",
  "/copy.js": "text/javascript",
};
let client;
let timeout;
let browser;
let showStatus;
let statusServed;
let statusTimer;

function show(connected, publicPath) {
  if (!browser) return;
  browser
    .writeHead(connected ? 200 : 400, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    })
    .end(connectionStatus({ connected, publicPath, home: appOrigin }));
}

try {
  client = await connectClient(
    server,
    redirectUrl,
    (authorizationUrl) =>
      new Promise((resolve, reject) => {
        let served;
        statusServed = new Promise((done) => {
          served = done;
        });
        const pending = new Set(
          Object.keys(assets).filter(
            (asset) => asset !== "/brand/missing.webp",
          ),
        );
        showStatus = () => {
          statusTimer = setTimeout(served, 2500);
        };
        timeout = setTimeout(
          () => reject(new Error("Sign-in timed out.")),
          5 * 60_000,
        );
        callback.on("request", async (req, res) => {
          const url = new URL(req.url, origin);
          if (Object.hasOwn(assets, url.pathname)) {
            try {
              const data = await readFile(
                new URL("../public" + url.pathname, import.meta.url),
              );
              res
                .writeHead(200, { "Content-Type": assets[url.pathname] })
                .end(data);
            } catch {
              res.writeHead(404).end();
            }
            pending.delete(url.pathname);
            if (!pending.size) served();
            return;
          }
          if (url.pathname !== "/callback" || browser)
            return res.writeHead(404).end();
          browser = res;
          resolve(url.href);
        });
        console.log("Open this URL to connect:\n" + authorizationUrl.href);
      }),
  );
  const result = await client.callTool({
    name: action,
    arguments: JSON.parse(args),
  });
  const link = result.structuredContent?.publicUrl;
  const publicPath =
    typeof link === "string" && link.startsWith(appOrigin + "/u/")
      ? link
      : undefined;
  show(true, publicPath);
  console.log(
    JSON.stringify(result.structuredContent ?? result.content, null, 2),
  );
  if (result.isError) process.exitCode = 1;
} catch (error) {
  show(Boolean(client));
  throw error;
} finally {
  clearTimeout(timeout);
  if (browser && showStatus) {
    showStatus();
    await statusServed;
    clearTimeout(statusTimer);
  }
  await client?.close();
  callback.close();
}
