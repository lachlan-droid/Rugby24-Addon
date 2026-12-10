export const SPORTS_CONFIG = {
  rugby: {
    sportKey: "rugby",
    sportLabel: "Rugby",
    sportsDbSport: "Rugby",
    sourceMovieCatalog: "rugby",
    sourceSeriesCatalog: "rugby_teams",
    accentColor: "#10b981",
  },
  basketball: {
    sportKey: "basketball",
    sportLabel: "Basketball",
    sportsDbSport: "Basketball",
    sourceMovieCatalog: "basketball",
    sourceSeriesCatalog: "basketball_teams",
    accentColor: "#f97316",
  },
  football: {
    sportKey: "football",
    sportLabel: "American Football",
    sportsDbSport: "American Football",
    sourceMovieCatalog: "football",
    sourceSeriesCatalog: "football_teams",
    accentColor: "#3b82f6",
  },
  mma: {
    sportKey: "mma",
    sportLabel: "UFC / MMA",
    sportsDbSport: "Fighting",
    sourceMovieCatalog: "mma",
    sourceSeriesCatalog: null,
    accentColor: "#ef4444",
  },
  cricket: {
    sportKey: "cricket",
    sportLabel: "Cricket",
    sportsDbSport: "Cricket",
    sourceMovieCatalog: null,
    sourceSeriesCatalog: null,
    accentColor: "#14b8a6",
  },
};

export const RUGBY_COMPETITION_ROWS = [
  { id: "sportsdb-rugby-premiership", name: "Premiership Rugby", category: "Premiership Rugby" },
  { id: "sportsdb-rugby-top14", name: "Top 14", category: "Top 14" },
  { id: "sportsdb-rugby-urc", name: "URC", category: "URC" },
  { id: "sportsdb-rugby-champions-cup", name: "Champions Cup", category: "Champions Cup" },
  { id: "sportsdb-rugby-challenge-cup", name: "Challenge Cup", category: "Challenge Cup" },
  { id: "sportsdb-rugby-six-nations", name: "Six Nations", category: "Six Nations" },
  { id: "sportsdb-rugby-nations-championship", name: "Nations Championship", category: "Nations Championship" },
  { id: "sportsdb-rugby-super-rugby", name: "Super Rugby", category: "Super Rugby" },
  { id: "sportsdb-rugby-internationals", name: "Rugby Internationals", category: "Internationals" },
  { id: "sportsdb-rugby-league", name: "Rugby League", category: "Rugby League" },
];

export function normalizeKey(value = "") {
  return String(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function stripLeadingRank(value = "") {
  return String(value)
    .replace(/^\s*(?:no\.?\s*|#)?\d{1,2}\s+/i, "")
    .trim();
}

export const RUGBY_CLUB_ALIASES = new Map([
  // French Top 14
  ["toulouse", "Stade Toulousain"],
  ["stade toulousain", "Stade Toulousain"],
  ["pau", "Section Paloise"],
  ["section paloise", "Section Paloise"],
  ["la rochelle", "Stade Rochelais"],
  ["stade rochelais", "Stade Rochelais"],
  ["clermont", "ASM Clermont Auvergne"],
  ["clermont auvergne", "ASM Clermont Auvergne"],
  ["asm clermont", "ASM Clermont Auvergne"],
  ["bordeaux", "Union Bordeaux Begles"],
  ["bordeaux begles", "Union Bordeaux Begles"],
  ["ubb", "Union Bordeaux Begles"],
  ["stade francais", "Stade Francais Paris"],
  ["toulon", "RC Toulonnais"],
  ["rc toulon", "RC Toulonnais"],
  ["rc toulonnais", "RC Toulonnais"],
  ["castres", "Castres Olympique"],
  ["bayonne", "Aviron Bayonnais"],
  ["perpignan", "USA Perpignan"],
  ["brive", "CA Brive"],
  ["montpellier", "Montpellier Herault Rugby"],
  ["lyon", "Lyon OU"],
  ["lyon ou", "Lyon OU"],
  ["racing 92", "Racing 92"],
  ["vannes", "RC Vannes"],
  ["montauban", "US Montauban"],
  // French Pro D2
  ["provence", "Provence Rugby"],
  ["agen", "SU Agen"],
  ["grenoble", "FC Grenoble"],
  ["aurillac", "Stade Aurillacois"],
  ["oyonnax", "US Oyonnax"],
  ["colomiers", "Colomiers Rugby"],
  ["beziers", "AS Beziers"],
  ["biarritz", "Biarritz Olympique"],
  ["mont de marsan", "Stade Montois"],
  ["dax", "US Dax"],
  ["nevers", "USON Nevers"],
  ["valence romans", "Valence Romans"],
  ["soyaux angouleme", "Soyaux Angouleme"],
  ["carcassonne", "US Carcassonne"],

  // English Premiership & Prem Cup
  ["northampton", "Northampton Saints"],
  ["bath", "Bath Rugby"],
  ["newcastle", "Newcastle Falcons"],
  ["exeter", "Exeter Chiefs"],
  ["leicester", "Leicester Tigers"],
  ["gloucester", "Gloucester Rugby"],
  ["bristol", "Bristol Bears"],
  ["sale", "Sale Sharks"],
  ["saracens", "Saracens"],
  ["harlequins", "Harlequins"],

  // URC
  ["cardiff", "Cardiff Rugby"],
  ["benetton", "Benetton Rugby"],
  ["benetton treviso", "Benetton Rugby"],
  ["treviso", "Benetton Rugby"],
  ["zebre", "Zebre Parma"],
  ["edinburgh", "Edinburgh"],
  ["edinburgh rugby", "Edinburgh"],
  ["glasgow", "Glasgow Warriors"],
  ["munster", "Munster Rugby"],
  ["ulster", "Ulster"],
  ["connacht", "Connacht Rugby"],
  ["leinster", "Leinster Rugby"],
  ["ospreys", "Ospreys"],
  ["scarlets", "Scarlets"],
  ["dragons", "Dragons"],
  ["dragons rfc", "Dragons"],
  ["lions", "Lions"],
  ["emirates lions", "Lions"],
  ["sharks", "The Sharks"],
  ["the sharks", "The Sharks"],
  ["hollywoodbets sharks", "The Sharks"],
  ["bulls", "Bulls"],
  ["vodacom bulls", "Bulls"],
  ["stormers", "Stormers"],
  ["dhl stormers", "Stormers"],

  // Super Rugby / NPC
  ["blues", "Blues"],
  ["chiefs", "Chiefs"],
  ["crusaders", "Crusaders"],
  ["highlanders", "Highlanders"],
  ["hurricanes", "Hurricanes"],
  ["brumbies", "ACT Brumbies"],
  ["act brumbies", "ACT Brumbies"],
  ["reds", "Queensland Reds"],
  ["waratahs", "NSW Waratahs"],
  ["qld", "Queensland Maroons"],
  ["nsw", "New South Wales Blues"],
  ["hull kr", "Hull Kingston Rovers"],
  ["york knights", "York City Knights"],
  ["wakefield trinity", "Wakefield Trinity Wildcats"],
  ["st george illawarra dragons", "St. George Illawara Dragons"],
  ["force", "Western Force"],
  ["drua", "Fijian Drua"],
  ["moana pasifika", "Moana Pasifika"],
  ["canterbury", "Canterbury Rugby"],
  ["northland", "Northland Rugby"],
  ["taranaki", "Taranaki Rugby"],
  ["waikato", "Waikato Rugby"],
  ["north harbour", "North Harbour Rugby"],
  ["otago", "Otago Rugby"],
  ["hawkes bay", "Hawkes Bay Rugby"],
  ["auckland", "Auckland Rugby"],
  ["wellington", "Wellington Rugby"],
  ["tasman", "Tasman Rugby"],
  ["bay of plenty", "Bay of Plenty Rugby"],
  ["southland", "Southland Rugby"],
  ["manawatu", "Manawatu Rugby"],
  ["counties manukau", "Counties Manukau Rugby"],
]);

export const RUGBY_NATIONS = new Set([
  "argentina",
  "australia",
  "canada",
  "chile",
  "cook islands",
  "england",
  "fiji",
  "france",
  "georgia",
  "hong kong",
  "ireland",
  "italy",
  "japan",
  "lebanon",
  "namibia",
  "new zealand",
  "papua new guinea",
  "portugal",
  "romania",
  "samoa",
  "scotland",
  "south africa",
  "spain",
  "tonga",
  "uruguay",
  "usa",
  "wales",
]);

export const BASKETBALL_ALIASES = new Map([
  ["la clippers", "Los Angeles Clippers"],
  ["la lakers", "Los Angeles Lakers"],
  ["okc thunder", "Oklahoma City Thunder"],
  ["uconn huskies", "Connecticut Huskies"],
  ["uconn", "Connecticut Huskies"],
  ["unc tar heels", "North Carolina Tar Heels"],
  ["ole miss rebels", "Mississippi Rebels"],
  ["lsu tigers", "LSU Tigers"],
  ["smu mustangs", "SMU Mustangs"],
  ["byu cougars", "BYU Cougars"],
  ["ucf knights", "UCF Knights"],
  ["tcu horned frogs", "TCU Horned Frogs"],
]);

export const FOOTBALL_ALIASES = new Map([
  ["la rams", "Los Angeles Rams"],
  ["la chargers", "Los Angeles Chargers"],
  ["ny giants", "New York Giants"],
  ["ny jets", "New York Jets"],
  ["tb buccaneers", "Tampa Bay Buccaneers"],
  ["kc chiefs", "Kansas City Chiefs"],
  ["sf 49ers", "San Francisco 49ers"],
  ["gb packers", "Green Bay Packers"],
  ["ole miss rebels", "Mississippi Rebels"],
]);

export function resolveTeamSearchCandidates(teamName, sportKey, { isRugbyLeague = false } = {}) {
  const cleaned = stripLeadingRank(teamName).trim();
  if (!cleaned) return [];
  const key = normalizeKey(cleaned);
  const candidates = [];
  const add = (value) => {
    const trimmed = String(value || "").trim();
    if (trimmed && !candidates.some((item) => item.toLowerCase() === trimmed.toLowerCase())) {
      candidates.push(trimmed);
    }
  };

  if (sportKey === "rugby") {
    if (RUGBY_NATIONS.has(key)) {
      const suffix = isRugbyLeague ? "Rugby League" : "Rugby";
      add(`${cleaned} ${suffix}`);
      add(cleaned);
      add(`${cleaned} ${isRugbyLeague ? "Rugby" : "Rugby League"}`);
    } else {
      const aliased = RUGBY_CLUB_ALIASES.get(key);
      if (aliased) add(aliased);
      add(cleaned);
      if (key === "dragons") add("Dragons Rugby");
      if (key === "toulon") add("RC Toulon");
      if (key === "sharks") add("Sharks");
      if (key === "ulster") add("Ulster");
    }
  } else if (sportKey === "basketball") {
    const aliased = BASKETBALL_ALIASES.get(key);
    if (aliased) add(aliased);
    add(cleaned);
  } else if (sportKey === "football") {
    const aliased = FOOTBALL_ALIASES.get(key);
    if (aliased) add(aliased);
    add(cleaned);
  } else {
    add(cleaned);
  }

  return candidates;
}

const STOPWORDS = new Set([
  "the",
  "club",
  "fc",
  "rc",
  "us",
  "ca",
  "ou",
  "rfc",
  "rugby",
  "football",
  "basketball",
  "league",
  "union",
  "download",
  "live",
  "full",
  "match",
  "replay",
]);

export function significantTokens(value = "", sportKey = "rugby") {
  const key = normalizeKey(stripLeadingRank(value));
  const aliasMap = sportKey === "rugby"
    ? RUGBY_CLUB_ALIASES
    : sportKey === "basketball"
      ? BASKETBALL_ALIASES
      : sportKey === "football"
        ? FOOTBALL_ALIASES
        : null;
  const resolved = aliasMap?.get(key) || key;
  return new Set(
    normalizeKey(resolved)
      .split(/\s+/)
      .filter((token) => token.length > 1 && !STOPWORDS.has(token)),
  );
}

export function classifyRugbyCompetition(leagueName = "", rawTitle = "") {
  const value = `${leagueName} ${rawTitle}`;
  if (/top\s*14/i.test(value)) return "Top 14";
  if (/prem(?:iership)?\s+cup/i.test(value)) return "Premiership Rugby";
  if (/prem|gallagher/i.test(value)) return "Premiership Rugby";
  if (/\burc\b|united\s+(?:rugby\s+)?championship/i.test(value)) return "URC";
  if (/champions\s+cup/i.test(value)) return "Champions Cup";
  if (/challenge\s+cup/i.test(value)) return "Challenge Cup";
  if (/six\s+nations/i.test(value)) return "Six Nations";
  if (/nations\s+championship/i.test(value)) return "Nations Championship";
  if (/super\s+rugby/i.test(value)) return "Super Rugby";
  if (/\bnrl\b|super\s+league|rugby\s+league|league\s+world\s+cup/i.test(value)) return "Rugby League";
  if (/\bwxv\b|women/i.test(value)) return "Women's Rugby";
  if (/international|test\s+match|bledisloe|rugby\s+championship|world\s+cup/i.test(value)) return "Internationals";
  return "Rugby Union";
}

export function displayCompetitionName(sportKey, eventLeague = "", rawTitle = "", fallbackGenres = []) {
  const cleanLeague = String(eventLeague || "").trim();
  if (cleanLeague) return cleanLeague;

  const title = String(rawTitle || "");
  if (sportKey === "rugby") {
    if (/prem(?:iership)?\s+cup/i.test(title)) return "Premiership Rugby Cup";
    return classifyRugbyCompetition("", title);
  }
  if (sportKey === "basketball") {
    if (/\bncaa\b|crimson\s+tide|cougars|bulldogs|blue\s+devils|jayhawks|gators|wildcats|tar\s+heels|hoosiers|wolverines|buckeyes|longhorns|boilermakers|volunteers|cyclones|tigers|bruins|trojans|huskies|spartans|badgers|hawkeyes|razorbacks|sooners|aggies|seminoles|hurricanes|cardinals|orange|hoyas|friars|musketeers|gaels|gonzaga/i.test(title) || /^\s*\d{1,2}\s+|\bvs\.?\s+\d{1,2}\s+/i.test(title)) {
      return "NCAA Men's Basketball";
    }
    if (/euroleague/i.test(title)) return "EuroLeague";
    if (/wnba/i.test(title)) return "WNBA";
    if (/\bat\b/i.test(title)) return "NBA";
    return "Basketball";
  }
  if (sportKey === "football") {
    if (/^\s*\d{1,2}\s+|\bvs\.?\s+\d{1,2}\s+|\bncaa\b|crimson\s+tide|bulldogs|buckeyes|longhorns|wolverines|fighting\s+irish|nittany\s+lions|ducks|tigers|volunteers|hurricanes|cougars|hoosiers|rebels|aggies|gamecocks|cyclones|sooners|gators/i.test(title)) {
      return "NCAA Football";
    }
    if (/\bat\b/i.test(title)) return "NFL";
    return "American Football";
  }
  if (sportKey === "mma") {
    if (/\bufc\b/i.test(title)) return "UFC";
    if (/\bpfl\b/i.test(title)) return "PFL";
    if (/\bbellator\b/i.test(title)) return "Bellator";
    if (/\bone\s+(?:championship|friday|fight)\b/i.test(title)) return "ONE Championship";
    return "MMA";
  }
  const safeGenre = (fallbackGenres || []).find((g) => g && !/motogp|nrl/i.test(g));
  return safeGenre || SPORTS_CONFIG[sportKey]?.sportLabel || "Sports";
}
