import { createHash } from "node:crypto";

export function cloudStore(namespace, ttl, fetcher = fetch) {
  async function request(method, key, body) {
    if (typeof key !== "string") return;
    const hash = createHash("sha256").update(key).digest("hex");
    const response = await fetcher(
      "http://tabhoard-state.internal/" + namespace + "/" + hash,
      {
        method,
        redirect: "error",
        signal: AbortSignal.timeout(5000),
        ...(body && {
          body: JSON.stringify(body),
          headers: { "Content-Type": "application/json" },
        }),
      },
    );
    if (response.status === 404 || response.status === 204) return;
    if (!response.ok) throw new Error("OAuth session storage unavailable.");
    return response.json();
  }
  return {
    get: (key) => request("GET", key),
    set: (key, value) =>
      request("PUT", key, { value, expires: Date.now() + ttl }),
    del: (key) => request("DELETE", key),
    take: (key) => request("POST", key),
  };
}
