import { normalizeKey } from "../sportsdb/aliases.js";

export const CACHE_SCHEMA_VERSION = 1;
const MATCHED_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const MISSING_THUMB_RETRY_MS = 24 * 60 * 60 * 1000; // 24 hours (re-check in case community uploads thumb)
const UNMATCHED_RETRY_MS = 24 * 60 * 60 * 1000; // 24 hours
const STALE_PRUNE_MS = 120 * 24 * 60 * 60 * 1000; // 120 days

export function eventBundleKey(sportKey) {
  return `events:${sportKey}`;
}

export function teamBundleKey(sportKey) {
  return `teams:${sportKey}`;
}

export function shouldLookupEventRecord(record, nowMs = Date.now()) {
  if (!record || record.schemaVersion !== CACHE_SCHEMA_VERSION) return true;
  const checkedAt = Date.parse(record.checkedAt || "");
  if (!Number.isFinite(checkedAt)) return true;
  const age = nowMs - checkedAt;

  if (record.status === "matched" && record.event) {
    // If matched WITH a thumbnail, keep for 30 days.
    if (record.event.strThumb) return age >= MATCHED_TTL_MS;
    // If matched WITHOUT a thumbnail, keep metadata but retry once after 24h in case artwork was added.
    return age >= MISSING_THUMB_RETRY_MS;
  }
  return age >= UNMATCHED_RETRY_MS;
}

export function shouldLookupTeamRecord(record, nowMs = Date.now()) {
  if (!record || record.schemaVersion !== CACHE_SCHEMA_VERSION) return true;
  const checkedAt = Date.parse(record.checkedAt || "");
  if (!Number.isFinite(checkedAt)) return true;
  const age = nowMs - checkedAt;

  if (record.status === "matched" && record.team) {
    // If we only harvested basic badge from an event (no stadium/fanart yet), allow enriching once via lookupteam.
    if (record.partial) return age >= 60 * 60 * 1000; // 1 hour
    return age >= MATCHED_TTL_MS;
  }
  return age >= UNMATCHED_RETRY_MS;
}

export class KvBundleStore {
  constructor(kvNamespace) {
    this.kv = kvNamespace || null;
    this.memory = new Map();
    this.dirtyKeys = new Set();
  }

  async loadBundle(key) {
    if (this.memory.has(key)) return this.memory.get(key);
    let data = {};
    if (this.kv) {
      try {
        const raw = await this.kv.get(key, "json");
        if (raw && typeof raw === "object" && !Array.isArray(raw)) {
          data = raw;
        }
      } catch {
        data = {};
      }
    }
    this.memory.set(key, data);
    return data;
  }

  async getEventBundle(sportKey) {
    return this.loadBundle(eventBundleKey(sportKey));
  }

  async getTeamBundle(sportKey) {
    return this.loadBundle(teamBundleKey(sportKey));
  }

  async setEventRecord(sportKey, itemId, event, nowIso = new Date().toISOString()) {
    const key = eventBundleKey(sportKey);
    const bundle = await this.loadBundle(key);
    const prev = bundle[itemId];
    const next = event
      ? {
          status: "matched",
          schemaVersion: CACHE_SCHEMA_VERSION,
          checkedAt: nowIso,
          event,
        }
      : {
          // Never wipe out previously matched metadata on a transient retry miss
          ...(prev?.status === "matched" && prev.event
            ? { status: "matched", event: prev.event }
            : { status: "unmatched", event: null }),
          schemaVersion: CACHE_SCHEMA_VERSION,
          checkedAt: nowIso,
        };
    bundle[itemId] = next;
    this.dirtyKeys.add(key);

    // Harvest team badges & IDs from matched events into the team bundle for free!
    if (event) {
      await this.harvestTeamsFromEvent(sportKey, event, nowIso);
    }
    return next;
  }

  async setTeamRecord(sportKey, teamKey, team, { partial = false, nowIso = new Date().toISOString() } = {}) {
    const key = teamBundleKey(sportKey);
    const bundle = await this.loadBundle(key);
    const prev = bundle[teamKey];
    if (partial && prev?.status === "matched" && !prev.partial) {
      // Already fully enriched — don't downgrade to partial
      return prev;
    }
    const next = team
      ? {
          status: "matched",
          partial,
          schemaVersion: CACHE_SCHEMA_VERSION,
          checkedAt: nowIso,
          team,
        }
      : {
          ...(prev?.status === "matched" && prev.team
            ? { status: "matched", partial: prev.partial, team: prev.team }
            : { status: "unmatched", partial: false, team: null }),
          schemaVersion: CACHE_SCHEMA_VERSION,
          checkedAt: nowIso,
        };
    bundle[teamKey] = next;
    this.dirtyKeys.add(key);
    return next;
  }

  async harvestTeamsFromEvent(sportKey, event, nowIso = new Date().toISOString()) {
    if (sportKey === "mma") return;
    const sides = [
      { id: event.idHomeTeam, name: event.strHomeTeam, badge: event.strHomeTeamBadge },
      { id: event.idAwayTeam, name: event.strAwayTeam, badge: event.strAwayTeamBadge },
    ];
    for (const side of sides) {
      if (!side.name || (!side.id && !side.badge)) continue;
      const tKey = normalizeKey(side.name);
      if (!tKey) continue;
      await this.setTeamRecord(
        sportKey,
        tKey,
        {
          idTeam: side.id || "",
          strTeam: side.name,
          strSport: event.strSport || "",
          strLeague: event.strLeague || "",
          idLeague: event.idLeague || "",
          strStadium: "",
          strCountry: event.strCountry || "",
          strBadge: side.badge || "",
          strBanner: "",
          strFanart1: "",
          strStadiumThumb: "",
          strDescriptionEN: "",
        },
        { partial: true, nowIso },
      );
    }
  }

  async pruneStale(key, activeIds = new Set(), nowMs = Date.now()) {
    const bundle = await this.loadBundle(key);
    let pruned = 0;
    for (const [id, record] of Object.entries(bundle)) {
      if (activeIds.has(id)) continue;
      const checkedAt = Date.parse(record?.checkedAt || "");
      if (Number.isFinite(checkedAt) && nowMs - checkedAt > STALE_PRUNE_MS) {
        delete bundle[id];
        pruned += 1;
      }
    }
    if (pruned > 0) this.dirtyKeys.add(key);
    return pruned;
  }

  async flush() {
    if (!this.kv || !this.dirtyKeys.size) {
      const count = this.dirtyKeys.size;
      this.dirtyKeys.clear();
      return count;
    }
    let written = 0;
    for (const key of this.dirtyKeys) {
      const value = this.memory.get(key);
      if (value) {
        await this.kv.put(key, JSON.stringify(value));
        written += 1;
      }
    }
    this.dirtyKeys.clear();
    return written;
  }
}
