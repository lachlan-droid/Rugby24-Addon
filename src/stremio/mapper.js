import {
  RUGBY_COMPETITION_ROWS,
  SPORTS_CONFIG,
  classifyRugbyCompetition,
  displayCompetitionName,
  normalizeKey,
} from "../sportsdb/aliases.js";
import {
  ARCHIVE_SPORTS,
  CATALOG_ARCHIVE_KEYS,
  archiveSportForCatalogId,
  displayLeagueName,
  genresForArchive,
} from "../sportsdb/leagues.js";
import {
  cleanEpisodeOverview,
  extractIsoDate,
  parseMatchItem,
  parseTeamSeriesItem,
} from "../sportsdb/parser.js";
import {
  classifyRelease,
  extractYoutubeId,
  formatBytes,
} from "../torbox/matcher.js";
import { normalizeDownloadKind, pickBestVideoFile } from "../torbox/client.js";
import { parseRugby24Url } from "../rugby24/client.js";

export const ADDON_ID = "com.sportsdb.replay.companion";
export const ADDON_VERSION = "2.2.0";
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


export function buildManifest({ version = ADDON_VERSION, leaguesByArchive = {}, guest = false } = {}) {
  const standardExtras = [
    { name: "search", isRequired: false },
    { name: "skip", isRequired: false },
  ];

  const archiveCatalogs = CATALOG_ARCHIVE_KEYS.map((key) => {
    const cfg = ARCHIVE_SPORTS[key];
    const genres = genresForArchive(key, leaguesByArchive[key] || []);
    return {
      type: "movie",
      id: cfg.catalogId,
      name: cfg.catalogName,
      extra: genres.length
        ? [{ name: "genre", isRequired: false, options: genres }, ...standardExtras]
        : standardExtras,
    };
  });

  const catalogs = [
    // 12-Month Archive Catalogs (TheSportsDB artwork + Rugby24/OK.ru instant streams + TorBox)
    ...archiveCatalogs,

    // Recent (<30d) Sports Replay Companion Catalogs (streams stay on Sports Replay)
    {
      type: "movie",
      id: "sportsdb-rugby",
      name: "Rugby (Recent)",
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
      id: "sportsdb-mma",
      name: "UFC / MMA (Recent)",
      extra: standardExtras,
    },
    {
      type: "series",
      id: "sportsdb-rugby-teams",
      name: "Rugby Teams",
      extra: standardExtras,
    },
  ];

  if (guest) {
    // Shareable guest install: just the rugby rows with instant streams
    return {
      id: `${ADDON_ID}.guest`,
      version,
      name: "Rugby Replays (Instant)",
      description: "12-month Rugby Union & Rugby League replays with TheSportsDB artwork and instant HD streams.",
      resources: [
        { name: "catalog", types: ["movie"] },
        { name: "meta", types: ["movie"], idPrefixes: ["sportsdb:"] },
        { name: "stream", types: ["movie"], idPrefixes: ["sportsdb:"] },
      ],
      types: ["movie"],
      catalogs: archiveCatalogs.filter((c) => c.id === "archive-rugby-union" || c.id === "archive-rugby-league"),
      behaviorHints: { configurable: false, adult: false, p2p: false },
    };
  }

  return {
    id: ADDON_ID,
    version,
    name: "Sports Replay+ (SportsDB)",
    description:
      "12-month Rugby Union, Rugby League & UFC replay catalogs with TheSportsDB artwork, instant Rugby24/OK.ru streams and TorBox, plus companion metadata for Sports Replay on Nuvio TV.",
    resources: [
      { name: "catalog", types: ["movie", "series"] },
      {
        name: "meta",
        types: ["movie", "series"],
        idPrefixes: ["sports-replay:", "team.", "sportsdb:", "torbox:"],
      },
      // Strictly scoped to sportsdb: and torbox: so sports-replay: & team. streams remain on Sports Replay!
      {
        name: "stream",
        types: ["movie"],
        idPrefixes: ["sportsdb:", "torbox:"],
      },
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

export function archivePosterEndpointUrl(origin, basePath, archiveKey, idEvent) {
  const cleanOrigin = String(origin || "").replace(/\/+$/, "");
  const cleanBase = String(basePath || "").replace(/\/+$/, "");
  // Rugby games get a pre-rendered PNG match card (TheSportsDB-style); other sports keep the SVG.
  const ext = archiveKey === "rugby-union" || archiveKey === "rugby-league" ? "png" : "svg";
  return `${cleanOrigin}${cleanBase}/poster/archive/${encodeURIComponent(archiveKey)}/${encodeURIComponent(idEvent)}.${ext}`;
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

  const ytId = extractYoutubeId(event?.strVideo);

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
      ...(ytId ? { trailers: [{ source: ytId, type: "Trailer" }] } : {}),
      behaviorHints: {
        defaultVideoId: sourceItem.id,
      },
    },
    category: rugbyCategory,
    competition,
    parsed,
  };
}

/** Round label: the Rugby24 page wording first ("Semi Final", "Round 12"), else TheSportsDB's round number. */
export function archiveRoundLabel(event = {}, streams = []) {
  const pageUrl = (streams || []).find((s) => s?.kind === "okru" && s.pageUrl)?.pageUrl;
  if (pageUrl) {
    const round = parseRugby24Url(pageUrl).round;
    if (round) return round.replace(/^Round (\d+)$/, "R$1");
  }
  return sportsDbRoundLabel(event.intRound, event.strLeague);
}

// TheSportsDB stores knockout weeks as codes: NRL 2026 finals are 125 (week 1), 150 (semis), 180 (prelims), 200 (GF).
const FINALS_CODE_LABELS = {
  125: "Quarter Final",
  150: "Semi Final",
  160: "Playoff",
  170: "Playoff Semi Final",
  180: "Playoff Final",
  200: "Final",
};
const LEAGUE_FINALS_LABELS = [
  // NRL / NRLW: week 1 mixes qualifying and elimination finals, 180 is the preliminary final
  [/\bnrlw?\b|national rugby league/i, { 125: "Finals Week 1", 150: "Semi Final", 160: "Finals Week 1", 170: "Semi Final", 180: "Preliminary Final", 200: "Grand Final" }],
  [/super league/i, { 125: "Eliminator", 150: "Semi Final", 200: "Grand Final" }],
];

/** "R12" for regular rounds, a finals name for TheSportsDB's knockout codes, "" when unknown. */
export function sportsDbRoundLabel(intRound, league = "") {
  const n = Number(String(intRound ?? "").trim());
  if (!Number.isInteger(n) || n < 1) return "";
  if (n <= 60) return `R${n}`;
  const special = LEAGUE_FINALS_LABELS.find(([re]) => re.test(String(league || "")))?.[1] || {};
  return special[n] || FINALS_CODE_LABELS[n] || "";
}

/** "Super Rugby Round 12: Chiefs vs Crusaders" (rugby rows); teams from the Rugby24 page when available. */
export function archiveMatchTitle(event = {}, archiveKey = "", streams = []) {
  const plain = event.strEvent || [event.strHomeTeam, event.strAwayTeam].filter(Boolean).join(" vs ");
  if (archiveKey !== "rugby-union" && archiveKey !== "rugby-league") return plain;
  const pageUrl = (streams || []).find((s) => s?.kind === "okru" && s.pageUrl)?.pageUrl;
  const page = pageUrl ? parseRugby24Url(pageUrl) : null;
  const teams = page?.homeTeam && page?.awayTeam ? page.title : plain;
  const league = displayLeagueName(event, archiveKey);
  const prefix = [league && league !== "Other" ? league : "", archiveRoundLabel(event, streams)].filter(Boolean).join(" ");
  return prefix ? `${prefix}: ${teams}` : teams;
}

export function buildArchiveMatchMeta(event, archiveKey, { origin = "", basePath = "", streams = [] } = {}) {
  const cfg = ARCHIVE_SPORTS[archiveKey] || { sportKey: "rugby", sportLabel: "Sports" };
  const id = `sportsdb:${event.idEvent}`;
  const fallbackPoster = origin ? archivePosterEndpointUrl(origin, basePath, archiveKey, event.idEvent) : "";
  const artwork = event.strThumb || fallbackPoster || undefined;
  const background = event.strThumb || event.strBanner || fallbackPoster || undefined;
  const logo = event.strLeagueBadge || undefined;
  const displayName = archiveMatchTitle(event, archiveKey, streams);
  const league = displayLeagueName(event, archiveKey) || event.strLeague || cfg.sportLabel;
  const roundLabel = archiveRoundLabel(event, streams);
  const date = event.dateEvent || "";
  const genres = [...new Set([cfg.sportLabel, league].filter(Boolean))];

  const seasonRound = [event.strSeason, roundLabel]
    .filter(Boolean)
    .join(", ");
  const descParts = [
    seasonRound ? `${league} (${seasonRound})` : league,
    displayName,
    event.strVenue ? `Venue: ${event.strVenue}` : "",
    date ? `Date: ${date}` : "",
  ].filter(Boolean);
  const summaryLine = descParts.join(" • ");
  const description = event.strDescriptionEN
    ? `${summaryLine}\n\n${event.strDescriptionEN}`
    : `${summaryLine}.`;

  const ytId = extractYoutubeId(event.strVideo);
  const defaultRuntime = cfg.sportKey === "mma"
    ? "3h 30m"
    : cfg.sportKey === "football"
      ? "3h 15m"
      : cfg.sportKey === "cricket"
        ? "4h"
        : cfg.sportKey === "basketball"
          ? "2h 30m"
          : "2h";

  return {
    meta: {
      id,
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
      runtime: defaultRuntime,
      country: event.strCountry || undefined,
      genres,
      ...(ytId ? { trailers: [{ source: ytId, type: "Trailer" }] } : {}),
      behaviorHints: {
        defaultVideoId: id,
      },
    },
    category: league,
    archiveKey,
    event,
  };
}

export function buildTorBoxLibraryMeta(download, matchedEvent = null, { origin = "", basePath = "" } = {}) {
  const kind = normalizeDownloadKind(download.download_type);
  const id = `torbox:${kind}:${download.id}`;
  const videoFile = pickBestVideoFile(download.files);
  const rel = classifyRelease(videoFile?.short_name || download.name);
  const date = matchedEvent?.dateEvent || extractIsoDate(download.name) || String(download.created_at || "").slice(0, 10);
  const name = matchedEvent?.strEvent || download.name;
  const fallbackPoster = origin ? posterEndpointUrl(origin, basePath, "rugby", id) : "";
  const artwork = matchedEvent?.strThumb || fallbackPoster || undefined;
  const background = matchedEvent?.strThumb || matchedEvent?.strBanner || fallbackPoster || undefined;
  const size = formatBytes(videoFile?.size || download.size);
  const replayTag = rel.replayType === "condensed" ? "Condensed" : rel.replayType === "highlights" ? "Highlights" : "Full Match";
  const genres = [...new Set(["My TorBox", matchedEvent?.strLeague, replayTag].filter(Boolean))];

  const descParts = [
    matchedEvent?.strLeague || "TorBox Cloud Library",
    replayTag,
    rel.quality || "",
    size,
    date ? `Date: ${date}` : "",
  ].filter(Boolean);

  return {
    meta: {
      id,
      type: "movie",
      name,
      posterShape: "landscape",
      poster: artwork,
      landscapePoster: artwork,
      background,
      logo: matchedEvent?.strLeagueBadge || undefined,
      description: `${descParts.join(" • ")}\n\nFile: ${videoFile?.short_name || download.name}`,
      releaseInfo: date || undefined,
      released: date ? `${date}T00:00:00.000Z` : undefined,
      genres,
      behaviorHints: {
        defaultVideoId: id,
      },
    },
    replayType: rel.replayType,
    download,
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
    const archiveCfg = archiveSportForCatalogId(catalogId);
    if (archiveCfg && CATALOG_ARCHIVE_KEYS.includes(archiveCfg.archiveKey)) {
      return { kind: "archive", archiveKey: archiveCfg.archiveKey, sportKey: archiveCfg.sportKey };
    }

    if (catalogId === "sportsdb-rugby") return { kind: "replay", sportKey: "rugby", categoryFilter: null };
    const rugbyRow = RUGBY_COMPETITION_ROWS.find((row) => row.id === catalogId);
    if (rugbyRow) return { kind: "replay", sportKey: "rugby", categoryFilter: rugbyRow.category };
    if (catalogId === "sportsdb-mma") return { kind: "replay", sportKey: "mma", categoryFilter: null };
  }
  if (type === "series") {
    if (catalogId === "sportsdb-rugby-teams") return { kind: "replay-series", sportKey: "rugby" };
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
