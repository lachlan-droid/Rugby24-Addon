import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { SportsDbClient } from "../src/sportsdb/client.js";
import { syncArchiveCatalogs } from "../src/sportsdb/archive.js";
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
async function readKvNamespaceFromWrangler() {
  try {
    const raw = await readFile(join(process.cwd(), "wrangler.toml"), "utf8");
    const m = raw.match(/binding\s*=\s*"SPORTSDB_CACHE"[\s\S]*?id\s*=\s*"([a-f0-9]+)"/i);
    return m ? m[1] : "";
  } catch {
    return "";
  }
}

const namespaceId = process.env.CLOUDFLARE_KV_NAMESPACE_ID || (await readKvNamespaceFromWrangler());
const manifestUrl = process.env.SPORTS_REPLAY_MANIFEST || "";
const mode = (process.argv[2] || "all").toLowerCase(); // "all" | "recent" | "archive"

if (!apiToken || !accountId || !namespaceId) {
  console.error("Missing required env vars: CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_KV_NAMESPACE_ID");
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

const sportsDbClient = new SportsDbClient({
  apiKey: process.env.SPORTSDB_API_KEY || "123",
  maxSubrequests: Math.max(Number(process.env.SYNC_MAX_LOOKUPS || 45), 5),
  minIntervalMs: Math.max(Number(process.env.SPORTSDB_MIN_INTERVAL_MS || (process.env.SPORTSDB_API_KEY && process.env.SPORTSDB_API_KEY !== "123" ? 650 : 2300)), 0),
});
const store = new KvBundleStore(remoteKv);

if ((mode === "all" || mode === "archive") && sportsDbClient.hasBudget(1)) {
  const archiveStats = await syncArchiveCatalogs({
    sportsDbClient,
    store,
    force: process.argv.includes("--force"),
  });
  console.log("Archive 12m KV sync complete:", JSON.stringify(archiveStats, null, 2));
}

if ((mode === "all" || mode === "recent") && manifestUrl && sportsDbClient.hasBudget(1)) {
  const replayClient = new SportsReplayClient({ manifestUrl, cacheStorage: null });
  const recentStats = await runScheduledSync({ replayClient, sportsDbClient, store });
  console.log("Recent Sports Replay KV sync complete:", JSON.stringify(recentStats, null, 2));
}
