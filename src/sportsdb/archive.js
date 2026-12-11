import { ARCHIVE_KEYS, ARCHIVE_SPORTS, CATALOG_ARCHIVE_KEYS, seasonsForLast12Months } from "./leagues.js";
import { archiveBundleKey } from "../cache/store.js";

const LEAGUE_REFRESH_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours per league+season
const ROLLING_DAYS = 365;

export function isWithinLast12Months(dateEvent, nowMs = Date.now()) {
  if (!dateEvent || !/^\d{4}-\d{2}-\d{2}$/.test(dateEvent)) return false;
  const eventMs = Date.parse(`${dateEvent}T00:00:00Z`);
  if (!Number.isFinite(eventMs)) return false;
  const todayEndMs = nowMs + 12 * 60 * 60 * 1000; // small timezone cushion for matches that just finished
  const cutoffMs = nowMs - ROLLING_DAYS * 86400000;
  return eventMs >= cutoffMs && eventMs <= todayEndMs;
}

/** Older than 12 months, unless one of its streams was imported with `keep` (an older season on purpose). */
export function isExpiredRecord(record, nowMs = Date.now()) {
  if ((record?.streams || []).some((s) => s?.keep)) return false;
  return !isWithinLast12Months(record?.event?.dateEvent, nowMs);
}

/**
 * Syncs 12-month season schedules from TheSportsDB into bundled KV keys (`archive:<key>`).
 * Throttles each league+season to once every 6 hours and respects the client subrequest budget.
 */
export async function syncArchiveCatalogs({
  sportsDbClient,
  store,
  nowMs = Date.now(),
  archiveKeys = CATALOG_ARCHIVE_KEYS,
  force = false,
} = {}) {
  const nowDate = new Date(nowMs);
  const nowIso = nowDate.toISOString();
  const archiveMeta = await store.getArchiveMeta();

  const stats = {
    leagueSeasonsChecked: 0,
    leagueSeasonsFetched: 0,
    eventsStored: 0,
    eventsPruned: 0,
    kvWrites: 0,
    subrequestsUsed: 0,
    rateLimited: false,
    lastSportsDbStatus: 0,
  };

  for (const archiveKey of archiveKeys) {
    const cfg = ARCHIVE_SPORTS[archiveKey];
    if (!cfg) continue;

    for (const league of cfg.leagues) {
      const seasons = seasonsForLast12Months(league.seasonType, nowDate);
      for (const season of seasons) {
        const metaKey = `${league.id}:${season}`;
        stats.leagueSeasonsChecked += 1;

        const lastSyncedMs = Date.parse(archiveMeta[metaKey] || "");
        if (!force && Number.isFinite(lastSyncedMs) && nowMs - lastSyncedMs < LEAGUE_REFRESH_TTL_MS) {
          continue;
        }
        if (!sportsDbClient.hasBudget(1)) break;

        const events = await sportsDbClient.fetchEventsBySeason(league.id, season);
        if (events === null) {
          if (sportsDbClient.rateLimited) break;
          continue;
        }

        stats.leagueSeasonsFetched += 1;
        for (const ev of events) {
          if (!isWithinLast12Months(ev.dateEvent, nowMs)) continue;
          // Ensure canonical league name is populated if API omitted it
          if (!ev.strLeague) ev.strLeague = league.name;
          await store.setArchiveEvent(archiveKey, cfg.sportKey, ev, nowIso);
          stats.eventsStored += 1;
        }
        await store.markArchiveLeagueSynced(metaKey, nowIso);
      }
      if (!sportsDbClient.hasBudget(1)) break;
    }

    // Prune archive events older than 365 days
    const bundleKey = archiveBundleKey(archiveKey);
    const bundle = await store.getArchiveBundle(archiveKey);
    for (const [idEvent, record] of Object.entries(bundle)) {
      if (isExpiredRecord(record, nowMs)) {
        delete bundle[idEvent];
        store.recordDelete(bundleKey, idEvent);
        stats.eventsPruned += 1;
      }
    }

    if (!sportsDbClient.hasBudget(1)) break;
  }

  stats.kvWrites = await store.flush();
  stats.subrequestsUsed = sportsDbClient.subrequestsUsed;
  stats.rateLimited = sportsDbClient.rateLimited;
  stats.lastSportsDbStatus = sportsDbClient.lastStatus || 0;
  return stats;
}

export async function findArchiveEventById(store, idEvent) {
  for (const archiveKey of ARCHIVE_KEYS) {
    const bundle = await store.getArchiveBundle(archiveKey);
    if (bundle[idEvent]?.event) {
      return {
        archiveKey,
        event: bundle[idEvent].event,
        streams: Array.isArray(bundle[idEvent].streams) ? bundle[idEvent].streams : [],
      };
    }
  }
  return null;
}
