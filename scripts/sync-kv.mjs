import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { SportsDbClient } from "../src/sportsdb/client.js";
import { SportsReplayClient } from "../src/sports-replay/client.js";
import { KvBundleStore } from "../src/cache/store.js";
import { runScheduledSync } from "../src/sync/scheduler.js";

async function loadDevVars() {
  try {
    const raw = await readFile(join(process.cwd(), ".dev.vars"), "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
      if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, "");
    }
  } catch {
    // optional
  }
}

await loadDevVars();

const apiToken = process.env.CLOUDFLARE_API_TOKEN;
const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
const namespaceId = process.env.CLOUDFLARE_KV_NAMESPACE_ID;
const manifestUrl = process.env.SPORTS_REPLAY_MANIFEST;

if (!apiToken || !accountId || !namespaceId || !manifestUrl) {
  console.error("Missing required env vars: CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_KV_NAMESPACE_ID, SPORTS_REPLAY_MANIFEST");
  process.exit(1);
}

const kvBase = `https://api.cloudflare.com/client/v4/accounts/${accountId}/storage/kv/namespaces/${namespaceId}/values`;

const remoteKv = {
  async get(key, type) {
    const res = await fetch(`${kvBase}/${encodeURIComponent(key)}`, {
      headers: { Authorization: `Bearer ${apiToken}` },
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`KV GET ${key} failed: HTTP ${res.status}`);
    return type === "json" ? res.json() : res.text();
  },
  async put(key, value) {
    const res = await fetch(`${kvBase}/${encodeURIComponent(key)}`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${apiToken}`,
        "Content-Type": "application/json",
      },
      body: value,
    });
    if (!res.ok) throw new Error(`KV PUT ${key} failed: HTTP ${res.status}`);
  },
};

const replayClient = new SportsReplayClient({ manifestUrl, cacheStorage: null });
const sportsDbClient = new SportsDbClient({
  apiKey: process.env.SPORTSDB_API_KEY || "123",
  maxSubrequests: Math.max(Number(process.env.SYNC_MAX_LOOKUPS || 45), 5),
  minIntervalMs: Math.max(Number(process.env.SPORTSDB_MIN_INTERVAL_MS || 2200), 0),
});
const store = new KvBundleStore(remoteKv);

const stats = await runScheduledSync({ replayClient, sportsDbClient, store });
console.log("Remote KV sync complete:", JSON.stringify(stats, null, 2));
