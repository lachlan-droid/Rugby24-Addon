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
