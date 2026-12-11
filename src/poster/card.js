import { normalizeKey, significantTokens } from "../sportsdb/aliases.js";
import { teamSimilarity } from "../sportsdb/client.js";
import { displayLeagueName } from "../sportsdb/leagues.js";

/** Rugby rows that get a pre-rendered PNG match card when TheSportsDB has no thumbnail. */
export const CARD_ARCHIVE_KEYS = ["rugby-union", "rugby-league"];
export const POSTER_KEY_PREFIX = "poster:v1:";
export const POSTER_INDEX_KEY = "poster:index:v1";

export function posterKvKey(archiveKey, idEvent) {
  return `${POSTER_KEY_PREFIX}${archiveKey}:${idEvent}`;
}

/**
 * Crests for teams TheSportsDB has but no matched game has supplied yet (keys are normalized
 * names; women's and U20 sides fall back to these too).
 */
const TEAM_BADGE_OVERRIDES = new Map([
  ["waratahs", "https://r2.thesportsdb.com/images/media/team/badge/yx31xh1555683522.png"],
  ["nsw waratahs", "https://r2.thesportsdb.com/images/media/team/badge/yx31xh1555683522.png"],
  ["new south wales waratahs", "https://r2.thesportsdb.com/images/media/team/badge/yx31xh1555683522.png"],
  ["hong kong", "https://r2.thesportsdb.com/images/media/team/badge/9zynsz1719407896.png"],
  ["hong kong china", "https://r2.thesportsdb.com/images/media/team/badge/9zynsz1719407896.png"],
  ["hong kong rugby", "https://r2.thesportsdb.com/images/media/team/badge/9zynsz1719407896.png"],
]);

const isStub = (id = "") => /^(?:r24|nzb)-/.test(String(id));

/** Team/league names without " Women", " U20" etc., so age-grade and women's sides use the senior crest. */
export function baseTeamName(name = "") {
  return String(name || "")
    .replace(/\b(?:women'?s?|womens|ladies|w)\b/gi, " ")
    .replace(/\bu-?\s?(?:18|19|20|21|23)s?\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Team crests and competition logos already known from games TheSportsDB matched, so games
 * it has no record of (Rugby24-only stand-ins) can still show both crests and a logo.
 */
export function buildBadgeIndex(bundlesByKey = {}) {
  const teams = new Map(); // normalized name -> { name, badge }
  const leagues = new Map(); // archiveKey|display league -> badge
  for (const [archiveKey, bundle] of Object.entries(bundlesByKey)) {
    for (const [id, rec] of Object.entries(bundle || {})) {
      const ev = rec?.event;
      if (!ev || isStub(id)) continue;
      for (const [name, badge] of [[ev.strHomeTeam, ev.strHomeTeamBadge], [ev.strAwayTeam, ev.strAwayTeamBadge]]) {
        const key = normalizeKey(name || "");
        if (key && badge && !teams.has(key)) teams.set(key, { name, badge });
      }
      const league = displayLeagueName(ev, archiveKey);
      if (league && ev.strLeagueBadge && !leagues.has(`${archiveKey}|${league}`)) {
        leagues.set(`${archiveKey}|${league}`, ev.strLeagueBadge);
      }
    }
  }
  return { teams, leagues };
}

export function findTeamBadge(index, name = "") {
  if (!name) return "";
  for (const candidate of [name, baseTeamName(name)]) {
    const override = TEAM_BADGE_OVERRIDES.get(normalizeKey(candidate));
    if (override) return override;
    const exact = index.teams.get(normalizeKey(candidate));
    if (exact) return exact.badge;
  }
  const base = baseTeamName(name);
  let best = { score: 0, badge: "" };
  for (const { name: known, badge } of index.teams.values()) {
    // All of the shorter name's words must match, and they must be at least half of the longer
    // name ("Bordeaux Begles" = "Union Bordeaux Begles", but "Wales" != "New South Wales Blues").
    if (teamSimilarity(base, known) < 0.99) continue;
    const sizes = [significantTokens(base).size, significantTokens(known).size];
    const score = Math.min(...sizes) / Math.max(...sizes, 1);
    if (score >= 0.5 && score > best.score) best = { score, badge };
  }
  return best.badge;
}

/** Everything a match card needs for one game; `signature` changes whenever the card would. */
export function cardInputsFor(event = {}, archiveKey = "", index = { teams: new Map(), leagues: new Map() }) {
  const competition = displayLeagueName(event, archiveKey);
  const homeTeam = event.strHomeTeam || "";
  const awayTeam = event.strAwayTeam || "";
  const homeBadgeUrl = event.strHomeTeamBadge || findTeamBadge(index, homeTeam);
  const awayBadgeUrl = event.strAwayTeamBadge || findTeamBadge(index, awayTeam);
  const leagueBadgeUrl = event.strLeagueBadge || index.leagues.get(`${archiveKey}|${competition}`) || "";
  const inputs = {
    competition: competition === "Other" ? "" : competition,
    homeTeam,
    awayTeam,
    homeBadgeUrl,
    awayBadgeUrl,
    leagueBadgeUrl,
  };
  return { ...inputs, signature: JSON.stringify(Object.values(inputs)) };
}

/** Rugby games shown in the catalogs that have no TheSportsDB thumbnail. */
export function gamesNeedingCards(bundlesByKey = {}) {
  const out = [];
  for (const archiveKey of CARD_ARCHIVE_KEYS) {
    for (const [id, rec] of Object.entries(bundlesByKey[archiveKey] || {})) {
      if (!rec?.event || rec.event.strThumb) continue;
      if (!(rec.streams || []).some((s) => s?.kind === "okru")) continue;
      out.push({ archiveKey, id, event: rec.event });
    }
  }
  return out;
}
