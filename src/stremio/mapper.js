import {
  RUGBY_COMPETITION_ROWS,
  SPORTS_CONFIG,
  classifyRugbyCompetition,
  displayCompetitionName,
  normalizeKey,
} from "../sportsdb/aliases.js";
import {
  cleanEpisodeOverview,
  extractIsoDate,
  parseMatchItem,
  parseTeamSeriesItem,
} from "../sportsdb/parser.js";

export const ADDON_ID = "com.sportsdb.replay.companion";
export const ADDON_VERSION = "1.0.0";
export const PAGE_SIZE = 50;

const RUGBY_GENRES = [
  "Premiership Rugby",
  "Top 14",
  "URC",
  "Champions Cup",
  "Challenge Cup",
  "Six Nations",
  "Nations Championship",
  "Super Rugby",
  "Internationals",
  "Rugby League",
  "Women's Rugby",
  "Rugby Union",
];

const BASKETBALL_GENRES = ["NBA", "NCAA Men's Basketball", "EuroLeague", "WNBA"];
const FOOTBALL_GENRES = ["NFL", "NCAA Football"];

export function buildManifest({ version = ADDON_VERSION } = {}) {
  const standardExtras = [
    { name: "search", isRequired: false },
    { name: "skip", isRequired: false },
  ];

  const catalogs = [
    {
      type: "movie",
      id: "sportsdb-rugby",
      name: "Rugby",
      extra: [
        { name: "genre", isRequired: false, options: RUGBY_GENRES },
        ...standardExtras,
      ],
    },
    ...RUGBY_COMPETITION_ROWS.map((row) => ({
      type: "movie",
      id: row.id,
      name: row.name,
      extra: standardExtras,
    })),
    {
      type: "movie",
      id: "sportsdb-basketball",
      name: "Basketball",
      extra: [
        { name: "genre", isRequired: false, options: BASKETBALL_GENRES },
        ...standardExtras,
      ],
    },
    {
      type: "movie",
      id: "sportsdb-football",
      name: "American Football",
      extra: [
        { name: "genre", isRequired: false, options: FOOTBALL_GENRES },
        ...standardExtras,
      ],
    },
    {
      type: "movie",
      id: "sportsdb-mma",
      name: "UFC / MMA",
      extra: standardExtras,
    },
    {
      type: "series",
      id: "sportsdb-rugby-teams",
      name: "Rugby Teams",
      extra: standardExtras,
    },
    {
      type: "series",
      id: "sportsdb-basketball-teams",
      name: "Basketball Teams",
      extra: standardExtras,
    },
    {
      type: "series",
      id: "sportsdb-football-teams",
      name: "Football Teams",
      extra: standardExtras,
    },
  ];

  return {
    id: ADDON_ID,
    version,
    name: "Sports Replay+ (SportsDB)",
    description:
      "TheSportsDB posters, team badges, competition rows, and clean match metadata for Sports Replay on Nuvio TV. Streams remain handled by Sports Replay + TorBox.",
    resources: [
      { name: "catalog", types: ["movie", "series"] },
      { name: "meta", types: ["movie", "series"], idPrefixes: ["sports-replay:", "team."] },
    ],
    types: ["movie", "series"],
    catalogs,
    behaviorHints: {
      configurable: false,
      adult: false,
      p2p: false,
    },
  };
}

export function posterEndpointUrl(origin, basePath, sportKey, itemId) {
  const cleanOrigin = String(origin || "").replace(/\/+$/, "");
  const cleanBase = String(basePath || "").replace(/\/+$/, "");
  return `${cleanOrigin}${cleanBase}/poster/${encodeURIComponent(sportKey)}/${encodeURIComponent(itemId)}.svg`;
}

export function buildMatchMeta(sourceItem, cachedEvent, sportKey, { origin = "", basePath = "" } = {}) {
  const parsed = parseMatchItem(sourceItem, sportKey);
  const event = cachedEvent || null;
  const sportLabel = SPORTS_CONFIG[sportKey]?.sportLabel || "Sports";

  const competition = displayCompetitionName(
    sportKey,
    event?.strLeague,
    sourceItem.name,
    sourceItem.genre || sourceItem.genres,
  );

  const homeTeam = event?.strHomeTeam || parsed.homeTeam;
  const awayTeam = event?.strAwayTeam || parsed.awayTeam;

  let displayName;
  if (parsed.isMmaEvent) {
    displayName = event?.strEvent || parsed.cleanTitle || sourceItem.name;
  } else if (homeTeam && awayTeam) {
    displayName = parsed.isAwayAtHome
      ? `${awayTeam} @ ${homeTeam}`
      : `${homeTeam} vs ${awayTeam}`;
  } else {
    displayName = event?.strEvent || parsed.cleanTitle || sourceItem.name;
  }

  const date = event?.dateEvent || parsed.date || String(sourceItem.releaseInfo || "").slice(0, 10);
  const fallbackPoster = origin ? posterEndpointUrl(origin, basePath, sportKey, sourceItem.id) : "";
  const artwork = event?.strThumb || fallbackPoster || sourceItem.poster || undefined;
  const background = event?.strThumb || event?.strBanner || fallbackPoster || sourceItem.background || undefined;
  const logo = event?.strLeagueBadge || undefined;

  const genres = [...new Set([sportLabel, competition].filter(Boolean))];
  const seasonRound = [event?.strSeason, event?.intRound ? `Round ${event.intRound}` : ""]
    .filter(Boolean)
    .join(", ");

  const descParts = [];
  if (competition) {
    descParts.push(seasonRound ? `${competition} (${seasonRound})` : competition);
  }
  descParts.push(displayName);
  if (event?.strVenue) descParts.push(`Venue: ${event.strVenue}`);
  if (date) descParts.push(`Date: ${date}`);
  const summaryLine = descParts.join(" • ");
  const description = event?.strDescriptionEN
    ? `${summaryLine}\n\n${event.strDescriptionEN}`
    : `${summaryLine}.`;

  const rugbyCategory = sportKey === "rugby"
    ? classifyRugbyCompetition(event?.strLeague || "", sourceItem.name)
    : competition;

  return {
    meta: {
      id: sourceItem.id,
      type: "movie",
      name: displayName,
      posterShape: "landscape",
      poster: artwork,
      landscapePoster: artwork,
      background,
      logo,
      description,
      releaseInfo: date || undefined,
      released: date ? `${date}T00:00:00.000Z` : undefined,
      runtime: sourceItem.runtime || (sportKey === "rugby" ? "2h" : "2h 30m"),
      country: event?.strCountry || undefined,
      genres,
      behaviorHints: {
        defaultVideoId: sourceItem.id,
      },
    },
    category: rugbyCategory,
    competition,
    parsed,
  };
}

export function buildTeamSeriesPreview(sourceItem, cachedTeam, sportKey) {
  const parsed = parseTeamSeriesItem(sourceItem, sportKey);
  const team = cachedTeam || null;
  const sportLabel = SPORTS_CONFIG[sportKey]?.sportLabel || "Sports";
  const displayName = team?.strTeam || parsed.cleanName || sourceItem.name;
  const poster = team?.strBadge || sourceItem.poster || undefined;
  const background = team?.strFanart1 || team?.strStadiumThumb || team?.strBanner || sourceItem.background || poster;
  const genres = [...new Set([sportLabel, team?.strLeague].filter(Boolean))];

  const descParts = [
    team?.strLeague,
    team?.strStadium ? `Home: ${team.strStadium}` : "",
    team?.strCountry,
  ].filter(Boolean);
  const description = descParts.length
    ? `${displayName} — ${descParts.join(" • ")}.${team?.strDescriptionEN ? `\n\n${team.strDescriptionEN}` : ""}`
    : `${displayName} — ${sportLabel} match replays.`;

  return {
    id: sourceItem.id,
    type: "series",
    name: displayName,
    posterShape: "square",
    poster,
    background,
    logo: team?.strBadge || undefined,
    description,
    releaseInfo: sourceItem.releaseInfo || String(new Date().getUTCFullYear()),
    genres,
  };
}

export function buildTeamSeriesMeta(sourceSeriesMeta, cachedTeam, eventBundle, sportKey, { origin = "", basePath = "" } = {}) {
  const preview = buildTeamSeriesPreview(sourceSeriesMeta, cachedTeam, sportKey);
  const eventsList = Object.entries(eventBundle || {})
    .filter(([, rec]) => rec?.status === "matched" && rec.event)
    .map(([itemId, rec]) => ({ itemId, event: rec.event }));

  const videos = (Array.isArray(sourceSeriesMeta?.videos) ? sourceSeriesMeta.videos : []).map((video) => {
    const epDate = extractIsoDate(video.released || video.overview || video.title);
    const parsedEp = parseMatchItem({ name: video.title, releaseInfo: epDate }, sportKey);

    // Match this team episode to a cached event by date + team pair so we can enrich title, overview & thumbnail
    const matchedEntry = eventsList.find(({ event }) => {
      if (epDate && event.dateEvent && epDate !== event.dateEvent) return false;
      const evKey = normalizeKey(`${event.strHomeTeam} ${event.strAwayTeam}`);
      const hKey = normalizeKey(parsedEp.homeTeam);
      const aKey = normalizeKey(parsedEp.awayTeam);
      return hKey && aKey && evKey.includes(hKey.split(" ")[0]) && evKey.includes(aKey.split(" ")[0]);
    });

    const ev = matchedEntry?.event || null;
    const competition = displayCompetitionName(sportKey, ev?.strLeague, video.title || video.overview);
    const cleanTitle = ev?.strEvent || parsedEp.displayMatchup || parsedEp.cleanTitle || video.title;
    const thumbnail = ev?.strThumb ||
      (matchedEntry && origin ? posterEndpointUrl(origin, basePath, sportKey, matchedEntry.itemId) : video.thumbnail || undefined);

    return {
      // CRITICAL: Preserve exact id, season, and episode so Sports Replay resolves TorBox streams!
      id: video.id,
      season: video.season,
      episode: video.episode,
      released: video.released || (epDate ? `${epDate}T00:00:00.000Z` : undefined),
      title: cleanTitle,
      thumbnail,
      overview: cleanEpisodeOverview(video.overview, {
        league: competition,
        venue: ev?.strVenue,
        round: ev?.intRound,
        season: ev?.strSeason,
        date: epDate || ev?.dateEvent,
        matchup: cleanTitle,
      }),
    };
  });

  return {
    ...preview,
    videos,
  };
}

export function parseExtraSegment(raw = "") {
  const result = {};
  if (!raw) return result;
  for (const part of raw.split("&")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const key = decodeURIComponent(part.slice(0, eq)).trim();
    const value = decodeURIComponent(part.slice(eq + 1)).trim();
    if (key) result[key] = value;
  }
  return result;
}

export function filterAndPaginateMetas(entries, extras = {}, pageSize = PAGE_SIZE) {
  let list = [...entries];

  if (extras.genre) {
    const wanted = extras.genre.toLowerCase();
    list = list.filter((entry) => {
      const genres = entry.meta?.genres || entry.genres || [];
      const cat = String(entry.category || "").toLowerCase();
      return cat === wanted || genres.some((g) => String(g).toLowerCase() === wanted);
    });
  }

  if (extras.search) {
    const q = extras.search.toLowerCase();
    list = list.filter((entry) => {
      const meta = entry.meta || entry;
      const haystack = `${meta.name || ""} ${meta.description || ""} ${(meta.genres || []).join(" ")}`.toLowerCase();
      return haystack.includes(q);
    });
  }

  const skip = Math.max(Number(extras.skip || 0) || 0, 0);
  return list.slice(skip, skip + pageSize).map((entry) => entry.meta || entry);
}

export function resolveCatalogRoute(type, catalogId) {
  if (type === "movie") {
    if (catalogId === "sportsdb-rugby") return { sportKey: "rugby", categoryFilter: null };
    const rugbyRow = RUGBY_COMPETITION_ROWS.find((row) => row.id === catalogId);
    if (rugbyRow) return { sportKey: "rugby", categoryFilter: rugbyRow.category };
    if (catalogId === "sportsdb-basketball") return { sportKey: "basketball", categoryFilter: null };
    if (catalogId === "sportsdb-football") return { sportKey: "football", categoryFilter: null };
    if (catalogId === "sportsdb-mma") return { sportKey: "mma", categoryFilter: null };
  }
  if (type === "series") {
    if (catalogId === "sportsdb-rugby-teams") return { sportKey: "rugby" };
    if (catalogId === "sportsdb-basketball-teams") return { sportKey: "basketball" };
    if (catalogId === "sportsdb-football-teams") return { sportKey: "football" };
  }
  return null;
}

export function sportKeyFromTeamSeriesId(seriesId = "") {
  const match = String(seriesId).match(/^team\.([a-z]+)\./i);
  const raw = match?.[1]?.toLowerCase() || "";
  if (raw === "rugby") return "rugby";
  if (raw === "basketball") return "basketball";
  if (raw === "football") return "football";
  return "";
}
