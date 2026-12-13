import { normalizeKey } from "../sportsdb/aliases.js";
import { isExpiredRecord } from "../sportsdb/archive.js";
import { ARCHIVE_SPORTS, displayLeagueName } from "../sportsdb/leagues.js";
import { sanitizeEventRecord, teamsAgree } from "../sportsdb/client.js";
import { archiveBundleKey } from "../cache/store.js";
import { archiveRoundLabel } from "../stremio/mapper.js";
import { scoreReleaseMatch } from "../torbox/matcher.js";
import {
  RUGBY24_SITEMAP_URL,
  extractOkRuIds,
  parseRugby24Url,
  parseSitemapXml,
  parseListingLinks,
  rugby24ListingUrl,
} from "./client.js";

export const RUGBY24_ARCHIVE_KEYS = ["rugby-union", "rugby-league"];

const isStubId = (id) => /^(?:r24|nzb)-/.test(String(id || ""));
const RUGBY24_TITLE_BASE = "https://rugby24.net/";
const slugifyTitle = (title = "") => String(title).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const isUsenetOnly = (rec) => !(rec?.streams || []).some((s) => s?.kind === "okru");

function shiftDate(date, days) {
  const t = Date.parse(`${String(date || "").slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(t) ? new Date(t + days * 86400000).toISOString().slice(0, 10) : date;
}

function gapDays(a, b) {
  const ta = Date.parse(`${String(a || "").slice(0, 10)}T00:00:00Z`);
  const tb = Date.parse(`${String(b || "").slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(ta) || !Number.isFinite(tb)) return Infinity;
  return Math.abs(ta - tb) / 86400000;
}

/**
 * Usenet-only stand-ins are dated by upload day, often 1-4 days after the game. When the same
 * fixture already exists (real TheSportsDB event preferred), fold the Usenet streams into it.
 */
export async function mergeUsenetDuplicates(store, nowIso = new Date().toISOString(), log = () => {}) {
  let merged = 0;
  for (const key of RUGBY24_ARCHIVE_KEYS) {
    const bundle = await store.getArchiveBundle(key);
    for (const [id, rec] of Object.entries(bundle)) {
      if (!isStubId(id) || !rec?.event || !isUsenetOnly(rec) || !bundle[id]) continue;
      const ev = rec.event;
      const probe = { sportKey: "rugby", homeTeam: ev.strHomeTeam, awayTeam: ev.strAwayTeam, cleanTitle: ev.strEvent, league: ev.strLeague || "" };
      let best = null;
      for (const [otherId, other] of Object.entries(bundle)) {
        if (otherId === id || !other?.event) continue;
        const gap = gapDays(other.event.dateEvent, ev.dateEvent);
        if (gap > 4 || !teamsAgree(probe, other.event)) continue;
        const weight = (isStubId(otherId) ? 0 : 10) + (isUsenetOnly(other) ? 0 : 5) - gap;
        if (!best || weight > best.weight) best = { otherId, other, weight };
      }
      if (!best) continue;
      const streams = [...(best.other.streams || []), ...(rec.streams || [])].slice(0, 10);
      await store.setArchiveEvent(key, "rugby", best.other.event, nowIso, streams);
      delete bundle[id];
      store.recordDelete(archiveBundleKey(key), id);
      merged += 1;
      log(`Merged duplicate: ${ev.strEvent} (${ev.dateEvent}, Usenet) into ${best.other.event.strEvent} (${best.other.event.dateEvent})`);
    }
  }
  return merged;
}

// Long-form documentary / kids-TV junk that has leaked into archive bundles from loose Usenet matches.
const JUNK_EVENT_RE = /\b(?:all heart|golden cobra|fimbles|documentary|dvd)\b/i;

const DAY_MS = 86400000;

function daysBetween(a, b) {
  const ma = Date.parse(`${a}T00:00:00Z`);
  const mb = Date.parse(`${b}T00:00:00Z`);
  if (!Number.isFinite(ma) || !Number.isFinite(mb)) return Infinity;
  return Math.abs(ma - mb) / DAY_MS;
}

export function isWithinDays(dateEvent, days, nowMs = Date.now()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateEvent || ""))) return false;
  const ms = Date.parse(`${dateEvent}T00:00:00Z`);
  return ms >= nowMs - days * DAY_MS && ms <= nowMs + DAY_MS / 2;
}

/** Filters parsed sitemap entries down to recent, real full-match replays (newest first). */
export function selectRugby24Matches(sitemapEntries = [], { days = 365, fullOnly = true, nowMs = Date.now(), maxLastmodAgeDays = null, from = "", to = "", competition = "" } = {}) {
  // A fixed date range (from/to) replaces the rolling window, so older seasons can be imported on purpose
  const competitionRe = competition ? new RegExp(competition, "i") : null;
  const seen = new Set();
  const out = [];
  // Cheap pre-filter (used inside the Worker to stay within CPU limits): skip pages not modified recently
  const lastmodCutoff = maxLastmodAgeDays ? new Date(nowMs - maxLastmodAgeDays * DAY_MS).toISOString().slice(0, 10) : "";
  for (const entry of sitemapEntries) {
    if (lastmodCutoff && entry.lastmod && entry.lastmod.slice(0, 10) < lastmodCutoff) continue;
    const parsed = parseRugby24Url(entry.url, { lastmod: entry.lastmod });
    if (parsed.isJunk) continue;
    if (!parsed.homeTeam || !parsed.awayTeam) continue;
    if (fullOnly && !parsed.isFullMatch) continue;
    if (from || to) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(parsed.dateEvent)) continue;
      if (from && parsed.dateEvent < from) continue;
      if (to && parsed.dateEvent > to) continue;
    } else if (!isWithinDays(parsed.dateEvent, Math.min(days, 365), nowMs)) continue;
    if (competitionRe && !competitionRe.test(`${parsed.competition} ${parsed.league}`)) continue;
    if (seen.has(parsed.url)) continue;
    seen.add(parsed.url);
    out.push(parsed);
  }
  return out.sort((a, b) => b.dateEvent.localeCompare(a.dateEvent));
}

/** Finds the archive record (SportsDB preferred over stubs) for the same fixture within ±2 days. */
export function findMatchingArchiveEvent(bundle = {}, match, { excludeStubs = false } = {}) {
  const title = `${match.homeTeam} v ${match.awayTeam}${match.league ? ` ${match.league}` : ""}`;
  const strict = {
    sportKey: "rugby",
    homeTeam: match.homeTeam,
    awayTeam: match.awayTeam,
    cleanTitle: title,
    league: match.league || "",
  };
  let best = null;
  for (const [id, rec] of Object.entries(bundle || {})) {
    const ev = rec?.event;
    if (!ev?.strHomeTeam || !ev?.strAwayTeam) continue;
    if (excludeStubs && /^(?:nzb|r24)-/.test(id)) continue;
    const gap = daysBetween(ev.dateEvent, match.dateEvent);
    if (gap > 2) continue;
    const score = scoreReleaseMatch(title, ev, "rugby");
    if (score < 0.72) continue;
    if (!isStubId(id) && !teamsAgree(strict, ev)) continue;
    const isStub = /^(?:nzb|r24)-/.test(id);
    const weight = score * 10 - gap - (isStub ? 5 : 0);
    if (!best || weight > best.weight) best = { id, rec, weight };
  }
  return best ? { idEvent: best.id, record: best.rec } : null;
}

export function buildOkRuStreamEntry(match, videoId) {
  return {
    kind: "okru",
    videoId: String(videoId),
    title: `${match.title} • ${match.competition}${match.round ? ` ${match.round}` : ""} • ${match.dateEvent}`,
    sourceName: "Rugby24 (OK.ru)",
    pageUrl: match.url,
    replayType: "full",
    quality: "1080p",
    fps: "",
    broadcaster: "",
  };
}

function buildStubEvent(match) {
  const idEvent = `r24-${normalizeKey(`${match.homeTeam} ${match.awayTeam} ${match.dateEvent}`).replace(/\s+/g, "-")}`.slice(0, 96);
  return {
    idEvent,
    strEvent: match.title,
    strSport: "Rugby",
    strLeague: match.league,
    idLeague: "",
    strSeason: match.dateEvent.slice(0, 4),
    intRound: "",
    dateEvent: match.dateEvent,
    strTime: "",
    strVenue: "",
    strCountry: "",
    strHomeTeam: match.homeTeam,
    strAwayTeam: match.awayTeam,
    idHomeTeam: "",
    idAwayTeam: "",
    strThumb: "",
    strBanner: "",
    strLeagueBadge: "",
    strHomeTeamBadge: "",
    strAwayTeamBadge: "",
    strVideo: "",
    strDescriptionEN: "",
  };
}

/** OK.ru first (instant), then everything else in its existing order. */
export function mergeOkRuStream(existing = [], entry) {
  const others = (Array.isArray(existing) ? existing : []).filter(
    (s) => !(s?.kind === "okru" && (s.videoId === entry.videoId || s.pageUrl === entry.pageUrl)),
  );
  const okru = others.filter((s) => s?.kind === "okru");
  const rest = others.filter((s) => s?.kind !== "okru");
  return [entry, ...okru, ...rest].slice(0, 10);
}

function archiveKeyForSportsDbEvent(ev) {
  if (!/rugby/i.test(ev?.strSport || "rugby")) return "";
  const league = ev?.strLeague || "";
  if (/league one|japan rugby/i.test(league)) return "rugby-union";
  return /\bnrlw?\b|super league|rugby league|state of origin|league challenge cup/i.test(league)
    ? "rugby-league"
    : "rugby-union";
}

/**
 * Builds an in-memory pool of fresh TheSportsDB events (with 16:9 thumbnails) to match newly
 * discovered Rugby24 games against: the latest results of every configured rugby league, plus the
 * full rugby schedule of each new game's date. Only events that a stream is attached to get stored.
 */
export async function buildSportsDbPool(sportsDbClient, dates = [], { maxDays = 31, log = () => {}, includeLeagueResults = true } = {}) {
  const pool = { "rugby-union": {}, "rugby-league": {} };
  if (!sportsDbClient) return pool;
  const add = (archiveKey, ev) => {
    if (ev?.idEvent && ev.strHomeTeam && ev.strAwayTeam && pool[archiveKey]) pool[archiveKey][ev.idEvent] = { event: ev };
  };
  for (const key of includeLeagueResults ? RUGBY24_ARCHIVE_KEYS : []) {
    for (const league of ARCHIVE_SPORTS[key]?.leagues || []) {
      if (!sportsDbClient.hasBudget(1)) return pool;
      log(`TheSportsDB: latest results for ${league.name}...`);
      for (const ev of await sportsDbClient.fetchPastLeagueEvents(league.id)) {
        if (!ev.strLeague) ev.strLeague = league.name;
        add(key, ev);
      }
    }
  }
  for (const date of [...new Set(dates)].filter(Boolean).sort().reverse().slice(0, maxDays)) {
    if (!sportsDbClient.hasBudget(1)) break;
    log(`TheSportsDB: rugby fixtures on ${date}...`);
    for (const raw of await sportsDbClient.fetchEventsByDay(date, "rugby")) {
      const ev = sanitizeEventRecord(raw);
      add(archiveKeyForSportsDbEvent(ev), ev);
    }
  }
  return pool;
}

/** Re-parses each `r24-*` entry's Rugby24 page and moves it to the correct archive row / league. */
export async function refileRugby24Stubs(store, nowIso = new Date().toISOString(), counts = {}) {
  let moved = 0;
  counts.junk = 0;
  for (const fromKey of RUGBY24_ARCHIVE_KEYS) {
    const bundle = await store.getArchiveBundle(fromKey);
    for (const [id, rec] of Object.entries(bundle)) {
      if (!isStubId(id) || !rec?.event) continue;
      const pageUrl = (rec.streams || []).find((s) => s?.kind === "okru" && s.pageUrl)?.pageUrl;
      // Usenet stand-ins have no Rugby24 page: read their own title the same way instead
      const fromTitle = !pageUrl;
      if (fromTitle && !rec.event.strEvent) continue;
      const parsed = pageUrl
        ? parseRugby24Url(pageUrl)
        : parseRugby24Url(`${RUGBY24_TITLE_BASE}${slugifyTitle(rec.event.strEvent)}`);
      // Without a page, only trust the archive row when the title names a competition
      if (fromTitle && parsed.league === "Rugby Union") parsed.archiveKey = fromKey;
      if (parsed.isJunk) {
        delete bundle[id];
        store.recordDelete(archiveBundleKey(fromKey), id);
        counts.junk += 1;
        continue;
      }
      const leagueChanged = parsed.league !== "Rugby Union" && parsed.league !== rec.event.strLeague;
      const renamed =
        parsed.homeTeam &&
        parsed.awayTeam &&
        (parsed.homeTeam !== rec.event.strHomeTeam || parsed.awayTeam !== rec.event.strAwayTeam);
      if (parsed.archiveKey === fromKey && !leagueChanged && !renamed) continue;
      const league = parsed.league !== "Rugby Union" ? parsed.league : rec.event.strLeague;
      const event = renamed
        ? { ...buildStubEvent({ ...parsed, dateEvent: rec.event.dateEvent }), strLeague: league }
        : { ...rec.event, strLeague: league };
      delete bundle[id];
      store.recordDelete(archiveBundleKey(fromKey), id);
      const target = await store.getArchiveBundle(parsed.archiveKey);
      let streams = target[event.idEvent]?.streams || [];
      for (const s of [...(rec.streams || [])].reverse()) streams = s?.kind === "okru" ? mergeOkRuStream(streams, s) : [...streams, s];
      await store.setArchiveEvent(parsed.archiveKey, "rugby", event, nowIso, streams.slice(0, 10));
      moved += 1;
    }
  }
  return moved;
}

/**
 * Rugby is Rugby24-only: strips every non-OK.ru (Usenet / TorBox) stream from rugby games and deletes
 * stand-ins left with nothing playable. Real TheSportsDB events are kept (hidden) as artwork sources.
 */
export async function purgeUsenetFromRugby(store, nowIso = new Date().toISOString()) {
  const result = { streamsRemoved: 0, gamesRemoved: 0 };
  for (const key of RUGBY24_ARCHIVE_KEYS) {
    const bundle = await store.getArchiveBundle(key);
    for (const [id, rec] of Object.entries(bundle)) {
      if (!rec?.event) continue;
      const streams = rec.streams || [];
      const okru = streams.filter((s) => s?.kind === "okru");
      if (okru.length === streams.length) continue;
      result.streamsRemoved += streams.length - okru.length;
      if (!okru.length && isStubId(id)) {
        delete bundle[id];
        store.recordDelete(archiveBundleKey(key), id);
        result.gamesRemoved += 1;
      } else {
        await store.setArchiveEvent(key, "rugby", rec.event, nowIso, okru);
      }
    }
  }
  return result;
}

/**
 * Re-checks every Rugby24 stream attached to a real TheSportsDB event against its own page: when the
 * teams (or men/women) do not agree, the stream is moved back to a stand-in entry so it can be matched
 * again properly. Streams from junk pages (AFL, documentaries) are dropped.
 */
export async function repairMismatchedLinks(store, nowIso = new Date().toISOString(), log = () => {}) {
  const result = { unlinked: 0, junkRemoved: 0 };
  for (const key of RUGBY24_ARCHIVE_KEYS) {
    const bundle = await store.getArchiveBundle(key);
    for (const [id, rec] of Object.entries(bundle)) {
      if (isStubId(id) || !rec?.event) continue;
      const streams = rec.streams || [];
      const keep = [];
      const moved = [];
      for (const s of streams) {
        if (s?.kind !== "okru" || !s.pageUrl) {
          keep.push(s);
          continue;
        }
        const parsed = parseRugby24Url(s.pageUrl);
        if (parsed.isJunk) {
          result.junkRemoved += 1;
          continue;
        }
        const knownCode = parsed.league !== "Rugby Union";
        const agrees =
          !parsed.homeTeam ||
          !parsed.awayTeam ||
          teamsAgree(
            {
              sportKey: "rugby",
              homeTeam: parsed.homeTeam,
              awayTeam: parsed.awayTeam,
              cleanTitle: parsed.title,
              league: parsed.league,
              ...(knownCode ? { isRugbyLeague: parsed.archiveKey === "rugby-league" } : {}),
            },
            rec.event,
          );
        if (agrees) keep.push(s);
        else moved.push({ s, parsed });
      }
      if (keep.length === streams.length) continue;
      if (keep.length) {
        await store.setArchiveEvent(key, "rugby", rec.event, nowIso, keep);
      } else {
        delete bundle[id];
        store.recordDelete(archiveBundleKey(key), id);
      }
      for (const { s, parsed } of moved) {
        const stub = buildStubEvent({ ...parsed, dateEvent: parsed.dateEvent || rec.event.dateEvent });
        const target = await store.getArchiveBundle(parsed.archiveKey);
        const streamsForStub = mergeOkRuStream(target[stub.idEvent]?.streams || [], s);
        await store.setArchiveEvent(parsed.archiveKey, "rugby", stub, nowIso, streamsForStub);
        result.unlinked += 1;
        log(`Unlinked wrong match: ${parsed.title} (${stub.dateEvent}) was attached to ${rec.event.strEvent}`);
      }
    }
  }
  return result;
}

/**
 * Moves streams from `r24-*` stand-in entries onto real TheSportsDB events that have since been
 * synced into the same bundle (e.g. after adding a premium SportsDB key), then deletes the stub.
 */
export async function relinkRugby24Stubs(store, archiveKey, nowIso = new Date().toISOString(), pool = {}) {
  const bundle = await store.getArchiveBundle(archiveKey);
  let relinked = 0;
  for (const [stubId, stub] of Object.entries(bundle)) {
    if (!/^(?:r24|nzb)-/.test(stubId) || !stub?.event) continue;
    const ev = stub.event;
    const target = findMatchingArchiveEvent(
      { ...pool, ...bundle },
      { homeTeam: ev.strHomeTeam, awayTeam: ev.strAwayTeam, dateEvent: ev.dateEvent, league: ev.strLeague || "" },
      { excludeStubs: true },
    );
    if (!target) continue;
    let streams = target.record.streams || [];
    for (const s of [...(stub.streams || [])].reverse()) {
      streams = s?.kind === "okru" ? mergeOkRuStream(streams, s) : [...streams, s];
    }
    await store.setArchiveEvent(archiveKey, "rugby", target.record.event, nowIso, streams.slice(0, 10));
    delete bundle[stubId];
    store.recordDelete(archiveBundleKey(archiveKey), stubId);
    relinked += 1;
  }
  return relinked;
}

const needsArtwork = (id, rec) => isStubId(id) || !rec?.event?.strThumb;

/** The `perLeague` most recent playable games in each genre (archive row + league), newest first. */
export function recentGamesPerLeague(bundles, perLeague) {
  const groups = new Map();
  for (const key of RUGBY24_ARCHIVE_KEYS) {
    for (const [id, rec] of Object.entries(bundles[key] || {})) {
      if (!rec?.event?.dateEvent || !(rec.streams || []).length) continue;
      const league = displayLeagueName(rec.event, key);
      const groupKey = `${key}|${league}`;
      if (!groups.has(groupKey)) groups.set(groupKey, { archiveKey: key, league, games: [] });
      groups.get(groupKey).games.push({ archiveKey: key, id, rec });
    }
  }
  for (const g of groups.values()) {
    g.games.sort((a, b) => b.rec.event.dateEvent.localeCompare(a.rec.event.dateEvent));
    g.games = g.games.slice(0, perLeague);
  }
  return [...groups.values()].sort((a, b) => a.archiveKey.localeCompare(b.archiveKey) || a.league.localeCompare(b.league));
}

/**
 * Games still lacking real TheSportsDB artwork: those from the last `refreshDays` days, plus (when
 * `perLeagueRecent` > 0) any among the most recent N games of every genre. Games with posters are skipped.
 */
export function findRecordsNeedingArtwork(bundles, refreshDays, nowMs = Date.now(), { perLeagueRecent = 0 } = {}) {
  const out = [];
  const seen = new Set();
  const push = (item) => {
    const k = `${item.archiveKey}|${item.id}`;
    if (!seen.has(k)) {
      seen.add(k);
      out.push(item);
    }
  };
  for (const key of RUGBY24_ARCHIVE_KEYS) {
    for (const [id, rec] of Object.entries(bundles[key] || {})) {
      if (!rec?.event || !isWithinDays(rec.event.dateEvent, refreshDays, nowMs)) continue;
      if (needsArtwork(id, rec)) push({ archiveKey: key, id, rec });
    }
  }
  if (perLeagueRecent > 0) {
    for (const group of recentGamesPerLeague(bundles, perLeagueRecent)) {
      for (const item of group.games) if (needsArtwork(item.id, item.rec)) push(item);
    }
  }
  return out;
}

/**
 * Upgrades recent games to TheSportsDB artwork: stand-ins (r24-/nzb-) are relinked to real events
 * (from the fresh pool, else a per-match search), and linked events missing a thumbnail are refreshed.
 */
export async function refreshRecentArtwork({
  store,
  sportsDbClient,
  pool,
  refreshDays,
  nowMs = Date.now(),
  maxLookups = 0,
  nowIso = new Date(nowMs).toISOString(),
  log = () => {},
  flushEvery = 10,
  perLeagueRecent = 0,
}) {
  const result = { relinked: 0, thumbsUpdated: 0, lookups: 0 };
  let changes = 0;
  const saved = async () => {
    changes += 1;
    if (flushEvery > 0 && changes % flushEvery === 0) {
      await store.flush();
      log(`  ...saved ${changes} poster updates to KV`);
    }
  };
  for (const key of RUGBY24_ARCHIVE_KEYS) {
    result.relinked += await relinkRugby24Stubs(store, key, nowIso, pool[key] || {});
  }

  const bundles = {};
  for (const key of RUGBY24_ARCHIVE_KEYS) bundles[key] = await store.getArchiveBundle(key);
  const canLookup = () => sportsDbClient && result.lookups < maxLookups && sportsDbClient.hasBudget(1);

  if (perLeagueRecent > 0) {
    for (const g of recentGamesPerLeague(bundles, perLeagueRecent)) {
      const missing = g.games.filter((x) => needsArtwork(x.id, x.rec)).length;
      const linkedNoThumb = g.games.filter((x) => !isStubId(x.id) && !x.rec.event.strThumb).length;
      log(`${g.league} (${g.archiveKey}): ${g.games.length} most recent, ${g.games.length - missing} have posters, ${linkedNoThumb} linked without a TheSportsDB image, ${missing - linkedNoThumb} not linked`);
    }
  }
  const todo = findRecordsNeedingArtwork(bundles, refreshDays, nowMs, { perLeagueRecent });
  if (result.relinked) log(`Matched ${result.relinked} games to TheSportsDB from recent results`);
  log(`Checking ${todo.length} games without TheSportsDB artwork...`);
  let n = 0;
  for (const { archiveKey, id, rec } of todo) {
    n += 1;
    const bundle = bundles[archiveKey];
    if (!bundle[id]) continue;
    const label = `[${n}/${todo.length}] ${rec.event.dateEvent} ${rec.event.strEvent}`;

    if (!isStubId(id)) {
      // Linked event without a thumbnail yet: SportsDB volunteers often add it a few days later
      let fresh = pool[archiveKey]?.[id]?.event || null;
      if (!fresh?.strThumb && canLookup() && sportsDbClient.lookupEventById) {
        result.lookups += 1;
        fresh = await sportsDbClient.lookupEventById(id);
      }
      if (fresh?.strThumb) {
        await store.setArchiveEvent(archiveKey, "rugby", { ...rec.event, ...fresh }, nowIso, rec.streams);
        result.thumbsUpdated += 1;
        log(`${label} -> poster added`);
        await saved();
      } else {
        log(`${label} -> no thumbnail on TheSportsDB yet`);
      }
      continue;
    }

    // Stand-in that the pool could not match: search SportsDB for this fixture directly
    if (!canLookup()) {
      log(`${label} -> skipped (lookup limit reached)`);
      continue;
    }
    log(`${label} -> searching TheSportsDB...`);
    result.lookups += 1;
    let looked = await sportsDbClient.lookupMatchEvent({
      sportKey: "rugby",
      cleanTitle: rec.event.strEvent,
      homeTeam: rec.event.strHomeTeam,
      awayTeam: rec.event.strAwayTeam,
      league: rec.event.strLeague || "",
      isMmaEvent: false,
      isRugbyLeague: archiveKey === "rugby-league",
      date: rec.event.dateEvent,
    });
    // Usenet stand-ins carry the upload date: also try a few days earlier
    if ((!looked?.idEvent || isStubId(looked.idEvent)) && isUsenetOnly(rec) && canLookup()) {
      result.lookups += 1;
      looked = await sportsDbClient.lookupMatchEvent({
        sportKey: "rugby",
        cleanTitle: rec.event.strEvent,
        homeTeam: rec.event.strHomeTeam,
        awayTeam: rec.event.strAwayTeam,
        league: rec.event.strLeague || "",
        isMmaEvent: false,
        isRugbyLeague: archiveKey === "rugby-league",
        date: shiftDate(rec.event.dateEvent, -2),
      });
    }
    if (!looked?.idEvent || isStubId(looked.idEvent)) {
      log(`${label} -> not found on TheSportsDB`);
      continue;
    }
    let streams = bundle[looked.idEvent]?.streams || [];
    for (const s of [...(rec.streams || [])].reverse()) {
      streams = s?.kind === "okru" ? mergeOkRuStream(streams, s) : [...streams, s];
    }
    if (!looked.strLeague) looked.strLeague = rec.event.strLeague;
    await store.setArchiveEvent(archiveKey, "rugby", looked, nowIso, streams.slice(0, 10));
    delete bundle[id];
    store.recordDelete(archiveBundleKey(archiveKey), id);
    result.relinked += 1;
    log(`${label} -> linked to ${looked.strEvent}${looked.strThumb ? " (poster added)" : " (no thumbnail yet)"}`);
    await saved();
  }
  return result;
}

// TheSportsDB knockout codes (NRL 2026: 125 finals week 1, 150 semis, 180 prelims, 200 grand final).
const FINALS_ROUND_CODES = [125, 150, 160, 170, 180, 200];

/**
 * Index of the TheSportsDB leagues present in a bundle: every linked game carries its idLeague and
 * season, so any competition (NRLW, Origin, NPC, internationals...) can be looked up, not only the
 * configured ones. Stand-ins (no idLeague) borrow the id most used by linked games of the same genre.
 */
export function buildLeagueIndex(bundle = {}, archiveKey = "") {
  const byId = new Map();
  const genreCounts = new Map();
  for (const l of ARCHIVE_SPORTS[archiveKey]?.leagues || []) {
    byId.set(l.id, { id: l.id, name: l.name, seasonType: l.seasonType, games: [] });
  }
  for (const rec of Object.values(bundle || {})) {
    const ev = rec?.event;
    const id = String(ev?.idLeague || "");
    if (!id || !ev.dateEvent) continue;
    if (!byId.has(id)) byId.set(id, { id, name: ev.strLeague || "", seasonType: "", games: [] });
    byId.get(id).games.push({ dateEvent: ev.dateEvent, strSeason: ev.strSeason || "", intRound: ev.intRound || "" });
    const genre = displayLeagueName(ev, archiveKey);
    if (genre === "Other") continue;
    const counts = genreCounts.get(genre) || new Map();
    counts.set(id, (counts.get(id) || 0) + 1);
    genreCounts.set(genre, counts);
  }
  for (const l of ARCHIVE_SPORTS[archiveKey]?.leagues || []) {
    const genre = displayLeagueName({ strLeague: l.name }, archiveKey);
    const counts = genreCounts.get(genre) || new Map();
    counts.set(l.id, (counts.get(l.id) || 0) + 0.5);
    genreCounts.set(genre, counts);
  }
  const byGenre = new Map();
  for (const [genre, counts] of genreCounts) {
    byGenre.set(genre, [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0]);
  }
  return { byId, byGenre };
}

/** The TheSportsDB league a stored game belongs to, if one can be told. */
export function leagueForGame(event = {}, archiveKey = "", index = buildLeagueIndex({}, archiveKey)) {
  const genre = displayLeagueName(event, archiveKey);
  const id = String(event.idLeague || "") || (genre !== "Other" ? index.byGenre.get(genre) : "") || "";
  return id ? index.byId.get(id) || null : null;
}

/** False when several linked games of the league exist and none has a round on TheSportsDB. */
export function leagueHasRounds(league) {
  const games = league?.games || [];
  if (games.length < 3) return true;
  return games.some((g) => /^\d+$/.test(String(g.intRound)) && Number(g.intRound) > 0);
}

/** Season string for a game: the season of the nearest linked game of that league, else from the date. */
export function seasonForDate(league, dateEvent = "") {
  let best = null;
  for (const g of league?.games || []) {
    const gap = gapDays(g.dateEvent, dateEvent);
    if (g.strSeason && gap <= 120 && (!best || gap < best.gap)) best = { season: g.strSeason, gap };
  }
  if (best) return best.season;
  const year = Number(String(dateEvent).slice(0, 4));
  const month = Number(String(dateEvent).slice(5, 7));
  if (!year) return "";
  if (league?.seasonType !== "split") return String(year);
  return month >= 8 ? `${year}-${year + 1}` : `${year - 1}-${year}`;
}

/**
 * Round numbers to try for a game, best guess first: a week-by-week estimate from the nearest game
 * with a known round (same league), then the finals codes. With no nearby anchor, every round in order.
 */
export function roundCandidates(dateEvent, anchors = []) {
  let best = null;
  for (const a of anchors) {
    const gap = gapDays(a.dateEvent, dateEvent);
    if (gap <= 70 && (!best || gap < best.gap)) best = { ...a, gap };
  }
  if (!best) return [...Array.from({ length: 40 }, (_, i) => i + 1), ...FINALS_ROUND_CODES];
  const sign = String(dateEvent) >= String(best.dateEvent) ? 1 : -1;
  const est = best.round + sign * Math.round(best.gap / 7);
  const regular = [est, est - 1, est + 1, est - 2, est + 2].filter((r) => r >= 1 && r <= 60);
  // Later than every known round of the season: most likely a finals game
  const lastKnown = Math.max(...anchors.filter((a) => gapDays(a.dateEvent, dateEvent) <= 70).map((a) => a.round));
  return est > lastKnown
    ? [...new Set([...FINALS_ROUND_CODES, ...regular])]
    : [...new Set([...regular, ...FINALS_ROUND_CODES])];
}

/**
 * Games whose title has no round (no round on the Rugby24 page and none stored from TheSportsDB) are
 * looked up round by round on TheSportsDB (`eventsround.php`). Linked games get the round number;
 * stand-ins are moved onto the real TheSportsDB event, which carries the round. Streams are kept as is.
 */
export async function fillMissingRounds({
  store,
  sportsDbClient,
  days = 365,
  nowMs = Date.now(),
  nowIso = new Date(nowMs).toISOString(),
  maxLookups = 0,
  log = () => {},
} = {}) {
  const result = { filled: 0, relinked: 0, lookups: 0, missing: 0 };
  if (!sportsDbClient?.fetchEventsByRound || maxLookups <= 0) return result;
  const canLookup = () => result.lookups < maxLookups && sportsDbClient.hasBudget(1);

  for (const key of RUGBY24_ARCHIVE_KEYS) {
    const bundle = await store.getArchiveBundle(key);
    const groups = new Map();
    const anchorsByLeague = new Map();
    const index = buildLeagueIndex(bundle, key);
    for (const [id, rec] of Object.entries(bundle)) {
      const ev = rec?.event;
      if (!ev?.dateEvent) continue;
      const league = leagueForGame(ev, key, index);
      if (!league) continue;
      const n = Number(ev.intRound);
      if (Number.isInteger(n) && n >= 1 && n <= 60) {
        if (!anchorsByLeague.has(league.id)) anchorsByLeague.set(league.id, []);
        anchorsByLeague.get(league.id).push({ round: n, dateEvent: ev.dateEvent });
      }
      if (!(rec.streams || []).length || !isWithinDays(ev.dateEvent, days, nowMs)) continue;
      if (archiveRoundLabel(ev, rec.streams)) continue;
      // TheSportsDB doesn't number this competition's games (friendlies, tours): nothing to look up
      if (!leagueHasRounds(league)) continue;
      const season = seasonForDate(league, ev.dateEvent);
      const groupKey = `${league.id}|${season}`;
      if (!groups.has(groupKey)) groups.set(groupKey, { league, season, items: [] });
      groups.get(groupKey).items.push({ id, rec });
    }

    for (const { league, season, items } of groups.values()) {
      const anchors = anchorsByLeague.get(league.id) || [];
      const fetched = new Map();
      items.sort((a, b) => b.rec.event.dateEvent.localeCompare(a.rec.event.dateEvent));
      for (const { id, rec } of items) {
        if (!bundle[id]) continue;
        const ev = rec.event;
        const probe = { sportKey: "rugby", homeTeam: ev.strHomeTeam, awayTeam: ev.strAwayTeam, cleanTitle: ev.strEvent, league: ev.strLeague || "" };
        const findIn = (events) => (events || []).find((c) => gapDays(c.dateEvent, ev.dateEvent) <= 2 && teamsAgree(probe, c));
        // Rounds fetched for earlier games first, then new ones
        let match = null;
        for (const events of fetched.values()) {
          match = findIn(events);
          if (match) break;
        }
        for (const r of match ? [] : roundCandidates(ev.dateEvent, anchors)) {
          if (fetched.has(r)) continue;
          // Past the end of the regular season (two empty rounds in a row): go straight to finals
          if (r <= 60 && r > 2 && fetched.get(r - 1)?.length === 0 && fetched.get(r - 2)?.length === 0) continue;
          if (!canLookup()) break;
          result.lookups += 1;
          const events = await sportsDbClient.fetchEventsByRound(league.id, r, season);
          fetched.set(r, events);
          for (const c of events || []) {
            const n = Number(c.intRound);
            if (n >= 1 && n <= 60 && c.dateEvent) anchors.push({ round: n, dateEvent: c.dateEvent });
          }
          match = findIn(events);
          if (match) break;
        }
        const label = `${ev.dateEvent} ${ev.strEvent}`;
        if (!match || !archiveRoundLabel(match, [])) {
          result.missing += 1;
          log(`  round not found: [${key}] ${label}`);
          continue;
        }
        if (!match.strLeague) match.strLeague = ev.strLeague || league.name;
        if (isStubId(id)) {
          let streams = bundle[match.idEvent]?.streams || [];
          for (const s of [...(rec.streams || [])].reverse()) streams = s?.kind === "okru" ? mergeOkRuStream(streams, s) : [...streams, s];
          await store.setArchiveEvent(key, "rugby", match, nowIso, streams.slice(0, 10));
          delete bundle[id];
          store.recordDelete(archiveBundleKey(key), id);
          result.relinked += 1;
        } else {
          await store.setArchiveEvent(key, "rugby", { ...ev, intRound: match.intRound, strSeason: ev.strSeason || match.strSeason }, nowIso, rec.streams);
        }
        result.filled += 1;
        log(`  round added: [${key}] ${label} -> ${archiveRoundLabel(match, [])}`);
      }
    }
  }
  return result;
}

/**
 * Discovers Rugby24.net replays via sitemap, extracts OK.ru embed ids, links each match to the
 * TheSportsDB event already in `archive:rugby-union` / `archive:rugby-league` (or looks it up),
 * and merges `{ kind: "okru" }` streams into KV. Also prunes junk and >365d entries.
 */
export async function backfillFromRugby24({
  store,
  fetchText,
  sportsDbClient = null,
  days = 365,
  fullOnly = true,
  maxPages = Infinity,
  maxSportsDbLookups = 0,
  refreshDays = 30,
  flushEvery = 10,
  poolLeagueResults = true,
  maxLastmodAgeDays = null,
  perLeagueRecent = 0,
  from = "",
  to = "",
  competition = "",
  keep = false,
  maxRoundLookups = 0,
  roundDays = refreshDays,
  nowMs = Date.now(),
  // "sitemap" (full history), "listing" (homepage pages: newest uploads, small and quick) or "both".
  // The sitemap can lag the site by a day or more, so new games are found from the listing.
  source = "sitemap",
  listingPages = 2,
  log = () => {},
} = {}) {
  const entries = [];
  let sitemapCount = 0;
  let listingCount = 0;
  if (source === "listing" || source === "both") {
    for (let page = 1; page <= Math.max(listingPages, 1); page += 1) {
      const links = parseListingLinks(await fetchText(rugby24ListingUrl(page)));
      listingCount += links.length;
      entries.push(...links);
    }
  }
  if (source !== "listing") {
    const sitemapEntries = parseSitemapXml(await fetchText(RUGBY24_SITEMAP_URL));
    sitemapCount = sitemapEntries.length;
    entries.push(...sitemapEntries);
  }
  const matches = selectRugby24Matches(entries, { days, fullOnly, nowMs, maxLastmodAgeDays, from, to, competition });

  const bundles = {};
  const knownPages = new Set();
  for (const key of RUGBY24_ARCHIVE_KEYS) {
    bundles[key] = await store.getArchiveBundle(key);
    for (const rec of Object.values(bundles[key] || {})) {
      for (const s of rec?.streams || []) {
        if (s?.kind === "okru" && s.pageUrl) knownPages.add(s.pageUrl);
      }
    }
  }

  const stats = {
    sitemapEntries: sitemapCount,
    listingLinks: listingCount,
    candidates: matches.length,
    skippedKnown: 0,
    pagesFetched: 0,
    noEmbed: 0,
    linkedSportsDb: 0,
    sportsDbLookups: 0,
    stubs: 0,
    stored: 0,
    junkRemoved: 0,
    pruned: 0,
  };
  const nowIso = new Date(nowMs).toISOString();

  const newMatches = matches.filter((m) => !knownPages.has(m.url));
  const needingArtwork = findRecordsNeedingArtwork(bundles, refreshDays, nowMs, { perLeagueRecent });
  const poolDates = [...newMatches.map((m) => m.dateEvent), ...needingArtwork.map((r) => r.rec.event.dateEvent)];
  const pool = poolDates.length
    ? await buildSportsDbPool(sportsDbClient, poolDates, { log, includeLeagueResults: poolLeagueResults, maxDays: poolLeagueResults ? 31 : 4 })
    : { "rugby-union": {}, "rugby-league": {} };
  stats.sportsDbPool = Object.keys(pool["rugby-union"]).length + Object.keys(pool["rugby-league"]).length;

  for (const match of matches) {
    if (knownPages.has(match.url)) {
      stats.skippedKnown += 1;
      continue;
    }
    if (stats.pagesFetched >= maxPages) break;

    let html = "";
    try {
      html = await fetchText(match.url);
    } catch (error) {
      log(`page fetch failed ${match.url}: ${error.message}`);
      continue;
    } finally {
      stats.pagesFetched += 1;
    }
    const [videoId] = extractOkRuIds(html);
    if (!videoId) {
      stats.noEmbed += 1;
      continue;
    }

    const bundle = bundles[match.archiveKey];
    let found = findMatchingArchiveEvent({ ...pool[match.archiveKey], ...bundle }, match);
    let event = found?.record?.event || null;
    let prevStreams = found?.record?.streams || [];

    if (!event && sportsDbClient && stats.sportsDbLookups < maxSportsDbLookups && sportsDbClient.hasBudget(1)) {
      stats.sportsDbLookups += 1;
      const looked = await sportsDbClient.lookupMatchEvent({
        sportKey: "rugby",
        cleanTitle: match.title,
        homeTeam: match.homeTeam,
        awayTeam: match.awayTeam,
        league: match.league,
        isMmaEvent: false,
        isRugbyLeague: match.archiveKey === "rugby-league",
        date: match.dateEvent,
      });
      if (looked?.idEvent) {
        event = looked;
        prevStreams = bundle[looked.idEvent]?.streams || [];
      }
    }

    if (event && !/^(?:nzb|r24)-/.test(event.idEvent)) stats.linkedSportsDb += 1;
    if (!event) {
      event = buildStubEvent(match);
      prevStreams = bundle[event.idEvent]?.streams || [];
      stats.stubs += 1;
    }

    // keep: imported on purpose (e.g. an older season), never pruned by the 12-month cleanup
    const entry = { ...buildOkRuStreamEntry(match, videoId), ...(keep ? { keep: true } : {}) };
    const streams = mergeOkRuStream(prevStreams, entry);
    await store.setArchiveEvent(match.archiveKey, "rugby", event, nowIso, streams);
    knownPages.add(match.url);
    stats.stored += 1;
    // Save progress regularly so an interrupted run keeps what it already found
    if (flushEvery > 0 && stats.stored % flushEvery === 0) {
      await store.flush();
      log(`  ...saved ${stats.stored} matches to KV`);
    }
    log(`[${match.archiveKey}] ${match.dateEvent} ${match.title} -> ${event.idEvent} (ok.ru ${videoId})`);
  }

  // Undo links to the wrong TheSportsDB fixture (one team only, or men's vs women's), then
  // move stand-in entries filed under the wrong row / genre (and drop AFL and other junk).
  const purge = await purgeUsenetFromRugby(store, nowIso);
  stats.usenetStreamsRemoved = purge.streamsRemoved;
  stats.usenetGamesRemoved = purge.gamesRemoved;
  const repair = await repairMismatchedLinks(store, nowIso, log);
  stats.unlinked = repair.unlinked;
  stats.junkRemoved += repair.junkRemoved;
  const refileCounts = {};
  stats.refiled = await refileRugby24Stubs(store, nowIso, refileCounts);
  stats.junkRemoved += refileCounts.junk;
  stats.mergedDuplicates = await mergeUsenetDuplicates(store, nowIso, log);

  // Give recent games real TheSportsDB artwork (relink stand-ins, fill in late thumbnails).
  const artwork = await refreshRecentArtwork({
    store,
    sportsDbClient,
    pool,
    refreshDays,
    nowMs,
    nowIso,
    maxLookups: Math.max(maxSportsDbLookups - stats.sportsDbLookups, 0),
    log,
    flushEvery,
    perLeagueRecent,
  });
  stats.relinked = artwork.relinked;
  stats.thumbsUpdated = artwork.thumbsUpdated;
  stats.sportsDbLookups += artwork.lookups;

  // Titles read "NRL R26: ..." / "NRL Preliminary Final: ...": fill in rounds TheSportsDB knows about.
  const rounds = await fillMissingRounds({ store, sportsDbClient, days: roundDays, nowMs, nowIso, maxLookups: maxRoundLookups, log });
  stats.roundsFilled = rounds.filled;
  stats.roundsRelinked = rounds.relinked;
  stats.roundsMissing = rounds.missing;
  stats.sportsDbLookups += rounds.lookups;
  const stillMissing = findRecordsNeedingArtwork(
    Object.fromEntries(await Promise.all(RUGBY24_ARCHIVE_KEYS.map(async (k) => [k, await store.getArchiveBundle(k)]))),
    refreshDays,
    nowMs,
    { perLeagueRecent },
  );
  stats.recentMissingArtwork = stillMissing.length;
  stats.missingNotLinked = stillMissing.filter((x) => isStubId(x.id)).length;
  stats.missingLinkedNoImage = stillMissing.length - stats.missingNotLinked;
  for (const { archiveKey, id, rec } of stillMissing) {
    const why = isStubId(id) ? "NOT FOUND on TheSportsDB" : "linked, but TheSportsDB has no image";
    log(`  no poster: [${archiveKey}] [${displayLeagueName(rec.event, archiveKey)}] ${rec.event.dateEvent} ${rec.event.strEvent} -> ${why}`);
  }

  // Clean documentary/DVD junk and enforce the rolling 365-day window.
  for (const key of RUGBY24_ARCHIVE_KEYS) {
    const bundle = await store.getArchiveBundle(key);
    for (const [id, rec] of Object.entries(bundle)) {
      const name = `${rec?.event?.strEvent || ""} ${(rec?.streams || []).map((s) => s?.title || "").join(" ")}`;
      const junk = JUNK_EVENT_RE.test(name);
      const expired = isExpiredRecord(rec, nowMs);
      if (junk || expired) {
        delete bundle[id];
        store.recordDelete(archiveBundleKey(key), id);
        if (junk) stats.junkRemoved += 1;
        else stats.pruned += 1;
      }
    }
  }

  stats.kvWrites = await store.flush();
  return stats;
}
