import {
  SPORTS_CONFIG,
  normalizeKey,
  resolveTeamSearchCandidates,
  significantTokens,
} from "./aliases.js";
import { dateDiffDays, shiftIsoDate } from "./parser.js";

const DEFAULT_API_BASE = "https://www.thesportsdb.com/api/v1/json";
const DEFAULT_USER_AGENT = "SportsReplaySportsDBAddon/1.0 (+https://github.com/lachlan-droid/Rugby24-Addon)";

function similarToken(left, right) {
  if (left === right) return true;
  if (left.length < 4 || right.length < 4) return false;
  return left.startsWith(right) || right.startsWith(left);
}

export function teamSimilarity(left, right, sportKey = "rugby") {
  const a = significantTokens(left, sportKey);
  const b = significantTokens(right, sportKey);
  if (!a.size || !b.size) return 0;
  const overlap = [...a].filter((token) => [...b].some((candidate) => similarToken(token, candidate))).length;
  return overlap / Math.max(Math.min(a.size, b.size), 1);
}

export function sportMatches(sportKey, candidateSport) {
  const expected = (SPORTS_CONFIG[sportKey]?.sportsDbSport || sportKey || "").toLowerCase();
  const actual = String(candidateSport || "").toLowerCase();
  if (!expected || !actual) return true;
  if (expected === "fighting") return /fighting|mma|ufc/.test(actual);
  if (expected === "rugby") return actual.includes("rugby");
  return actual === expected;
}

const WOMEN_RE = /\b(?:women'?s?|womens|wxv|w6n|nrlw|ladies|female|aupiki)\b/i;
const AGE_GRADE_RE = /\bu ?(?:18|19|20|21)\b|\bunder ?(?:18|19|20|21)\b/i;
const RUGBY_LEAGUE_EVENT_RE = /\brugby league\b|\bnrlw?\b|\bsuper league\b|\bstate of origin\b/i;

/** "women" / "men" from free text (titles, team names, league names). */
export function isWomenText(text = "") {
  return WOMEN_RE.test(String(text || ""));
}

/**
 * Strict fixture check used before attaching a stream to a TheSportsDB event: BOTH teams must match
 * (each >= 0.5, in either home/away order), and men vs women, senior vs U20, and (when known) union
 * vs league must agree. Prevents "Penrith v Canterbury" linking to "Penrith v Wests Tigers".
 */
export function teamsAgree(parsedMatch = {}, event = {}) {
  const sportKey = parsedMatch.sportKey || "rugby";
  const evHome = event.strHomeTeam || "";
  const evAway = event.strAwayTeam || "";
  if (!parsedMatch.homeTeam || !parsedMatch.awayTeam || !evHome || !evAway) return false;
  const sim = (a, b) => teamSimilarity(a, b, sportKey);
  const ordered = Math.min(sim(parsedMatch.homeTeam, evHome), sim(parsedMatch.awayTeam, evAway));
  const reversed = Math.min(sim(parsedMatch.homeTeam, evAway), sim(parsedMatch.awayTeam, evHome));
  if (Math.max(ordered, reversed) < 0.5) return false;

  const ours = [parsedMatch.cleanTitle, parsedMatch.homeTeam, parsedMatch.awayTeam, parsedMatch.league].join(" ");
  const theirs = [event.strEvent, evHome, evAway, event.strLeague].join(" ");
  if (isWomenText(ours) !== isWomenText(theirs)) return false;
  if (AGE_GRADE_RE.test(ours) !== AGE_GRADE_RE.test(theirs)) return false;
  if (sportKey === "rugby" && typeof parsedMatch.isRugbyLeague === "boolean") {
    const theirLeague = String(event.strLeague || "");
    const eventIsLeague = !/league one/i.test(theirLeague) && RUGBY_LEAGUE_EVENT_RE.test(`${theirLeague} ${evHome} ${evAway}`);
    const eventIsUnion = !eventIsLeague && /\brugby\b/i.test(`${evHome} ${evAway}`);
    if (parsedMatch.isRugbyLeague && eventIsUnion) return false;
    if (!parsedMatch.isRugbyLeague && eventIsLeague) return false;
  }
  return true;
}

export function scoreEventMatch(parsedMatch, event) {
  if (!event || !sportMatches(parsedMatch.sportKey, event.strSport)) return 0;

  const eventDates = [event.dateEventLocal, event.dateEvent]
    .map((d) => String(d || "").slice(0, 10))
    .filter(Boolean);
  if (parsedMatch.date && eventDates.length) {
    const minDiff = Math.min(...eventDates.map((d) => dateDiffDays(parsedMatch.date, d)));
    if (minDiff > 1) return 0;
  }

  if (parsedMatch.isMmaEvent) {
    const titleScore = teamSimilarity(parsedMatch.cleanTitle, event.strEvent || "", "mma");
    const dateBonus = parsedMatch.date && eventDates.includes(parsedMatch.date) ? 0.15 : 0;
    return Math.min(titleScore + dateBonus, 1);
  }

  if (!parsedMatch.homeTeam || !parsedMatch.awayTeam) return 0;
  const evHome = event.strHomeTeam || "";
  const evAway = event.strAwayTeam || "";
  if (!evHome || !evAway) {
    return teamSimilarity(parsedMatch.cleanTitle, event.strEvent || "", parsedMatch.sportKey) * 0.9;
  }

  const ordered =
    (teamSimilarity(parsedMatch.homeTeam, evHome, parsedMatch.sportKey) +
      teamSimilarity(parsedMatch.awayTeam, evAway, parsedMatch.sportKey)) / 2;
  const reversed =
    (teamSimilarity(parsedMatch.homeTeam, evAway, parsedMatch.sportKey) +
      teamSimilarity(parsedMatch.awayTeam, evHome, parsedMatch.sportKey)) / 2;
  const teamScore = Math.max(ordered, reversed);
  if (teamScore < 0.5) return 0;
  if (!teamsAgree(parsedMatch, event)) return 0;

  const exactDateBonus = parsedMatch.date && eventDates.includes(parsedMatch.date) ? 0.08 : 0;
  const thumbBonus = event.strThumb ? 0.04 : 0;
  return Math.min(teamScore + exactDateBonus + thumbBonus, 1);
}

export function sanitizeEventRecord(event) {
  if (!event) return null;
  const cleanUrl = (value) => {
    const str = String(value || "").trim();
    return /^https?:\/\//i.test(str) ? str : "";
  };
  return {
    idEvent: String(event.idEvent || ""),
    strEvent: String(event.strEvent || "").trim(),
    strSport: String(event.strSport || "").trim(),
    strLeague: String(event.strLeague || "").trim(),
    idLeague: String(event.idLeague || ""),
    strSeason: String(event.strSeason || "").trim(),
    intRound: String(event.intRound || "").trim(),
    dateEvent: String(event.dateEventLocal || event.dateEvent || "").slice(0, 10),
    strTime: String(event.strTimeLocal || event.strTime || "").trim(),
    strVenue: String(event.strVenue || "").trim(),
    strCountry: String(event.strCountry || "").trim(),
    strHomeTeam: String(event.strHomeTeam || "").trim(),
    strAwayTeam: String(event.strAwayTeam || "").trim(),
    idHomeTeam: String(event.idHomeTeam || ""),
    idAwayTeam: String(event.idAwayTeam || ""),
    strThumb: cleanUrl(event.strThumb),
    strBanner: cleanUrl(event.strBanner),
    strLeagueBadge: cleanUrl(event.strLeagueBadge),
    strHomeTeamBadge: cleanUrl(event.strHomeTeamBadge),
    strAwayTeamBadge: cleanUrl(event.strAwayTeamBadge),
    strVideo: cleanUrl(event.strVideo),
    strDescriptionEN: String(event.strDescriptionEN || "").trim().slice(0, 400),
  };
}

export function sanitizeTeamRecord(team) {
  if (!team) return null;
  const cleanUrl = (value) => {
    const str = String(value || "").trim();
    return /^https?:\/\//i.test(str) ? str : "";
  };
  return {
    idTeam: String(team.idTeam || ""),
    strTeam: String(team.strTeam || "").trim(),
    strSport: String(team.strSport || "").trim(),
    strLeague: String(team.strLeague || "").trim(),
    idLeague: String(team.idLeague || ""),
    strStadium: String(team.strStadium || "").trim(),
    strCountry: String(team.strCountry || "").trim(),
    strBadge: cleanUrl(team.strBadge || team.strTeamBadge),
    strBanner: cleanUrl(team.strBanner || team.strTeamBanner),
    strFanart1: cleanUrl(team.strFanart1 || team.strTeamFanart1),
    strStadiumThumb: cleanUrl(team.strStadiumThumb),
    strDescriptionEN: String(team.strDescriptionEN || "").trim().slice(0, 320),
  };
}

export class SportsDbClient {
  constructor({
    apiKey = "123",
    apiBase = DEFAULT_API_BASE,
    fetchImpl = fetch,
    maxSubrequests = 16,
    minIntervalMs = 0,
    enableWebsiteFallback = true,
    waitOn429Ms = 0,
  } = {}) {
    // When > 0 (slow CLI backfills), a 429 waits and retries up to 3 times instead of stopping
    this.waitOn429Ms = Math.max(Number(waitOn429Ms || 0), 0);
    this.apiKey = String(apiKey || "123").trim();
    this.apiBase = String(apiBase || DEFAULT_API_BASE).replace(/\/$/, "");
    this.fetchImpl = (...args) => fetchImpl(...args);
    this.maxSubrequests = maxSubrequests;
    this.minIntervalMs = Math.max(Number(minIntervalMs || 0), 0);
    this.enableWebsiteFallback = enableWebsiteFallback;
    this.subrequestsUsed = 0;
    this.rateLimited = false;
    this.lastStatus = 0;
    this.lastRequestAt = 0;
    this.dayCache = new Map();
  }

  hasBudget(needed = 1) {
    return !this.rateLimited && this.subrequestsUsed + needed <= this.maxSubrequests;
  }

  async pace() {
    if (this.minIntervalMs <= 0 || this.lastRequestAt === 0) {
      this.lastRequestAt = Date.now();
      return;
    }
    const wait = this.minIntervalMs - (Date.now() - this.lastRequestAt);
    if (wait > 0) {
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
    this.lastRequestAt = Date.now();
  }

  async fetchJson(endpointPath, params = {}) {
    if (!this.hasBudget(1)) return null;
    await this.pace();
    this.subrequestsUsed += 1;

    const url = new URL(`${this.apiBase}/${encodeURIComponent(this.apiKey)}/${endpointPath}`);
    for (const [k, v] of Object.entries(params)) {
      if (k === "__retry") continue;
      if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
    }

    try {
      const res = await this.fetchImpl(url.href, {
        headers: { "User-Agent": DEFAULT_USER_AGENT, Accept: "application/json" },
      });
      this.lastStatus = res.status;
      if (res.status === 429) {
        if (this.waitOn429Ms > 0 && (params.__retry || 0) < 3) {
          await new Promise((resolve) => setTimeout(resolve, this.waitOn429Ms));
          this.subrequestsUsed -= 1;
          return this.fetchJson(endpointPath, { ...params, __retry: (params.__retry || 0) + 1 });
        }
        this.rateLimited = true;
        return null;
      }
      if (!res.ok) return null;
      return await res.json();
    } catch {
      this.lastStatus = -1;
      return null;
    }
  }

  async fetchHtml(url) {
    if (!this.hasBudget(1)) return "";
    await this.pace();
    this.subrequestsUsed += 1;
    try {
      const res = await this.fetchImpl(url, {
        headers: { "User-Agent": DEFAULT_USER_AGENT, Accept: "text/html" },
      });
      if (res.status === 429) {
        this.rateLimited = true;
        return "";
      }
      if (!res.ok) return "";
      return await res.text();
    } catch {
      return "";
    }
  }

  async lookupEventById(idEvent) {
    if (!idEvent) return null;
    const data = await this.fetchJson("lookupevent.php", { id: idEvent });
    const event = Array.isArray(data?.events) ? data.events[0] : null;
    return sanitizeEventRecord(event);
  }

  async lookupTeamById(idTeam) {
    if (!idTeam) return null;
    const data = await this.fetchJson("lookupteam.php", { id: idTeam });
    const team = Array.isArray(data?.teams) ? data.teams[0] : null;
    return sanitizeTeamRecord(team);
  }

  async fetchEventsBySeason(idLeague, season) {
    if (!idLeague || !season) return null;
    const data = await this.fetchJson("eventsseason.php", { id: idLeague, s: season });
    if (!data) return null;
    const events = Array.isArray(data?.events) ? data.events : [];
    return events.map((ev) => sanitizeEventRecord(ev)).filter(Boolean);
  }

  /** One round of a league season (`eventsround.php`), sanitized; null when the request failed. */
  async fetchEventsByRound(idLeague, round, season) {
    if (!idLeague || !round || !season) return null;
    const data = await this.fetchJson("eventsround.php", { id: idLeague, r: round, s: season });
    if (!data) return null;
    const events = Array.isArray(data?.events) ? data.events : [];
    return events.map((ev) => sanitizeEventRecord(ev)).filter((ev) => ev?.idEvent);
  }

  /** Most recent results for a league (`eventspastleague.php`), sanitized. */
  async fetchPastLeagueEvents(idLeague) {
    if (!idLeague) return [];
    const data = await this.fetchJson("eventspastleague.php", { id: idLeague });
    const events = Array.isArray(data?.events) ? data.events : [];
    return events.map((ev) => sanitizeEventRecord(ev)).filter((ev) => ev?.idEvent);
  }

  async fetchEventsByDay(date, sportKey) {
    if (!date) return [];
    const sport = SPORTS_CONFIG[sportKey]?.sportsDbSport || "";
    const key = `${date}|${sport}`;
    if (this.dayCache.has(key)) return this.dayCache.get(key);
    const data = await this.fetchJson("eventsday.php", { d: date, s: sport });
    const events = Array.isArray(data?.events) ? data.events : [];
    this.dayCache.set(key, events);
    return events;
  }

  /**
   * Multi-stage match lookup:
   * 1. Date-filtered `searchevents.php?e=Home_vs_Away&d=YYYY-MM-DD` (with ±1 day skew fallback)
   * 2. Day schedule `eventsday.php?d=YYYY-MM-DD&s=Sport` (especially for MMA / fallback)
   * 3. Website search -> extract `/event/<idEvent>-...` -> `lookupevent.php?id=<idEvent>`
   */
  async lookupMatchEvent(parsedMatch) {
    if (!parsedMatch || !this.hasBudget(1)) return null;

    const datesToTry = parsedMatch.date
      ? [parsedMatch.date, shiftIsoDate(parsedMatch.date, -1), shiftIsoDate(parsedMatch.date, 1)].filter(Boolean)
      : [""];

    // Stage 1: Date-filtered searchevents.php
    if (!parsedMatch.isMmaEvent && parsedMatch.homeTeam && parsedMatch.awayTeam) {
      const homeCandidates = resolveTeamSearchCandidates(parsedMatch.homeTeam, parsedMatch.sportKey, {
        isRugbyLeague: parsedMatch.isRugbyLeague,
      }).slice(0, 2);
      const awayCandidates = resolveTeamSearchCandidates(parsedMatch.awayTeam, parsedMatch.sportKey, {
        isRugbyLeague: parsedMatch.isRugbyLeague,
      }).slice(0, 2);

      const queryPairs = [];
      const seenPairs = new Set();
      const addPair = (h, a) => {
        const q = `${h} vs ${a}`;
        const k = q.toLowerCase();
        if (!seenPairs.has(k)) {
          seenPairs.add(k);
          queryPairs.push(q);
        }
      };

      // Primary candidate pair first (aliased/suffixed)
      if (homeCandidates[0] && awayCandidates[0]) addPair(homeCandidates[0], awayCandidates[0]);
      // Secondary raw pair if different
      if (homeCandidates[1] || awayCandidates[1]) {
        addPair(homeCandidates[1] || homeCandidates[0], awayCandidates[1] || awayCandidates[0]);
      }
      // Reversed order (in case Sports Replay listed away team first without "at")
      if (homeCandidates[0] && awayCandidates[0]) addPair(awayCandidates[0], homeCandidates[0]);

      // Try exact date across primary query pairs first, then ±1 day for primary pair only
      const attempts = [];
      for (const q of queryPairs) attempts.push({ q, d: datesToTry[0] });
      for (const offsetDate of datesToTry.slice(1)) {
        if (queryPairs[0]) attempts.push({ q: queryPairs[0], d: offsetDate });
      }

      for (const { q, d } of attempts) {
        if (!this.hasBudget(1)) break;
        const data = await this.fetchJson("searchevents.php", {
          e: q.replace(/\s+/g, "_"),
          d,
        });
        const events = Array.isArray(data?.event) ? data.event : [];
        const best = events
          .map((ev) => ({ ev, score: scoreEventMatch(parsedMatch, ev) }))
          .filter((item) => item.score >= 0.55)
          .sort((a, b) => b.score - a.score)[0];
        if (best) return sanitizeEventRecord(best.ev);
      }
    } else if (parsedMatch.isMmaEvent && parsedMatch.cleanTitle) {
      // Stage 1 for MMA: try searching event name with date
      for (const d of datesToTry.slice(0, 2)) {
        if (!this.hasBudget(1)) break;
        const data = await this.fetchJson("searchevents.php", {
          e: parsedMatch.cleanTitle.replace(/\s+/g, "_"),
          d,
        });
        const events = Array.isArray(data?.event) ? data.event : [];
        const best = events
          .map((ev) => ({ ev, score: scoreEventMatch(parsedMatch, ev) }))
          .filter((item) => item.score >= 0.45)
          .sort((a, b) => b.score - a.score)[0];
        if (best) return sanitizeEventRecord(best.ev);
      }
    }

    // Stage 2: eventsday.php (especially helpful for UFC/MMA or low-fixture days)
    if (parsedMatch.date && this.hasBudget(1)) {
      const dayEvents = await this.fetchEventsByDay(parsedMatch.date, parsedMatch.sportKey);
      const bestDay = dayEvents
        .map((ev) => ({ ev, score: scoreEventMatch(parsedMatch, ev) }))
        .filter((item) => item.score >= (parsedMatch.isMmaEvent ? 0.4 : 0.55))
        .sort((a, b) => b.score - a.score)[0];
      if (bestDay) return sanitizeEventRecord(bestDay.ev);
    }

    // Stage 3: Website search -> extract idEvent -> lookupevent.php for FULL structured metadata
    if (this.enableWebsiteFallback && this.hasBudget(2)) {
      const eventId = await this.findEventIdViaWebsite(parsedMatch);
      if (eventId) {
        const lookedUp = await this.lookupEventById(eventId);
        if (lookedUp && scoreEventMatch(parsedMatch, lookedUp) >= (parsedMatch.isMmaEvent ? 0.4 : 0.5)) {
          return lookedUp;
        }
      }
    }

    return null;
  }

  async findEventIdViaWebsite(parsedMatch) {
    const query = parsedMatch.isMmaEvent
      ? parsedMatch.cleanTitle
      : `${parsedMatch.homeTeam} ${parsedMatch.awayTeam}`.trim();
    if (!query) return "";

    const html = await this.fetchHtml(`https://www.thesportsdb.com/search.php?q=${encodeURIComponent(query)}`);
    if (!html) return "";

    const pattern = /<a\s+href=['"]\/event\/(\d+)-([^'"]+)['"][\s\S]{0,1800}?\((\d{4}-\d{2}-\d{2})\)/gi;
    for (const match of html.matchAll(pattern)) {
      const idEvent = match[1];
      const slug = match[2].replace(/-/g, " ");
      const foundDate = match[3];
      if (parsedMatch.date && dateDiffDays(parsedMatch.date, foundDate) > 1) continue;
      if (teamSimilarity(parsedMatch.cleanTitle, slug, parsedMatch.sportKey) >= 0.45) {
        return idEvent;
      }
    }
    return "";
  }

  /**
   * Resolves a team via `lookupteam.php` when `knownTeamId` is available (harvested from events),
   * or falls back to website `/team/<idTeam>-...` -> `lookupteam.php?id=<idTeam>` (since
   * `searchteams.php` is restricted on the free key `123`).
   */
  async lookupTeam(parsedTeam, { knownTeamId = "" } = {}) {
    if (!this.hasBudget(1)) return null;

    if (knownTeamId) {
      const byId = await this.lookupTeamById(knownTeamId);
      if (byId) return byId;
    }

    // If user configured a personal/premium key (not "123"), searchteams.php works directly!
    if (this.apiKey && this.apiKey !== "123") {
      const candidates = resolveTeamSearchCandidates(parsedTeam.cleanName, parsedTeam.sportKey);
      for (const candidate of candidates.slice(0, 2)) {
        if (!this.hasBudget(1)) break;
        const data = await this.fetchJson("searchteams.php", { t: candidate });
        const teams = Array.isArray(data?.teams) ? data.teams : [];
        const matched = teams.find((t) => sportMatches(parsedTeam.sportKey, t.strSport));
        if (matched) return sanitizeTeamRecord(matched);
      }
    }

    // Free-tier safe fallback: find team ID via website search, then call lookupteam.php
    if (this.enableWebsiteFallback && this.hasBudget(2)) {
      const candidates = resolveTeamSearchCandidates(parsedTeam.cleanName, parsedTeam.sportKey);
      const query = candidates[0] || parsedTeam.cleanName;
      const html = await this.fetchHtml(`https://www.thesportsdb.com/search.php?q=${encodeURIComponent(query)}`);
      if (!html) return null;

      const pattern = /<a\s+href=['"]\/team\/(\d+)-([^'"]+)['"]/gi;
      const seen = new Set();
      for (const match of html.matchAll(pattern)) {
        const idTeam = match[1];
        if (seen.has(idTeam)) continue;
        seen.add(idTeam);
        const slug = match[2].replace(/-/g, " ");
        const slugKey = normalizeKey(slug);
        if (
          slugKey === parsedTeam.normalizedKey ||
          teamSimilarity(query, slug, parsedTeam.sportKey) >= 0.65
        ) {
          const team = await this.lookupTeamById(idTeam);
          if (team && sportMatches(parsedTeam.sportKey, team.strSport)) {
            return team;
          }
          if (!this.hasBudget(1)) break;
        }
      }
    }

    return null;
  }
}
