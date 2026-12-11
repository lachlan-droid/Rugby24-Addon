import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { KvBundleStore } from "../src/cache/store.js";
import { SportsDbClient } from "../src/sportsdb/client.js";
import { BACKFILL_QUERIES, backfillSportFromNzbFinder } from "../src/nzbfinder/backfill.js";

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

async function readKvNamespaceFromWrangler() {
  try {
    const raw = await readFile(join(process.cwd(), "wrangler.toml"), "utf8");
    const m = raw.match(/binding\s*=\s*"SPORTSDB_CACHE"[\s\S]*?id\s*=\s*"([a-f0-9]+)"/i);
    return m ? m[1] : "";
  } catch {
    return "";
  }
}

function getArgValue(prefix, fallback = "") {
  const found = process.argv.find((a) => a.startsWith(`${prefix}=`));
  return found ? found.slice(prefix.length + 1) : fallback;
}

await loadDevVars();

const apiToken = process.env.CLOUDFLARE_API_TOKEN || "";
const accountId = process.env.CLOUDFLARE_ACCOUNT_ID || "";
const namespaceId = process.env.CLOUDFLARE_KV_NAMESPACE_ID || (await readKvNamespaceFromWrangler());

let nzbApiKey = process.env.NEWZNAB_API_KEY || "";
if (!nzbApiKey && process.env.CUSTOM_INDEXERS_JSON) {
  try {
    const parsed = JSON.parse(process.env.CUSTOM_INDEXERS_JSON);
    nzbApiKey = parsed.find((x) => x?.apiKey)?.apiKey || "";
  } catch {
    // ignore
  }
}

if (!apiToken || !accountId || !namespaceId) {
  console.error("Missing required Cloudflare env vars: CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_KV_NAMESPACE_ID");
  process.exit(1);
}
if (!nzbApiKey) {
  console.error("Missing required NZBFinder env var: NEWZNAB_API_KEY");
  process.exit(1);
}

const targetArg = (process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : "all").toLowerCase();
// Rugby comes only from Rugby24 (instant OK.ru streams); Usenet is never used for it.
const RUGBY24_ONLY = new Set(["rugby-union", "rugby-league"]);
const allSports = Object.keys(BACKFILL_QUERIES).filter((s) => !RUGBY24_ONLY.has(s));
const requested = targetArg === "all" ? allSports : targetArg.split(",").map((s) => s.trim());
for (const s of requested) if (RUGBY24_ONLY.has(s)) console.log(`Skipping ${s}: rugby comes from Rugby24 only.`);
const sports = requested.filter((s) => allSports.includes(s));
if (!sports.length && requested.every((s) => RUGBY24_ONLY.has(s))) process.exit(0);

if (!sports.length) {
  console.error(`Unknown sport target "${targetArg}". Valid targets: all, ${allSports.join(", ")}`);
  process.exit(1);
}

const maxAgeDays = Math.max(Number(getArgValue("--days", "365")) || 365, 1);
const pagesRaw = getArgValue("--pages", "");
const maxPagesOverride = pagesRaw ? Math.max(Number(pagesRaw) || 1, 1) : null;
const maxSportsDbLookups = Math.max(Number(getArgValue("--enrich", "0")) || 0, 0);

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

const sportsDbClient = maxSportsDbLookups > 0
  ? new SportsDbClient({
      apiKey: process.env.SPORTSDB_API_KEY || "123",
      maxSubrequests: maxSportsDbLookups * sports.length + 4,
      minIntervalMs: process.env.SPORTSDB_API_KEY && process.env.SPORTSDB_API_KEY !== "123" ? 650 : 2300,
    })
  : null;

const store = new KvBundleStore(remoteKv);
const summary = [];

for (const archiveKey of sports) {
  const stats = await backfillSportFromNzbFinder({
    archiveKey,
    apiKey: nzbApiKey,
    store,
    sportsDbClient,
    maxAgeDays,
    maxPagesOverride,
    maxSportsDbLookups,
  });
  summary.push(stats);
  console.log(
    `[${archiveKey}] fetched=${stats.fetchedReleases} valid=${stats.validReleases} matches=${stats.groupedMatches} playable=${stats.totalPlayable}/${stats.totalEvents} pruned=${stats.pruned} enriched=${stats.sportsDbEnriched}`,
  );
}

console.log("\nBackfill summary:", JSON.stringify(summary, null, 2));
