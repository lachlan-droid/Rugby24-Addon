// Rugby24.net -> OK.ru backfill into Cloudflare KV (archive:rugby-union / archive:rugby-league).
//
//   node scripts/backfill-rugby24.mjs --days=365            # full 12-month backfill
//   node scripts/backfill-rugby24.mjs --days=7              # fast incremental (6h GitHub Action)
//   node scripts/backfill-rugby24.mjs --days=30 --enrich=200 --slow   # one-off: SportsDB posters for the last 30 days
//   node scripts/backfill-rugby24.mjs --days=7 --per-league=30 --enrich=400 --slow   # last 30 games of every genre
//   node scripts/backfill-rugby24.mjs --days=3 --round-days=365 --rounds=400 --slow   # one-off: add missing rounds to every game
//   node scripts/backfill-rugby24.mjs --from=2026-01-01 --to=2026-04-30 --competition="six nations" --enrich=60 --round-days=730 --slow
//                                                       # one season of one competition (any age); add --keep to stop the 12-month cleanup removing it
//   options: --from=YYYY-MM-DD --to=YYYY-MM-DD --competition=<regex> --keep, --rounds=N (TheSportsDB round lookups per run, default 12), --round-days=N (default refresh-days), --refresh-days=N (default min(days,30)), --max-pages=N, --include-highlights
//
// Requires CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID (KV namespace id is read from wrangler.toml
// unless CLOUDFLARE_KV_NAMESPACE_ID is set). Optional SPORTSDB_API_KEY for uncached SportsDB lookups.
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { KvBundleStore } from "../src/cache/store.js";
import { SportsDbClient } from "../src/sportsdb/client.js";
import { backfillFromRugby24 } from "../src/rugby24/backfill.js";
import { OKRU_USER_AGENT } from "../src/rugby24/client.js";

const execFileAsync = promisify(execFile);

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

function getArgValue(name, fallback = "") {
  const found = process.argv.find((a) => a.startsWith(`${name}=`));
  return found ? found.slice(name.length + 1) : fallback;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const BROWSER_HEADERS = {
  "User-Agent": OKRU_USER_AGENT,
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-GB,en;q=0.9",
};

/** Node fetch first; falls back to curl (different TLS fingerprint) when Cloudflare/uCoz blocks fetch. */
async function fetchText(url) {
  try {
    const res = await fetch(url, { headers: BROWSER_HEADERS, redirect: "follow" });
    if (res.ok) {
      const body = await res.text();
      if (!/cf-chl|challenge-platform|Just a moment\.\.\./i.test(body)) return body;
    }
  } catch {
    // fall through to curl
  }
  const args = ["-sSL", "--compressed", "--max-time", "45", "-A", BROWSER_HEADERS["User-Agent"],
    "-H", `Accept: ${BROWSER_HEADERS.Accept}`, "-H", `Accept-Language: ${BROWSER_HEADERS["Accept-Language"]}`,
    "-w", "\n__HTTP_STATUS__%{http_code}", url];
  const { stdout } = await execFileAsync("curl", args, { maxBuffer: 64 * 1024 * 1024 });
  const idx = stdout.lastIndexOf("\n__HTTP_STATUS__");
  const status = Number(stdout.slice(idx + 16));
  if (status < 200 || status >= 300) throw new Error(`HTTP ${status}`);
  return stdout.slice(0, idx);
}

await loadDevVars();

const apiToken = process.env.CLOUDFLARE_API_TOKEN || "";
const accountId = process.env.CLOUDFLARE_ACCOUNT_ID || "";
const namespaceId = process.env.CLOUDFLARE_KV_NAMESPACE_ID || (await readKvNamespaceFromWrangler());
if (!apiToken || !accountId || !namespaceId) {
  console.error("Missing required Cloudflare env vars: CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID (and KV namespace id)");
  process.exit(1);
}

const days = Math.min(Math.max(Number(getArgValue("--days", "365")) || 365, 1), 365);
const maxSportsDbLookups = Math.max(Number(getArgValue("--enrich", "25")) || 0, 0);
const maxPages = Math.max(Number(getArgValue("--max-pages", "0")) || 0, 0) || Infinity;
const delayMs = Math.max(Number(getArgValue("--delay-ms", "400")) || 0, 0);
const fullOnly = !process.argv.includes("--include-highlights");
const perLeagueRecent = Math.max(Number(getArgValue("--per-league", "0")) || 0, 0);
const maxRoundLookups = Math.max(Number(getArgValue("--rounds", "12")) || 0, 0);
const refreshDays = Math.min(Math.max(Number(getArgValue("--refresh-days", String(Math.min(days, 30)))) || 0, 0), 365);

const kvBase = `https://api.cloudflare.com/client/v4/accounts/${accountId}/storage/kv/namespaces/${namespaceId}/values`;
const remoteKv = {
  async get(key, type) {
    const res = await fetch(`${kvBase}/${encodeURIComponent(key)}`, { headers: { Authorization: `Bearer ${apiToken}` } });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`KV GET ${key} failed: HTTP ${res.status}`);
    return type === "json" ? res.json() : res.text();
  },
  async put(key, value) {
    const res = await fetch(`${kvBase}/${encodeURIComponent(key)}`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${apiToken}`, "Content-Type": "application/json" },
      body: value,
    });
    if (!res.ok) throw new Error(`KV PUT ${key} failed: HTTP ${res.status}`);
  },
};

// Always on: recent league results + match-day schedules give new games their TheSportsDB thumbnails.
// --slow: gentle pacing and wait-and-retry on rate limits (for the one-off 30-day artwork fill).
const slow = process.argv.includes("--slow");
const premiumKey = Boolean(process.env.SPORTSDB_API_KEY && process.env.SPORTSDB_API_KEY !== "123");
const sportsDbClient = new SportsDbClient({
  apiKey: process.env.SPORTSDB_API_KEY || "123",
  maxSubrequests: maxSportsDbLookups * 6 + maxRoundLookups + 60,
  minIntervalMs: slow ? 4000 : premiumKey ? 650 : 2300,
  waitOn429Ms: slow ? 60000 : 0,
});

let pageCount = 0;
const politeFetchText = async (url) => {
  if (pageCount++ > 0 && delayMs) await sleep(delayMs);
  return fetchText(url);
};

const stats = await backfillFromRugby24({
  store: new KvBundleStore(remoteKv),
  fetchText: politeFetchText,
  sportsDbClient,
  days,
  fullOnly,
  maxPages,
  maxSportsDbLookups,
  refreshDays,
  perLeagueRecent,
  maxRoundLookups,
  roundDays: Math.min(Math.max(Number(getArgValue("--round-days", String(refreshDays))) || 0, 0), 730),
  from: getArgValue("--from", ""),
  to: getArgValue("--to", ""),
  competition: getArgValue("--competition", ""),
  keep: process.argv.includes("--keep"),
  // Homepage pages catch new uploads the sitemap hasn't listed yet
  source: getArgValue("--source", "both"),
  listingPages: Math.max(Number(getArgValue("--listing-pages", "3")) || 1, 1),
  log: (line) => console.log(line),
});

console.log("\nRugby24 backfill summary:", JSON.stringify(stats, null, 2));
