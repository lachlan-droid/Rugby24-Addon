// Draws one match card to a PNG file using the crests and logos already stored in KV, e.g.
//   node scripts/preview-card.mjs --home="Reds" --away="Force" --league="Super Rugby"
// Nothing is written to KV.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createRequire } from "node:module";
import { initWasm, Resvg } from "@resvg/resvg-wasm";
import { archiveBundleKey } from "../src/cache/store.js";
import { buildRugbyCardSvg, fetchBadgeDataUri } from "../src/poster/svg.js";
import { CARD_ARCHIVE_KEYS, buildBadgeIndex, cardInputsFor } from "../src/poster/card.js";

const argValue = (name, fallback = "") => {
  const found = process.argv.find((a) => a.startsWith(`${name}=`));
  return found ? found.slice(name.length + 1) : fallback;
};

try {
  const raw = await readFile(join(process.cwd(), ".dev.vars"), "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, "");
  }
} catch {
  // optional
}
const wrangler = await readFile(join(process.cwd(), "wrangler.toml"), "utf8").catch(() => "");
const namespaceId = process.env.CLOUDFLARE_KV_NAMESPACE_ID
  || (wrangler.match(/binding\s*=\s*"SPORTSDB_CACHE"[\s\S]*?id\s*=\s*"([a-f0-9]+)"/i) || [])[1] || "";
const apiToken = process.env.CLOUDFLARE_API_TOKEN || "";
const accountId = process.env.CLOUDFLARE_ACCOUNT_ID || "";

const bundles = {};
if (apiToken && accountId && namespaceId) {
  const base = `https://api.cloudflare.com/client/v4/accounts/${accountId}/storage/kv/namespaces/${namespaceId}/values`;
  for (const key of CARD_ARCHIVE_KEYS) {
    const res = await fetch(`${base}/${encodeURIComponent(archiveBundleKey(key))}`, { headers: { Authorization: `Bearer ${apiToken}` } });
    bundles[key] = res.ok ? await res.json() : {};
  }
} else {
  console.warn("No Cloudflare credentials found: drawing without stored crests.");
}

const archiveKey = process.argv.includes("--league-rugby") ? "rugby-league" : "rugby-union";
const event = { strHomeTeam: argValue("--home", "Reds"), strAwayTeam: argValue("--away", "Force"), strLeague: argValue("--league", "Super Rugby") };
const inputs = cardInputsFor(event, archiveKey, buildBadgeIndex(bundles));
const [homeBadgeDataUri, awayBadgeDataUri, leagueBadgeDataUri] = await Promise.all(
  [inputs.homeBadgeUrl, inputs.awayBadgeUrl, inputs.leagueBadgeUrl].map((u) => fetchBadgeDataUri(u, fetch, "medium")),
);
console.log({ home: inputs.homeBadgeUrl || "(none)", away: inputs.awayBadgeUrl || "(none)", logo: inputs.leagueBadgeUrl || "(none)" });

const require = createRequire(import.meta.url);
await initWasm(await readFile(require.resolve("@resvg/resvg-wasm/index_bg.wasm")));
const font = await readFile(join(process.cwd(), "assets/fonts/Oswald-SemiBold.ttf"));
const png = new Resvg(buildRugbyCardSvg({ ...inputs, homeBadgeDataUri, awayBadgeDataUri, leagueBadgeDataUri }), {
  fitTo: { mode: "width", value: 1280 },
  font: { fontBuffers: [font], defaultFontFamily: "Oswald", loadSystemFonts: false },
}).render().asPng();
const out = argValue("--out", "card-preview.png");
await writeFile(out, png);
console.log(`Saved ${out}`);
