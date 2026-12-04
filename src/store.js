import { randomBytes } from "node:crypto";

export const nonce = () => randomBytes(32).toString("base64url");

export function expiringStore(ttl, max = 4096) {
  const entries = new Map();
  return {
    set(key, value) {
      for (const [id, entry] of entries) {
        if (entry.expires <= Date.now()) entries.delete(id);
      }
      if (entries.size >= max && !entries.has(key))
        throw new Error("Connection capacity reached.");
      entries.set(key, { value, expires: Date.now() + ttl });
    },
    get(key) {
      const entry = entries.get(key);
      if (!entry) return;
      if (entry.expires > Date.now()) return entry.value;
      entries.delete(key);
    },
    del(key) {
      entries.delete(key);
    },
  };
}
