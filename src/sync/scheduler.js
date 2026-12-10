import { SPORTS_CONFIG, normalizeKey } from "../sportsdb/aliases.js";
import { parseMatchItem, parseTeamSeriesItem } from "../sportsdb/parser.js";
import {
  eventBundleKey,
  shouldLookupEventRecord,
  shouldLookupTeamRecord,
  teamBundleKey,
} from "../cache/store.js";

const SPORT_PRIORITY = ["rugby", "basketball", "football", "mma"];

/**
 * Runs on Cloudflare Cron Trigger (every 20 minutes).
 * Fetches all Sports Replay catalogs, enriches uncached/stale matches & teams within
 * the SportsDB subrequest budget, harvests team badges from events, and flushes only
 * modified KV bundles.
 */
export async function runScheduledSync({
  replayClient,
  sportsDbClient,
  store,
  nowMs = Date.now(),
} = {}) {
  const stats = {
    checkedMovies: 0,
    enrichedMovies: 0,
    matchedMovies: 0,
    checkedTeams: 0,
    enrichedTeams: 0,
    matchedTeams: 0,
    kvWrites: 0,
    subrequestsUsed: 0,
    rateLimited: false,
  };
  const nowIso = new Date(nowMs).toISOString();

  // Phase 1: Movie match catalogs (Rugby prioritized first, newest matches first)
  for (const sportKey of SPORT_PRIORITY) {
    const cfg = SPORTS_CONFIG[sportKey];
    let items;
    try {
      items = await replayClient.getMovieCatalog(cfg.sourceMovieCatalog);
    } catch (error) {
      console.warn(`Sync: could not fetch ${cfg.sourceMovieCatalog} catalog: ${error.message}`);
      continue;
    }

    const bundle = await store.getEventBundle(sportKey);
    const activeIds = new Set(items.map((item) => item.id).filter(Boolean));
    await store.pruneStale(eventBundleKey(sportKey), activeIds, nowMs);

    const sorted = [...items].sort((a, b) =>
      String(b.releaseInfo || "").localeCompare(String(a.releaseInfo || "")),
    );

    for (const item of sorted) {
      if (!item?.id) continue;
      stats.checkedMovies += 1;
      if (!shouldLookupEventRecord(bundle[item.id], nowMs)) continue;
      if (!sportsDbClient.hasBudget(1)) break;

      const parsed = parseMatchItem(item, sportKey);
      const event = await sportsDbClient.lookupMatchEvent(parsed);
      if (!event && (sportsDbClient.rateLimited || !sportsDbClient.hasBudget(1))) {
        // Do not poison KV cache with "unmatched" on transient rate limit or mid-item budget cutoff
        break;
      }
      stats.enrichedMovies += 1;
      if (event) stats.matchedMovies += 1;
      await store.setEventRecord(sportKey, item.id, event, nowIso);
    }
  }

  // Phase 2: Team series catalogs (enrich partial harvested teams & missing teams)
  for (const sportKey of SPORT_PRIORITY) {
    const cfg = SPORTS_CONFIG[sportKey];
    if (!cfg.sourceSeriesCatalog || !sportsDbClient.hasBudget(1)) continue;

    let seriesItems;
    try {
      seriesItems = await replayClient.getSeriesCatalog(cfg.sourceSeriesCatalog);
    } catch (error) {
      console.warn(`Sync: could not fetch ${cfg.sourceSeriesCatalog} catalog: ${error.message}`);
      continue;
    }

    const teamBundle = await store.getTeamBundle(sportKey);
    const activeKeys = new Set();

    for (const item of seriesItems) {
      if (!item?.name) continue;
      const parsedTeam = parseTeamSeriesItem(item, sportKey);
      if (!parsedTeam.normalizedKey) continue;
      activeKeys.add(parsedTeam.normalizedKey);
      stats.checkedTeams += 1;

      const existing = teamBundle[parsedTeam.normalizedKey];
      if (!shouldLookupTeamRecord(existing, nowMs)) continue;
      if (!sportsDbClient.hasBudget(1)) break;

      const knownTeamId = existing?.team?.idTeam || "";
      const team = await sportsDbClient.lookupTeam(parsedTeam, { knownTeamId });
      if (!team && (sportsDbClient.rateLimited || !sportsDbClient.hasBudget(1))) {
        break;
      }
      stats.enrichedTeams += 1;
      if (team) stats.matchedTeams += 1;
      await store.setTeamRecord(sportKey, parsedTeam.normalizedKey, team, { partial: false, nowIso });
    }

    await store.pruneStale(teamBundleKey(sportKey), activeKeys, nowMs);
  }

  stats.kvWrites = await store.flush();
  stats.subrequestsUsed = sportsDbClient.subrequestsUsed;
  stats.rateLimited = sportsDbClient.rateLimited;
  stats.lastSportsDbStatus = sportsDbClient.lastStatus || 0;
  return stats;
}

/**
 * Lightweight background enrichment invoked via ctx.waitUntil() during live catalog requests
 * so brand-new matches get enriched right away without blocking Nuvio TV's HTTP response.
 */
export async function enrichUncachedMoviesInBackground({
  sportKey,
  sourceItems,
  sportsDbClient,
  store,
  maxItems = 3,
  nowMs = Date.now(),
} = {}) {
  const bundle = await store.getEventBundle(sportKey);
  const nowIso = new Date(nowMs).toISOString();
  let processed = 0;

  for (const item of sourceItems) {
    if (processed >= maxItems || !sportsDbClient.hasBudget(1)) break;
    if (!item?.id || !shouldLookupEventRecord(bundle[item.id], nowMs)) continue;

    const parsed = parseMatchItem(item, sportKey);
    const event = await sportsDbClient.lookupMatchEvent(parsed);
    if (!event && sportsDbClient.rateLimited) break;
    await store.setEventRecord(sportKey, item.id, event, nowIso);
    processed += 1;
  }

  if (processed > 0) {
    await store.flush();
  }
  return processed;
}

export function findTeamInBundle(teamBundle, rawTeamName, sportKey) {
  const parsed = parseTeamSeriesItem({ name: rawTeamName }, sportKey);
  if (!parsed.normalizedKey) return null;
  if (teamBundle[parsed.normalizedKey]?.team) return teamBundle[parsed.normalizedKey].team;

  // Secondary match: e.g. "bath rugby" vs "bath" or "france rugby" vs "france"
  const needle = normalizeKey(parsed.cleanName);
  for (const [key, record] of Object.entries(teamBundle || {})) {
    if (!record?.team) continue;
    if (key === `${needle} rugby` || key === `${needle} rugby league` || `${key} rugby` === needle) {
      return record.team;
    }
  }
  return null;
}
