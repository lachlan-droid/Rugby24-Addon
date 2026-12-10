export const ARCHIVE_SPORTS = {
  "rugby-union": {
    archiveKey: "rugby-union",
    catalogId: "archive-rugby-union",
    catalogName: "Rugby Union (12m)",
    sportKey: "rugby",
    sportLabel: "Rugby Union",
    leagues: [
      { id: "4414", name: "English Prem Rugby", seasonType: "split" },
      { id: "4430", name: "French Top 14", seasonType: "split" },
      { id: "4446", name: "United Rugby Championship", seasonType: "split" },
      { id: "4550", name: "European Rugby Champions Cup", seasonType: "split" },
      { id: "4551", name: "Super Rugby", seasonType: "calendar" },
      { id: "4714", name: "Six Nations Championship", seasonType: "calendar" },
      { id: "4986", name: "The Rugby Championship", seasonType: "calendar" },
      { id: "4574", name: "Rugby World Cup", seasonType: "calendar" },
    ],
  },
  "rugby-league": {
    archiveKey: "rugby-league",
    catalogId: "archive-rugby-league",
    catalogName: "Rugby League (12m)",
    sportKey: "rugby",
    sportLabel: "Rugby League",
    leagues: [
      { id: "4416", name: "NRL", seasonType: "calendar" },
      { id: "4415", name: "Super League", seasonType: "calendar" },
    ],
  },
  ufc: {
    archiveKey: "ufc",
    catalogId: "archive-ufc",
    catalogName: "UFC (12m)",
    sportKey: "mma",
    sportLabel: "UFC",
    leagues: [
      { id: "4443", name: "UFC", seasonType: "calendar" },
    ],
  },
  nba: {
    archiveKey: "nba",
    catalogId: "archive-nba",
    catalogName: "NBA (12m)",
    sportKey: "basketball",
    sportLabel: "Basketball",
    leagues: [
      { id: "4387", name: "NBA", seasonType: "split" },
    ],
  },
  nfl: {
    archiveKey: "nfl",
    catalogId: "archive-nfl",
    catalogName: "NFL (12m)",
    sportKey: "football",
    sportLabel: "American Football",
    leagues: [
      { id: "4391", name: "NFL", seasonType: "calendar" },
    ],
  },
  cricket: {
    archiveKey: "cricket",
    catalogId: "archive-cricket",
    catalogName: "Cricket (12m)",
    sportKey: "cricket",
    sportLabel: "Cricket",
    leagues: [
      { id: "4461", name: "Australian Big Bash League", seasonType: "split" },
      { id: "4460", name: "Indian Premier League", seasonType: "calendar" },
    ],
  },
};

export const ARCHIVE_KEYS = Object.keys(ARCHIVE_SPORTS);

/**
 * Computes the 1-2 TheSportsDB season strings needed to cover the rolling last 365 days.
 * - Calendar leagues (NRL, Super League, UFC, Super Rugby, NFL, IPL): ["2026", "2025"]
 * - Split leagues (Premiership, Top 14, URC, NBA, BBL): ["2026-2027", "2025-2026"] (or ["2025-2026", "2024-2025"] in Jan-Jul)
 */
export function seasonsForLast12Months(seasonType, nowDate = new Date()) {
  const year = nowDate.getUTCFullYear();
  const month = nowDate.getUTCMonth() + 1; // 1..12

  if (seasonType === "split") {
    if (month >= 8) {
      return [`${year}-${year + 1}`, `${year - 1}-${year}`];
    }
    return [`${year - 1}-${year}`, `${year - 2}-${year - 1}`];
  }

  return [String(year), String(year - 1)];
}

export function archiveSportForCatalogId(catalogId) {
  return Object.values(ARCHIVE_SPORTS).find((cfg) => cfg.catalogId === catalogId) || null;
}

export function archiveGenresFor(archiveKey) {
  const cfg = ARCHIVE_SPORTS[archiveKey];
  if (!cfg || cfg.leagues.length <= 1) return [];
  return cfg.leagues.map((l) => l.name);
}

// Archive rows actually shown in Nuvio (NBA / NFL / Cricket stay defined for stored data but are not listed).
export const CATALOG_ARCHIVE_KEYS = ["rugby-union", "rugby-league", "ufc"];

// Preferred order of league genres in Nuvio's genre picker. Any other league found in KV is appended.
export const LEAGUE_GENRE_ORDER = {
  "rugby-union": [
    "Super Rugby",
    "Premiership Rugby",
    "Top 14",
    "URC",
    "Champions Cup",
    "Challenge Cup",
    "Six Nations",
    "Nations Championship",
    "The Rugby Championship",
    "Internationals",
    "Rugby World Cup",
    "Japan Rugby League One",
    "NPC",
    "Currie Cup",
    "Pro D2",
    "Major League Rugby",
    "U20 Championship",
    "Women's Rugby",
  ],
  "rugby-league": ["NRL", "State of Origin", "NRLW", "Super League", "Challenge Cup", "Internationals"],
  ufc: [],
};

const UNION_LEAGUE_RULES = [
  [/league one|japan rugby/i, "Japan Rugby League One"],
  [/women|womens|w6n|wxv|aupiki|premiership women/i, "Women's Rugby"],
  [/\bu ?20\b|under ?20|junior world/i, "U20 Championship"],
  [/\bnpc\b|national provincial|bunnings/i, "NPC"],
  [/currie cup/i, "Currie Cup"],
  [/pro ?d2/i, "Pro D2"],
  [/\bmlr\b|major league rugby/i, "Major League Rugby"],
  [/\bsuper rugby\b/i, "Super Rugby"],
  [/\burc\b|united rugby/i, "URC"],
  [/\bprem\b|premiership|gallagher/i, "Premiership Rugby"],
  [/top\s*14/i, "Top 14"],
  [/champions cup/i, "Champions Cup"],
  [/challenge cup/i, "Challenge Cup"],
  [/six nations|6 nations/i, "Six Nations"],
  [/nations championship/i, "Nations Championship"],
  [/rugby championship/i, "The Rugby Championship"],
  [/world cup/i, "Rugby World Cup"],
  [/international|test match|autumn nations|summer tour|friendl|pacific nations|lions tour|end of year/i, "Internationals"],
];

const LEAGUE_LEAGUE_RULES = [
  [/nrlw|women/i, "NRLW"],
  [/state of origin|origin/i, "State of Origin"],
  [/super league/i, "Super League"],
  [/challenge cup/i, "Challenge Cup"],
  [/world cup|international|pacific championship|test|ashes/i, "Internationals"],
  [/\bnrl\b|rugby league|telstra/i, "NRL"],
];

const NATIONAL_TEAMS = new Set([
  "england", "france", "ireland", "scotland", "wales", "italy", "south africa", "new zealand", "australia",
  "argentina", "japan", "fiji", "samoa", "tonga", "georgia", "usa", "united states", "spain", "portugal",
  "uruguay", "chile", "canada", "romania", "namibia", "hong kong", "hong kong china", "netherlands", "belgium", "germany",
  "british and irish lions", "british irish lions", "barbarians", "papua new guinea", "png", "kangaroos",
  "kiwis", "cook islands", "all blacks", "wallabies", "springboks",
]);

function isNationalTeam(name = "") {
  const key = String(name).toLowerCase().replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
  return NATIONAL_TEAMS.has(key);
}

/** Friendly, consistent league name used for genres and genre filtering (rugby only; others unchanged). */
export function displayLeagueName(event = {}, archiveKey = "") {
  const raw = String(event?.strLeague || "");
  if (archiveKey !== "rugby-union" && archiveKey !== "rugby-league") {
    return raw || ARCHIVE_SPORTS[archiveKey]?.sportLabel || "";
  }
  const rules = archiveKey === "rugby-league" ? LEAGUE_LEAGUE_RULES : UNION_LEAGUE_RULES;
  for (const [re, name] of rules) {
    if (re.test(raw)) return name;
  }
  if (isNationalTeam(event?.strHomeTeam) && isNationalTeam(event?.strAwayTeam)) return "Internationals";
  return archiveKey === "rugby-league" ? "NRL" : (raw && !/^rugby( union)?$/i.test(raw) ? raw : "Other");
}

/** Genre options for an archive row: preferred order first, then any extra leagues present in KV. */
export function genresForArchive(archiveKey, presentLeagues = []) {
  if (archiveKey === "ufc") return [];
  const preferred = LEAGUE_GENRE_ORDER[archiveKey] || [];
  const extras = [...new Set(presentLeagues)].filter((l) => l && !preferred.includes(l)).sort();
  if (!preferred.length && !extras.length) return archiveGenresFor(archiveKey);
  return [...preferred, ...extras];
}
