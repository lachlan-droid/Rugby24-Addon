import { normalizeKey } from "../sportsdb/aliases.js";
import { parseNabXml } from "../torbox/client.js";
import { classifyRelease, formatBytes, scoreReleaseMatch } from "../torbox/matcher.js";
import { isWithinLast12Months } from "../sportsdb/archive.js";

const JUNK_RELEASE_RE = /\b(?:truepdf|ebook|epub|mp3|flac|magazine|charts?|schlager|audiobook|soundtrack|podcast|weigh[\s._-]*in|press[\s._-]*conference|embedded[\s._-]*vlog|countdown[\s._-]*to|pre[\s._-]*match|post[\s._-]*match|rain[\s._-]*delay|ultimate[\s._-]*knockouts|best[\s._-]*of|in[\s._-]*the[\s._-]*noughties)\b/i;
const MIN_VIDEO_BYTES = 120 * 1024 * 1024; // 120 MB minimum to exclude PDFs/samples/audio

const NBA_TEAM_CODES = {
  ATL: "Atlanta Hawks", BOS: "Boston Celtics", BKN: "Brooklyn Nets", CHA: "Charlotte Hornets",
  CHI: "Chicago Bulls", CLE: "Cleveland Cavaliers", DAL: "Dallas Mavericks", DEN: "Denver Nuggets",
  DET: "Detroit Pistons", GSW: "Golden State Warriors", HOU: "Houston Rockets", IND: "Indiana Pacers",
  LAC: "Los Angeles Clippers", LAL: "Los Angeles Lakers", MEM: "Memphis Grizzlies", MIA: "Miami Heat",
  MIL: "Milwaukee Bucks", MIN: "Minnesota Timberwolves", NOP: "New Orleans Pelicans", NYK: "New York Knicks",
  OKC: "Oklahoma City Thunder", ORL: "Orlando Magic", PHI: "Philadelphia 76ers", PHX: "Phoenix Suns",
  POR: "Portland Trail Blazers", SAC: "Sacramento Kings", SAS: "San Antonio Spurs", TOR: "Toronto Raptors",
  UTA: "Utah Jazz", WAS: "Washington Wizards",
};

const NFL_TEAM_NICKNAMES = {
  cardinals: "Arizona Cardinals", arizona: "Arizona Cardinals",
  falcons: "Atlanta Falcons", atlanta: "Atlanta Falcons",
  ravens: "Baltimore Ravens", baltimore: "Baltimore Ravens",
  bills: "Buffalo Bills", buffalo: "Buffalo Bills",
  panthers: "Carolina Panthers", carolina: "Carolina Panthers",
  bears: "Chicago Bears", chicago: "Chicago Bears",
  bengals: "Cincinnati Bengals", cincinnati: "Cincinnati Bengals",
  browns: "Cleveland Browns", cleveland: "Cleveland Browns",
  cowboys: "Dallas Cowboys", dallas: "Dallas Cowboys",
  broncos: "Denver Broncos", denver: "Denver Broncos",
  lions: "Detroit Lions", detroit: "Detroit Lions",
  packers: "Green Bay Packers", "green bay": "Green Bay Packers",
  texans: "Houston Texans", houston: "Houston Texans",
  colts: "Indianapolis Colts", indianapolis: "Indianapolis Colts",
  jaguars: "Jacksonville Jaguars", jacksonville: "Jacksonville Jaguars",
  chiefs: "Kansas City Chiefs", "kansas city": "Kansas City Chiefs",
  raiders: "Las Vegas Raiders", "las vegas": "Las Vegas Raiders",
  chargers: "Los Angeles Chargers",
  rams: "Los Angeles Rams",
  dolphins: "Miami Dolphins", miami: "Miami Dolphins",
  vikings: "Minnesota Vikings", minnesota: "Minnesota Vikings",
  patriots: "New England Patriots", "new england": "New England Patriots",
  saints: "New Orleans Saints", "new orleans": "New Orleans Saints",
  giants: "New York Giants",
  jets: "New York Jets",
  eagles: "Philadelphia Eagles", philadelphia: "Philadelphia Eagles",
  steelers: "Pittsburgh Steelers", pittsburgh: "Pittsburgh Steelers",
  "49ers": "San Francisco 49ers", "san francisco": "San Francisco 49ers",
  seahawks: "Seattle Seahawks", seattle: "Seattle Seahawks",
  buccaneers: "Tampa Bay Buccaneers", "tampa bay": "Tampa Bay Buccaneers",
  titans: "Tennessee Titans", tennessee: "Tennessee Titans",
  commanders: "Washington Commanders", washington: "Washington Commanders",
};

const NRL_TEAM_NICKNAMES = {
  broncos: "Brisbane Broncos", raiders: "Canberra Raiders", bulldogs: "Canterbury Bulldogs",
  sharks: "Cronulla Sharks", dolphins: "Dolphins", titans: "Gold Coast Titans",
  "sea eagles": "Manly Sea Eagles", manly: "Manly Sea Eagles", storm: "Melbourne Storm",
  knights: "Newcastle Knights", warriors: "New Zealand Warriors", "nz warriors": "New Zealand Warriors",
  cowboys: "North Queensland Cowboys", eels: "Parramatta Eels", panthers: "Penrith Panthers",
  rabbitohs: "South Sydney Rabbitohs", dragons: "St George Illawarra Dragons",
  roosters: "Sydney Roosters", tigers: "Wests Tigers",
  qld: "Queensland Maroons", nsw: "New South Wales Blues",
};

export const BACKFILL_QUERIES = {
  ufc: [
    { q: "UFC", cat: "5060", pages: 4 },
  ],
  "rugby-league": [
    { q: "NRL", cat: "5060", pages: 3 },
    { q: "Rugby League", cat: "5060", pages: 2 },
    { q: "State of Origin", cat: "5060", pages: 1 },
    { q: "Super League Rugby", cat: "5060", pages: 1 },
    { q: "DARKSPORT", cat: "5060", pages: 2 },
  ],
  "rugby-union": [
    { q: "Six Nations", cat: "5060", pages: 2 },
    { q: "Nations Championship", cat: "5060", pages: 1 },
    { q: "Rugby", cat: "5060", pages: 3 },
    { q: "Premiership Rugby", cat: "5060", pages: 1 },
    { q: "Super Rugby", cat: "5060", pages: 1 },
    { q: "Rugby Championship", cat: "5060", pages: 1 },
    { q: "Champions Cup Rugby", cat: "5060", pages: 1 },
    { q: "DARKSPORT", cat: "5060", pages: 2 },
  ],
  nba: [
    { q: "NBA", cat: "5060", pages: 4 },
  ],
  nfl: [
    { q: "NFL", cat: "5060", pages: 4 },
    { q: "NFL Condensed", cat: "5060", pages: 2 },
  ],
  cricket: [
    { q: "Cricket", cat: "5060", pages: 3 },
    { q: "Big Bash", cat: "5060", pages: 1 },
    { q: "IPL Cricket", cat: "5060", pages: 1 },
    { q: "DARKSPORT", cat: "5060", pages: 2 },
  ],
};

export function extractReleaseDate(title = "", pubDate = "") {
  const raw = String(title || "").replace(/[._]+/g, " ");
  // YYYY MM DD or YYYY-MM-DD
  let m = raw.match(/(?:^|[^0-9])(20\d{2})[\s-](\d{2})[\s-](\d{2})(?:[^0-9]|$)/);
  if (m && Number(m[2]) <= 12 && Number(m[3]) <= 31) return `${m[1]}-${m[2]}-${m[3]}`;
  // YYYYMMDD (e.g. NBA_20261208_SAS__MEM)
  m = raw.match(/(?:^|[^0-9])(20\d{2})(\d{2})(\d{2})(?:[^0-9]|$)/);
  if (m && Number(m[2]) <= 12 && Number(m[3]) <= 31) return `${m[1]}-${m[2]}-${m[3]}`;
  // DD-MM-YYYY or DD MM YYYY
  m = raw.match(/(?:^|[^0-9])(\d{2})[\s-](\d{2})[\s-](20\d{2})(?:[^0-9]|$)/);
  if (m && Number(m[2]) <= 12 && Number(m[1]) <= 31) return `${m[3]}-${m[2]}-${m[1]}`;
  // DD MM with YYYY earlier (e.g. NFL_2026_W13_..._07_12_1080p)
  const yearMatch = raw.match(/(?:^|[^0-9])(20\d{2})(?:[^0-9]|$)/);
  const dmMatch = raw.match(/(?:^|[^0-9])(\d{2})[\s-](\d{2})[\s-]+(?:1080|720|2160|480|4k)/i);
  if (yearMatch && dmMatch && Number(dmMatch[2]) <= 12 && Number(dmMatch[1]) <= 31) {
    return `${yearMatch[1]}-${dmMatch[2]}-${dmMatch[1]}`;
  }
  // Fallback to RSS pubDate
  if (pubDate) {
    const dt = new Date(pubDate);
    if (!Number.isNaN(dt.getTime())) return dt.toISOString().slice(0, 10);
  }
  return "";
}

function expandNickname(name, archiveKey) {
  const cleaned = String(name || "").replace(/[._]+/g, " ").replace(/\s+/g, " ").trim();
  const key = cleaned.toLowerCase();
  if (archiveKey === "nfl" && NFL_TEAM_NICKNAMES[key]) return NFL_TEAM_NICKNAMES[key];
  if (archiveKey === "rugby-league" && NRL_TEAM_NICKNAMES[key]) return NRL_TEAM_NICKNAMES[key];
  if (archiveKey === "nba" && NBA_TEAM_CODES[cleaned.toUpperCase()]) return NBA_TEAM_CODES[cleaned.toUpperCase()];
  return cleaned;
}

function slugId(prefix, value) {
  const clean = normalizeKey(value).replace(/\s+/g, "-").slice(0, 64);
  return `${prefix}-${clean}`;
}

export function isValidSportsNzb(item, archiveKey, nowMs = Date.now()) {
  if (!item?.title || !item?.downloadUrl) return false;
  const spacedTitle = String(item.title || "").replace(/[._]+/g, " ");
  if (JUNK_RELEASE_RE.test(spacedTitle)) return false;
  if (item.size > 0 && item.size < MIN_VIDEO_BYTES) return false;

  // Reject retro classic re-uploads that explicitly reference years older than the rolling 12-month window
  const nowYear = new Date(nowMs).getUTCFullYear();
  for (const ym of spacedTitle.matchAll(/(?:^|[^0-9])(19\d{2}|20\d{2})(?:[^0-9]|$)/g)) {
    const yr = Number(ym[1]);
    if (yr < nowYear - 1) return false;
  }
  // Reject 2-digit retro upload dates like "12 26 09" or "Union 09"
  if (/\b(?:0[0-9]|1[0-9])\b/.test(spacedTitle) && /\b(?:pdtv|xvid|dvdrip|ws\s+pdtv)\b/i.test(spacedTitle)) {
    return false;
  }

  const date = extractReleaseDate(item.title, item.pubDate);
  if (!isWithinLast12Months(date, nowMs)) return false;

  const t = spacedTitle;
  if (archiveKey === "ufc") {
    if (!/\bufc\b/i.test(t) || /\bbjj\b/i.test(t)) return false;
    const ppvNum = t.match(/\bufc\s+(\d{1,3})\b/i);
    if (ppvNum && Number(ppvNum[1]) < 300) return false;
  } else if (archiveKey === "rugby-league") {
    if (!/\b(?:nrlw?|rugby[\s-]*league|state[\s-]*of[\s-]*origin|super[\s-]*league)\b/i.test(t)) return false;
    if (/\b(?:uefa|champions[\s-]*league|soccer|football[\s-]*club|the[\s-]*game[\s-]*plan)\b/i.test(t)) return false;
  } else if (archiveKey === "rugby-union") {
    if (/\b(?:nrlw?|rugby[\s-]*league|state[\s-]*of[\s-]*origin|super[\s-]*league|uefa|soccer|a[\s-]*league|formula\s*1|nfl|nba|cricket|ufc)\b/i.test(t)) return false;
    if (!/\b(?:rugby|six[\s-]*nations|top[\s-]*14|premiership|urc|champions[\s-]*cup|super[\s-]*rugby|nations[\s-]*championship)\b/i.test(t)) return false;
  } else if (archiveKey === "nba") {
    if (!/\bnba\b/i.test(t)) return false;
  } else if (archiveKey === "nfl") {
    if (!/\bnfl\b/i.test(t)) return false;
  } else if (archiveKey === "cricket") {
    if (!/\b(?:cricket|big[\s-]*bash|\bbbl\b|\bipl\b|ashes|test[\s-]*match|t20|odi)\b/i.test(t)) return false;
  }
  return true;
}

/**
 * Parses a raw NZBFinder release title into a normalized match card descriptor so multiple
 * quality/part/condensed uploads for the same match group together cleanly.
 */
export function parseNzbMatchDescriptor(item, archiveKey) {
  const raw = String(item.title || "");
  const spaced = raw.replace(/[._]+/g, " ").replace(/\s+/g, " ").trim();
  const date = extractReleaseDate(raw, item.pubDate);
  const year = date.slice(0, 4);

  // 1. UFC numbered PPV (e.g. UFC 325 / UFC 328) or UFC Fight Night NNN
  if (archiveKey === "ufc") {
    const ppv = spaced.match(/\bUFC\s+(\d{2,4})\b/i);
    if (ppv) {
      const num = ppv[1];
      const matchup = spaced.match(/\b([A-Za-z-]+)\s+vs\.?\s+([A-Za-z-]+(?:\s+2)?)\b/i);
      const title = matchup ? `UFC ${num}: ${matchup[1]} vs ${matchup[2]}` : `UFC ${num}`;
      return {
        groupKey: `ufc-${num}`,
        idEvent: `nzb-ufc-${num}`,
        strEvent: title,
        strLeague: "UFC",
        strSport: "Fighting",
        dateEvent: date,
        strHomeTeam: "",
        strAwayTeam: "",
      };
    }
    const fn = spaced.match(/\bUFC\s+Fight\s+Night\s+(\d{2,4})(?:\s+([A-Za-z-]+)\s+vs\.?\s+([A-Za-z-]+))?/i);
    if (fn) {
      const title = fn[2] && fn[3]
        ? `UFC Fight Night ${fn[1]}: ${fn[2]} vs ${fn[3]}`
        : `UFC Fight Night ${fn[1]}`;
      return {
        groupKey: `ufc-fn-${fn[1]}`,
        idEvent: `nzb-ufc-fn-${fn[1]}`,
        strEvent: title,
        strLeague: "UFC",
        strSport: "Fighting",
        dateEvent: date,
        strHomeTeam: "",
        strAwayTeam: "",
      };
    }
    const clean = spaced.replace(/\b(?:720p|1080p|2160p|4k|web|hdtv|prelims|main\s+card|early\s+prelims|h\s*264|x264).*$/i, "").trim();
    return {
      groupKey: slugId("ufc", `${clean}-${date}`),
      idEvent: slugId("nzb-ufc", `${clean}-${date}`),
      strEvent: clean,
      strLeague: "UFC",
      strSport: "Fighting",
      dateEvent: date,
      strHomeTeam: "",
      strAwayTeam: "",
    };
  }

  // 2. NBA 3-letter code format: NBA_20261208_SAS__MEM_1080p60
  if (archiveKey === "nba") {
    const codeMatch = spaced.match(/\bNBA\s+20\d{6}\s+([A-Z]{3})\s+([A-Z]{3})\b/);
    if (codeMatch && NBA_TEAM_CODES[codeMatch[1]] && NBA_TEAM_CODES[codeMatch[2]]) {
      const away = NBA_TEAM_CODES[codeMatch[1]];
      const home = NBA_TEAM_CODES[codeMatch[2]];
      return {
        groupKey: slugId("nba", `${away}-${home}-${date}`),
        idEvent: slugId("nzb-nba", `${away}-${home}-${date}`),
        strEvent: `${away} @ ${home}`,
        strLeague: "NBA",
        strSport: "Basketball",
        dateEvent: date,
        strHomeTeam: home,
        strAwayTeam: away,
      };
    }
  }

  // 3. Generic Team vs/v/at Team extraction (works for NRL, Rugby Union, NBA, NFL, Cricket)
  const stripped = spaced
    .replace(/\b(?:(?:1080|720|2160|480|576)[pi][a-z0-9]*|4k|uhd|hdtv|web[\s-]*dl|web|pdtv|x264|h\s*264|x265|hevc|xvid|aac[\d.]*|ddp[\d.]*|wav|condensed|manningcast|post\s+match|pre\s+match|highlights?|sky\s+sports?|espn\d*|cbs|nbc|fox|tnt|prime|stan|kayo|darksport|billie|creative24|jff|fbb|halud)\b.*$/i, "")
    .replace(/\b(?:1st|2nd|3rd|4th|5th)\s+test\b.*$/i, "")
    .replace(/\bday\s+\d+\b.*$/i, "")
    .replace(/\b(?:20\d{2}\s+\d{2}\s+\d{2}|\d{2}\s+\d{2}\s+20\d{2}|\d{2}\s+\d{2}|week\s*\d+|w\d{1,2})\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

  const pairMatch = stripped.match(/([A-Za-z0-9' -]{2,40}?)\s+(?:vs\.?|v|at)\s+([A-Za-z0-9' -]{2,40})$/i);
  let left = "";
  let right = "";
  if (pairMatch) {
    // Trim leading league/round tokens from left team (e.g. "NRL 2026 Grand Final Roosters" -> "Roosters")
    left = pairMatch[1]
      .replace(/^(?:.*?)(?:\b(?:grand\s+final|preliminary\s+final\s*\d*|qualifying\s+final\s*\d*|elimination\s+final\s*\d*|semi[\s-]*final\s*\d*|quarter[\s-]*final\s*\d*|final|state\s+of\s+origin(?:\s+game\s*\d*)?|nations\s+championship|group\s+[a-d]|round\s+\d+|rd\s*\d+|week\s*\d+|game\s+\d+|w\d{1,2}|r\d{1,2}|sf|qf|nrlw?|nfl|nba(?:\s+cup)?|cricket|big\s+bash|bbl|ipl|ashes|t20i?|odi|six\s+nations|super\s+rugby(?:\s+pacific)?|super\s+league|champions\s+cup|premiership|top\s*14|urc|united\s+rugby\s+championship|rugby(?:\s+league)?(?:\s+world\s+cup)?(?:\s+womens)?|playoffs?|wild\s*card|divisional|super\s+bowl|mens|womens|guinness|20\d{2})\s+)+/i, "")
      .trim();
    right = pairMatch[2]
      .replace(/\s+(?:1st|2nd|3rd|4th|5th)\s+test.*$/i, "")
      .replace(/\s+day\s+\d+.*$/i, "")
      .trim();
  }

  const teamA = expandNickname(left, archiveKey);
  const teamB = expandNickname(right, archiveKey);
  const isAt = /\bat\b/i.test(stripped);

  const leagueLabel = archiveKey === "rugby-league"
    ? (/world\s+cup/i.test(spaced) ? "Rugby League World Cup" : /state\s+of\s+origin/i.test(spaced) ? "State of Origin" : /super\s+league/i.test(spaced) ? "Super League" : "NRL")
    : archiveKey === "rugby-union"
      ? (/six\s+nations/i.test(spaced) ? "Six Nations Championship" : /nations\s+championship/i.test(spaced) ? "Nations Championship" : /super\s+rugby/i.test(spaced) ? "Super Rugby" : /top\s*14/i.test(spaced) ? "French Top 14" : /prem/i.test(spaced) ? "English Prem Rugby" : /urc|united\s+rugby/i.test(spaced) ? "United Rugby Championship" : /champions\s+cup/i.test(spaced) ? "Champions Cup" : "Rugby Union")
      : archiveKey === "nba"
        ? "NBA"
        : archiveKey === "nfl"
          ? "NFL"
          : (/big\s+bash|\bbbl\b/i.test(spaced) ? "Big Bash League" : /\bipl\b/i.test(spaced) ? "IPL" : "Cricket");

  const sportName = archiveKey === "nba"
    ? "Basketball"
    : archiveKey === "nfl"
      ? "American Football"
      : archiveKey === "cricket"
        ? "Cricket"
        : "Rugby";

  if (teamA && teamB) {
    const homeTeam = isAt ? teamB : teamA;
    const awayTeam = isAt ? teamA : teamB;
    const display = isAt ? `${awayTeam} @ ${homeTeam}` : `${homeTeam} vs ${awayTeam}`;
    const sortedPair = [normalizeKey(teamA), normalizeKey(teamB)].sort().join("-");
    // Group Cricket test days together under the same test or date
    const groupDate = date.slice(0, 7); // YYYY-MM avoids splitting ±1 day upload dates into duplicate cards!
    return {
      groupKey: `${archiveKey}-${sortedPair}-${groupDate}`,
      idEvent: slugId(`nzb-${archiveKey}`, `${sortedPair}-${date || year}`),
      strEvent: display,
      strLeague: leagueLabel,
      strSport: sportName,
      dateEvent: date,
      strHomeTeam: homeTeam,
      strAwayTeam: awayTeam,
    };
  }

  const fallbackName = stripped || spaced;
  return {
    groupKey: slugId(archiveKey, `${fallbackName}-${date}`),
    idEvent: slugId(`nzb-${archiveKey}`, `${fallbackName}-${date}`),
    strEvent: fallbackName,
    strLeague: leagueLabel,
    strSport: sportName,
    dateEvent: date,
    strHomeTeam: "",
    strAwayTeam: "",
  };
}

export function stripApiKeyFromUrl(rawUrl = "") {
  if (!rawUrl) return "";
  try {
    const u = new URL(rawUrl);
    u.searchParams.delete("apikey");
    u.searchParams.delete("api_key");
    u.searchParams.delete("token");
    return u.href;
  } catch {
    return String(rawUrl || "");
  }
}

export function compactStreamEntry(item) {
  const rel = classifyRelease(item.title);
  return {
    title: item.title,
    url: stripApiKeyFromUrl(item.downloadUrl),
    size: item.size || 0,
    sizeLabel: formatBytes(item.size),
    sourceName: item.sourceName || "NZBFinder",
    replayType: rel.replayType,
    quality: rel.quality,
    fps: rel.fps,
    broadcaster: rel.broadcaster,
    pubDate: item.pubDate || "",
  };
}

/**
 * Queries NZBFinder across configured pages for a sport, groups valid releases into match
 * entries, links them to existing TheSportsDB archive events in KV (when present), and
 * merges into the `archive:<archiveKey>` KV bundle with automatic 365-day pruning.
 */
export async function backfillSportFromNzbFinder({
  archiveKey,
  apiKey,
  store,
  sportsDbClient = null,
  fetchImpl = fetch,
  maxAgeDays = 365,
  maxPagesOverride = null,
  maxSportsDbLookups = 0,
  nowMs = Date.now(),
} = {}) {
  const queries = BACKFILL_QUERIES[archiveKey] || [];
  if (!queries.length || !apiKey) return { archiveKey, fetchedReleases: 0, matchedMatches: 0, totalPlayable: 0 };

  const doFetch = (...args) => fetchImpl(...args);
  const rawReleases = [];

  for (const qSpec of queries) {
    const pages = maxPagesOverride ? Math.min(qSpec.pages, maxPagesOverride) : qSpec.pages;
    for (let page = 0; page < pages; page += 1) {
      const url = new URL("https://nzbfinder.ws/api");
      url.searchParams.set("t", "search");
      url.searchParams.set("q", qSpec.q);
      if (qSpec.cat) url.searchParams.set("cat", qSpec.cat);
      url.searchParams.set("maxage", String(maxAgeDays));
      url.searchParams.set("limit", "100");
      url.searchParams.set("offset", String(page * 100));
      url.searchParams.set("apikey", apiKey);

      const res = await doFetch(url.href, {
        headers: { Accept: "application/rss+xml, application/xml, text/xml" },
      });
      if (!res.ok) break;
      const xml = await res.text();
      const parsed = parseNabXml(xml, { kind: "newznab", sourceName: "NZBFinder" });
      rawReleases.push(...parsed);
      if (parsed.length < 100) break;
    }
  }

  // Deduplicate releases by URL/title and filter valid sports video releases within 365 days
  const seenUrls = new Set();
  const validReleases = [];
  for (const item of rawReleases) {
    if (!isValidSportsNzb(item, archiveKey, nowMs)) continue;
    const dedupKey = `${item.title.toLowerCase()}|${item.size}`;
    if (seenUrls.has(dedupKey)) continue;
    seenUrls.add(dedupKey);
    validReleases.push(item);
  }

  const bundle = await store.getArchiveBundle(archiveKey);
  const existingSportsDbEntries = Object.entries(bundle || {})
    .filter(([id, rec]) => !id.startsWith("nzb-") && rec?.event);

  const grouped = new Map();
  const sportKey = archiveKey === "ufc"
    ? "mma"
    : archiveKey === "nba"
      ? "basketball"
      : archiveKey === "nfl"
        ? "football"
        : archiveKey === "cricket"
          ? "cricket"
          : "rugby";

  for (const rel of validReleases) {
    const desc = parseNzbMatchDescriptor(rel, archiveKey);
    const streamObj = compactStreamEntry(rel);

    // Try attaching directly to an already-cached TheSportsDB event in this archive bundle!
    let targetId = "";
    let bestScore = 0;
    for (const [evId, rec] of existingSportsDbEntries) {
      const score = scoreReleaseMatch(rel.title, rec.event, sportKey);
      if (score > bestScore && score >= 0.72) {
        bestScore = score;
        targetId = evId;
      }
    }

    const mapKey = targetId ? `sdb:${targetId}` : `nzb:${desc.groupKey}`;
    if (!grouped.has(mapKey)) {
      grouped.set(mapKey, {
        targetId: targetId || desc.idEvent,
        existingEvent: targetId ? bundle[targetId]?.event : null,
        descriptor: desc,
        streams: [],
      });
    }
    const entry = grouped.get(mapKey);
    if (!entry.streams.some((s) => s.title === streamObj.title)) {
      entry.streams.push(streamObj);
    }
  }

  const nowIso = new Date(nowMs).toISOString();
  let sportsDbEnriched = 0;
  let storedCount = 0;
  const freshlySeenIds = new Set();

  for (const item of grouped.values()) {
    let event = item.existingEvent;
    let idEvent = item.targetId;

    // Optional paced SportsDB enrichment for newly discovered NZB-only matches
    if (!event && sportsDbClient && sportsDbEnriched < maxSportsDbLookups && sportsDbClient.hasBudget(1)) {
      const looked = await sportsDbClient.lookupMatchEvent({
        sportKey,
        cleanTitle: item.descriptor.strEvent,
        homeTeam: item.descriptor.strHomeTeam,
        awayTeam: item.descriptor.strAwayTeam,
        isMmaEvent: archiveKey === "ufc",
        isRugbyLeague: archiveKey === "rugby-league",
        date: item.descriptor.dateEvent,
      });
      if (looked) {
        event = looked;
        idEvent = looked.idEvent || idEvent;
        sportsDbEnriched += 1;
      }
    }

    if (!event) {
      event = {
        idEvent,
        strEvent: item.descriptor.strEvent,
        strSport: item.descriptor.strSport,
        strLeague: item.descriptor.strLeague,
        idLeague: "",
        strSeason: item.descriptor.dateEvent.slice(0, 4),
        intRound: "",
        dateEvent: item.descriptor.dateEvent,
        strTime: "",
        strVenue: "",
        strCountry: "",
        strHomeTeam: item.descriptor.strHomeTeam,
        strAwayTeam: item.descriptor.strAwayTeam,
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

    freshlySeenIds.add(idEvent);

    // On full 12m rebuilds replace streams cleanly with fresh validated set; on incremental runs merge with existing
    const existingStreams = Array.isArray(bundle[idEvent]?.streams) ? bundle[idEvent].streams : [];
    // Rugby24/OK.ru instant streams are owned by the Rugby24 sync and always survive NZB rebuilds
    const okruStreams = existingStreams.filter((s) => s?.kind === "okru");
    const prevStreams = maxAgeDays >= 300 ? [] : existingStreams.filter((s) => s?.kind !== "okru");
    const mergedStreams = [...prevStreams];
    for (const s of item.streams) {
      if (!mergedStreams.some((x) => x.title === s.title)) mergedStreams.push(s);
    }
    // Prioritize Full Match 1080p > Condensed 1080p > Full Match 720p > Highlights
    const streamWeight = (s) =>
      (s.replayType === "full" ? 100 : s.replayType === "condensed" ? 80 : 30) +
      (s.quality === "4K" ? 40 : s.quality === "1080p" ? 30 : s.quality === "720p" ? 15 : 0);
    mergedStreams.sort((a, b) => streamWeight(b) - streamWeight(a));

    const finalStreams = [...okruStreams, ...mergedStreams].slice(0, 10);
    const record = await store.setArchiveEvent(archiveKey, sportKey, event, nowIso, finalStreams);
    if (record) storedCount += 1;
  }

  // Rolling 365-day pruning (+ remove obsolete/retro nzb-* entries when doing a full 12m rebuild)
  const bundleKey = `archive:${archiveKey}`;
  const updatedBundle = await store.getArchiveBundle(archiveKey);
  let pruned = 0;
  for (const [id, rec] of Object.entries(updatedBundle)) {
    const expired = !isWithinLast12Months(rec?.event?.dateEvent, nowMs);
    const staleNzb = maxAgeDays >= 300 && id.startsWith("nzb-") && !freshlySeenIds.has(id);
    if (expired || staleNzb) {
      delete updatedBundle[id];
      store.recordDelete(bundleKey, id);
      pruned += 1;
    }
  }

  const kvWrites = await store.flush();
  const totalPlayable = Object.values(updatedBundle).filter((r) => Array.isArray(r?.streams) && r.streams.length > 0).length;
  return {
    archiveKey,
    fetchedReleases: rawReleases.length,
    validReleases: validReleases.length,
    groupedMatches: grouped.size,
    storedCount,
    sportsDbEnriched,
    pruned,
    totalEvents: Object.keys(updatedBundle).length,
    totalPlayable,
    kvWrites,
  };
}
