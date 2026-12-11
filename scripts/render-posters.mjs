// Draws a PNG match card (team crests either side, competition logo below) for every rugby game
// TheSportsDB has no thumbnail for, and stores it in KV for the Worker to serve. Rendering takes
// ~60ms of CPU per card, more than the Worker's free plan allows, so it runs here instead
// (GitHub Actions every hour, or `npm run posters` on a Mac).
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createRequire } from "node:module";
import { initWasm, Resvg } from "@resvg/resvg-wasm";
import { archiveBundleKey } from "../src/cache/store.js";
import { buildRugbyCardSvg, fetchBadgeDataUri } from "../src/poster/svg.js";
import {
  CARD_ARCHIVE_KEYS,
  POSTER_INDEX_KEY,
  buildBadgeIndex,
  cardInputsFor,
  gamesNeedingCards,
  posterKvKey,
} from "../src/poster/card.js";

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

const argValue = (name, fallback) => {
  const found = process.argv.find((a) => a.startsWith(`${name}=`));
  return found ? found.slice(name.length + 1) : fallback;
};

await loadDevVars();
const apiToken = process.env.CLOUDFLARE_API_TOKEN || "";
const accountId = process.env.CLOUDFLARE_ACCOUNT_ID || "";
const namespaceId = process.env.CLOUDFLARE_KV_NAMESPACE_ID || (await readKvNamespaceFromWrangler());
if (!apiToken || !accountId || !namespaceId) {
  console.error("Missing Cloudflare env vars: CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID (and the KV namespace id in wrangler.toml)");
  process.exit(1);
}

// KV writes are limited to 1,000 a day on the free plan, shared with the Worker's own syncs.
const maxRenders = Math.max(Number(argValue("--max", "300")) || 0, 0);
const force = process.argv.includes("--force");

const kvBase = `https://api.cloudflare.com/client/v4/accounts/${accountId}/storage/kv/namespaces/${namespaceId}/values`;
const auth = { Authorization: `Bearer ${apiToken}` };
const kv = {
  async getJson(key) {
    const res = await fetch(`${kvBase}/${encodeURIComponent(key)}`, { headers: auth });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`KV GET ${key} failed: HTTP ${res.status}`);
    return res.json();
  },
  async put(key, body, contentType) {
    const res = await fetch(`${kvBase}/${encodeURIComponent(key)}`, {
      method: "PUT",
      headers: { ...auth, "Content-Type": contentType },
      body,
    });
    if (!res.ok) throw new Error(`KV PUT ${key} failed: HTTP ${res.status}`);
  },
  async delete(key) {
    const res = await fetch(`${kvBase}/${encodeURIComponent(key)}`, { method: "DELETE", headers: auth });
    if (!res.ok && res.status !== 404) throw new Error(`KV DELETE ${key} failed: HTTP ${res.status}`);
  },
};

const require = createRequire(import.meta.url);
await initWasm(await readFile(require.resolve("@resvg/resvg-wasm/index_bg.wasm")));
const font = await readFile(join(process.cwd(), "assets/fonts/Oswald-SemiBold.ttf"));
const renderPng = (svg) =>
  new Resvg(svg, {
    fitTo: { mode: "width", value: 1280 },
    font: { fontBuffers: [font], defaultFontFamily: "Oswald", loadSystemFonts: false },
  }).render().asPng();

const bundles = {};
for (const key of CARD_ARCHIVE_KEYS) bundles[key] = (await kv.getJson(archiveBundleKey(key))) || {};
const badgeIndex = buildBadgeIndex(bundles);
const posterIndex = (await kv.getJson(POSTER_INDEX_KEY)) || {};

const badgeCache = new Map();
const badge = (url) => {
  if (!url) return Promise.resolve("");
  if (!badgeCache.has(url)) badgeCache.set(url, fetchBadgeDataUri(url, fetch, "medium"));
  return badgeCache.get(url);
};

const games = gamesNeedingCards(bundles);
const wanted = new Set();
const stats = { gamesWithoutThumbnail: games.length, rendered: 0, upToDate: 0, deferred: 0, removed: 0, failed: 0 };
let indexChanged = false;

// Newest first, so a capped run covers the games people are most likely to open.
games.sort((a, b) => String(b.event.dateEvent || "").localeCompare(String(a.event.dateEvent || "")));
for (const game of games) {
  const indexKey = `${game.archiveKey}:${game.id}`;
  wanted.add(indexKey);
  const inputs = cardInputsFor(game.event, game.archiveKey, badgeIndex);
  if (!force && posterIndex[indexKey] === inputs.signature) {
    stats.upToDate += 1;
    continue;
  }
  if (stats.rendered >= maxRenders) {
    stats.deferred += 1;
    continue;
  }
  try {
    const [homeBadgeDataUri, awayBadgeDataUri, leagueBadgeDataUri] = await Promise.all([
      badge(inputs.homeBadgeUrl),
      badge(inputs.awayBadgeUrl),
      badge(inputs.leagueBadgeUrl),
    ]);
    const png = renderPng(buildRugbyCardSvg({ ...inputs, homeBadgeDataUri, awayBadgeDataUri, leagueBadgeDataUri }));
    await kv.put(posterKvKey(game.archiveKey, game.id), png, "image/png");
    posterIndex[indexKey] = inputs.signature;
    indexChanged = true;
    stats.rendered += 1;
    const missing = [!homeBadgeDataUri && game.event.strHomeTeam, !awayBadgeDataUri && game.event.strAwayTeam, !leagueBadgeDataUri && "logo"].filter(Boolean);
    console.log(`card: ${game.event.dateEvent} ${game.event.strEvent || game.id}${missing.length ? `  (no crest/logo: ${missing.join(", ")})` : ""}`);
  } catch (error) {
    stats.failed += 1;
    console.warn(`card failed: ${game.id}: ${error.message}`);
  }
}

// Games that now have a TheSportsDB thumbnail (or were removed) no longer need their card.
for (const indexKey of Object.keys(posterIndex)) {
  if (wanted.has(indexKey)) continue;
  const [archiveKey, ...rest] = indexKey.split(":");
  try {
    await kv.delete(posterKvKey(archiveKey, rest.join(":")));
    delete posterIndex[indexKey];
    indexChanged = true;
    stats.removed += 1;
  } catch (error) {
    console.warn(`remove failed: ${indexKey}: ${error.message}`);
  }
}

if (indexChanged) await kv.put(POSTER_INDEX_KEY, JSON.stringify(posterIndex), "application/json");
console.log("\nMatch card summary:", JSON.stringify(stats, null, 2));
