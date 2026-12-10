import {
  classifyRugbyCompetition,
  displayCompetitionName,
  normalizeKey,
  stripLeadingRank,
} from "./aliases.js";

const COMPETITION_TRAILER_RE = new RegExp(
  "\\s+(?:" +
    [
      "nations\\s+championship",
      "six\\s+nations",
      "french\\s+top\\s*14",
      "top\\s*14",
      "gallagher\\s+(?:premiership|prem)(?:\\s+rugby)?(?:\\s+cup)?",
      "english\\s+prem(?:iership)?\\s+rugby(?:\\s+cup)?",
      "premiership\\s+rugby(?:\\s+cup)?",
      "premiership\\s+cup",
      "premiership",
      "united\\s+(?:rugby\\s+)?championship",
      "urc",
      "european\\s+(?:rugby\\s+)?(?:champions|challenge)\\s+cup",
      "champions\\s+cup",
      "challenge\\s+cup",
      "rugby\\s+league\\s+world\\s+cup",
      "league\\s+world\\s+cup",
      "rugby\\s+world\\s+cup",
      "super\\s+rugby(?:\\s+pacific)?",
      "rugby\\s+championship",
      "rugby\\s+league",
      "super\\s+league",
      "hilux\\s+npc",
      "bunnings\\s+npc",
      "npc",
      "final",
      "semi[- ]?final",
      "quarter[- ]?final",
      "round\\s+\\d+",
      "download",
      "live",
      "union",
      "league",
    ].join("|") +
    ")(?:\\b.*)?$",
  "i",
);

const SEO_NOISE_RE = /\s*(?:[-—|]\s*)?(?:full\s+match\s+replay|match\s+replay|rugby\s+torrent|torrent\s+free\s+download|download\s+live(?:\s+union)?(?:\s+league)?|live\s+stream\s+video).*$/i;

export function stripSeoNoise(raw = "") {
  return String(raw || "")
    .replace(/\r?\n/g, " ")
    .replace(SEO_NOISE_RE, "")
    .replace(/\s+-\s+/g, " — ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function cleanMatchupTitle(rawTitle = "", sportKey = "rugby") {
  const parsed = parseMatchItem({ name: rawTitle }, sportKey);
  if (parsed.homeTeam && parsed.awayTeam) {
    return `${parsed.homeTeam} vs ${parsed.awayTeam}`;
  }
  return stripSeoNoise(rawTitle) || String(rawTitle || "").trim();
}

export function isRugbyLeagueTitle(rawTitle = "") {
  return /\b(?:nrl|super\s+league|rugby\s+league|league\s+world\s+cup|state\s+of\s+origin)\b/i.test(String(rawTitle || ""));
}

export function isMmaEventTitle(rawTitle = "", sportKey = "") {
  return sportKey === "mma" || /\b(?:ufc|bellator|pfl|one\s+championship|fight\s+night)\b/i.test(String(rawTitle || ""));
}

/**
 * Parses a raw Sports Replay match item into normalized teams, date, competition hint, and search flags.
 * Note: NBA/NFL titles use "Away at Home" ordering while Rugby uses "Home v Away".
 */
export function parseMatchItem(sourceItem = {}, sportKey = "rugby") {
  const rawTitle = String(sourceItem.name || "").trim();
  const date = extractIsoDate(sourceItem.releaseInfo || sourceItem.released || rawTitle);
  const isLeague = sportKey === "rugby" && isRugbyLeagueTitle(rawTitle);

  if (isMmaEventTitle(rawTitle, sportKey)) {
    const cleaned = stripSeoNoise(rawTitle);
    const fightersMatch = cleaned.match(/([A-Za-zÀ-ÿ0-9.'-]+(?:\s+[A-Za-zÀ-ÿ0-9.'-]+)?)\s+(?:v|vs\.?)\s+([A-Za-zÀ-ÿ0-9.'-]+(?:\s+[A-Za-zÀ-ÿ0-9.'-]+)?)$/i);
    return {
      id: sourceItem.id || "",
      sportKey,
      rawTitle,
      cleanTitle: cleaned,
      homeTeam: fightersMatch ? fightersMatch[1].trim() : "",
      awayTeam: fightersMatch ? fightersMatch[2].trim() : "",
      isAwayAtHome: false,
      isRugbyLeague: false,
      isMmaEvent: true,
      date,
      competitionHint: displayCompetitionName("mma", "", rawTitle),
    };
  }

  const head = rawTitle
    .split(/\s+—\s+|\s+-\s+(?:Full\s+Match|Match\s+Replay|\d{1,2}\s+[A-Za-z]+\s+\d{4})/i)[0]
    .replace(SEO_NOISE_RE, "")
    .trim();

  // Check "Away at Home" (NBA/NFL convention) first when "at" or "@" is used.
  const atMatch = head.match(/^(.+?)\s+(?:at|@)\s+(.+)$/i);
  if (atMatch) {
    const awayTeam = stripLeadingRank(atMatch[1].trim());
    const homeTeam = stripLeadingRank(atMatch[2].replace(COMPETITION_TRAILER_RE, "").trim());
    return {
      id: sourceItem.id || "",
      sportKey,
      rawTitle,
      cleanTitle: `${homeTeam} vs ${awayTeam}`,
      displayMatchup: `${awayTeam} @ ${homeTeam}`,
      homeTeam,
      awayTeam,
      isAwayAtHome: true,
      isRugbyLeague: isLeague,
      isMmaEvent: false,
      date,
      competitionHint: displayCompetitionName(sportKey, "", rawTitle),
    };
  }

  const vsMatch = head.match(/^(.+?)\s+(?:v|vs\.?)\s+(.+)$/i);
  if (vsMatch) {
    const homeTeam = stripLeadingRank(vsMatch[1].trim());
    const awayRaw = vsMatch[2].trim();
    const awayTeam = stripLeadingRank(
      sportKey === "rugby"
        ? awayRaw.replace(COMPETITION_TRAILER_RE, "").trim()
        : awayRaw.replace(/\s+(?:download|live|full\s+match|replay|nba|nfl|ncaa).*$/i, "").trim(),
    );
    return {
      id: sourceItem.id || "",
      sportKey,
      rawTitle,
      cleanTitle: `${homeTeam} vs ${awayTeam}`,
      displayMatchup: `${homeTeam} vs ${awayTeam}`,
      homeTeam,
      awayTeam,
      isAwayAtHome: false,
      isRugbyLeague: isLeague,
      isMmaEvent: false,
      date,
      competitionHint: sportKey === "rugby"
        ? classifyRugbyCompetition("", rawTitle)
        : displayCompetitionName(sportKey, "", rawTitle),
    };
  }

  const fallbackClean = stripSeoNoise(rawTitle);
  return {
    id: sourceItem.id || "",
    sportKey,
    rawTitle,
    cleanTitle: fallbackClean,
    displayMatchup: fallbackClean,
    homeTeam: "",
    awayTeam: "",
    isAwayAtHome: false,
    isRugbyLeague: isLeague,
    isMmaEvent: false,
    date,
    competitionHint: displayCompetitionName(sportKey, "", rawTitle),
  };
}

export function parseTeamSeriesItem(sourceItem = {}, sportKey = "rugby") {
  const rawName = String(sourceItem.name || "").trim();
  const cleanName = stripLeadingRank(rawName);
  return {
    id: sourceItem.id || "",
    sportKey,
    rawName,
    cleanName,
    normalizedKey: normalizeKey(cleanName),
  };
}

export function cleanEpisodeOverview(rawOverview = "", { league = "", venue = "", round = "", season = "", date = "", matchup = "" } = {}) {
  const parts = [];
  if (league) {
    const seasonRound = [season, round ? `Round ${round}` : ""].filter(Boolean).join(", ");
    parts.push(seasonRound ? `${league} (${seasonRound})` : league);
  }
  if (matchup) parts.push(matchup);
  if (venue) parts.push(`Venue: ${venue}`);
  if (date) parts.push(`Date: ${date}`);
  if (parts.length) return parts.join(" • ");

  const firstLine = String(rawOverview || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line && !/torrent|free\s+download|live\s+stream\s+video/i.test(line));
  return stripSeoNoise(firstLine || "") || "Full match replay.";
}

export function extractIsoDate(value = "") {
  const text = String(value || "");
  const iso = text.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (iso) return iso[1];
  const dmy = text.match(/\b(\d{2})\.(\d{2})\.(\d{4})\b/);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  return "";
}

export function shiftIsoDate(isoDate, deltaDays) {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return "";
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  if (Number.isNaN(dt.getTime())) return "";
  return dt.toISOString().slice(0, 10);
}

export function dateDiffDays(a, b) {
  if (!a || !b) return Infinity;
  const ta = Date.parse(`${String(a).slice(0, 10)}T00:00:00Z`);
  const tb = Date.parse(`${String(b).slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(ta) || !Number.isFinite(tb)) return Infinity;
  return Math.abs(Math.round((ta - tb) / 86400000));
}
