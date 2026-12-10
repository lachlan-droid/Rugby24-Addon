import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { SPORTS_CONFIG } from "../src/sportsdb/aliases.js";
import { SportsDbClient } from "../src/sportsdb/client.js";
import { parseMatchItem } from "../src/sportsdb/parser.js";
import { SportsReplayClient } from "../src/sports-replay/client.js";
import { buildMatchMeta } from "../src/stremio/mapper.js";

async function loadDevVars() {
  try {
    const raw = await readFile(join(process.cwd(), ".dev.vars"), "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
      if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, "");
    }
  } catch {
    // .dev.vars is optional
  }
}

await loadDevVars();

const manifestUrl = process.env.SPORTS_REPLAY_MANIFEST;
if (!manifestUrl) {
  console.error("Set SPORTS_REPLAY_MANIFEST in .dev.vars or environment before running `npm run test:live`.");
  process.exit(1);
}

const sportArg = (process.argv[2] || "rugby").toLowerCase();
const limit = Math.max(Number(process.argv[3] || 8), 1);
const cfg = SPORTS_CONFIG[sportArg];
if (!cfg) {
  console.error(`Unknown sport '${sportArg}'. Use one of: ${Object.keys(SPORTS_CONFIG).join(", ")}`);
  process.exit(1);
}

const replay = new SportsReplayClient({ manifestUrl, cacheStorage: null });
const sportsDb = new SportsDbClient({
  apiKey: process.env.SPORTSDB_API_KEY || "123",
  maxSubrequests: 40,
  minIntervalMs: Number(process.env.SPORTSDB_MIN_INTERVAL_MS ?? 2200),
});

const items = await replay.getMovieCatalog(cfg.sourceMovieCatalog);
const sample = items.slice(0, limit);
console.log(`Testing ${sample.length}/${items.length} live '${sportArg}' items against TheSportsDB...\n`);

let matched = 0;
let withThumb = 0;

for (const item of sample) {
  const parsed = parseMatchItem(item, sportArg);
  const event = await sportsDb.lookupMatchEvent(parsed);
  if (event) {
    matched += 1;
    if (event.strThumb) withThumb += 1;
  }
  const { meta, category } = buildMatchMeta(item, event, sportArg, {
    origin: "https://example.workers.dev",
  });
  console.log(`- [${event ? "MATCH" : "MISS "}] ${meta.name}`);
  console.log(`    Competition: ${meta.genres.join(" / ")} (Row: ${category})`);
  console.log(`    Date: ${meta.releaseInfo} | Artwork: ${event?.strThumb ? "SportsDB Thumb" : "Generated SVG Card"}`);
  console.log(`    Logo: ${meta.logo ? "League Badge" : "None"} | Venue: ${event?.strVenue || "—"}`);
}

console.log(`\nSummary: ${matched}/${sample.length} matched (${withThumb} with SportsDB thumbs, ${sample.length - withThumb} using SVG fallback), ${sportsDb.subrequestsUsed} SportsDB requests used.`);
