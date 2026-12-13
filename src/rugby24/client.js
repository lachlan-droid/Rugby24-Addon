// Rugby24.net discovery + OK.ru embed resolution.
// Pure parsing helpers are exported separately so they can be unit-tested without network access.

export const RUGBY24_ORIGIN = "https://rugby24.net";
export const RUGBY24_SITEMAP_URL = `${RUGBY24_ORIGIN}/sitemap-publ.xml`;

// okcdn.ru binds signed MP4 URLs to the IP + User-Agent that resolved the embed,
// so the same UA must be used for both the embed fetch and the CDN range requests.
export const OKRU_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const MONTHS = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8,
  sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

// Ordered: first match wins. `league` is the TheSportsDB league name used by the archive catalogs (genre filter).
const COMPETITIONS = [
  // Must precede the rugby league rules: "Japan Rugby League One" is a rugby UNION competition
  { re: /\bjapan rugby league one\b|\bleague one\b|\bjapan rugby\b|\bjrlo\b/, name: "Japan Rugby League One", league: "Japan Rugby League One", archiveKey: "rugby-union" },
  { re: /\bnrlw\b/, name: "NRLW", league: "NRLW", archiveKey: "rugby-league" },
  { re: /\bstate of origin\b/, name: "State of Origin", league: "State of Origin", archiveKey: "rugby-league" },
  { re: /\bnrl\b/, name: "NRL", league: "NRL", archiveKey: "rugby-league" },
  { re: /\bsuper league\b/, name: "Super League", league: "Super League", archiveKey: "rugby-league" },
  { re: /\brugby league (?:world cup|international|test|ashes)\b|\bpacific championships?\b/, name: "Internationals", league: "Internationals", archiveKey: "rugby-league" },
  { re: /\bprime ministers? xiii\b|\bpm'?s? xiii\b/, name: "Internationals", league: "Internationals", archiveKey: "rugby-league" },
  { re: /\brugby league challenge cup\b/, name: "Challenge Cup", league: "Challenge Cup", archiveKey: "rugby-league" },
  { re: /\brugby league\b/, name: "Rugby League", league: "NRL", archiveKey: "rugby-league" },
  { re: /\bwomens?\b|\bw6n\b|\bwxv\b|\baupiki\b/, name: "Women's Rugby", league: "Women's Rugby", archiveKey: "rugby-union" },
  { re: /\bsuper rugby\b/, name: "Super Rugby", league: "Super Rugby", archiveKey: "rugby-union" },
  { re: /\burc\b|\bunited rugby championship\b/, name: "URC", league: "URC", archiveKey: "rugby-union" },
  { re: /\b(?:gallagher )?premiership(?: rugby)?\b|\bprem rugby\b/, name: "Premiership Rugby", league: "Premiership Rugby", archiveKey: "rugby-union" },
  { re: /\btop ?14\b/, name: "Top 14", league: "Top 14", archiveKey: "rugby-union" },
  { re: /\bchampions cup\b/, name: "Champions Cup", league: "Champions Cup", archiveKey: "rugby-union" },
  { re: /\bchallenge cup\b/, name: "Challenge Cup", league: "Challenge Cup", archiveKey: "rugby-union" },
  { re: /\bsix nations\b|\b6 nations\b/, name: "Six Nations", league: "Six Nations", archiveKey: "rugby-union" },
  { re: /\bnations championship\b/, name: "Nations Championship", league: "Nations Championship", archiveKey: "rugby-union" },
  { re: /\brugby championship\b/, name: "The Rugby Championship", league: "The Rugby Championship", archiveKey: "rugby-union" },
  { re: /\brugby world cup\b/, name: "Rugby World Cup", league: "Rugby World Cup", archiveKey: "rugby-union" },
  { re: /\bu ?20s?\b|\bunder ?20\b|\bjunior world\b/, name: "U20 Championship", league: "U20 Championship", archiveKey: "rugby-union" },
  { re: /\bnpc\b|\bnational provincial\b|\bnational championship\b|\bbunnings\b/, name: "NPC", league: "NPC", archiveKey: "rugby-union" },
  { re: /\bcurrie cup\b/, name: "Currie Cup", league: "Currie Cup", archiveKey: "rugby-union" },
  { re: /\bpro ?d2\b/, name: "Pro D2", league: "Pro D2", archiveKey: "rugby-union" },
  { re: /\bmlr\b|\bmajor league rugby\b/, name: "Major League Rugby", league: "Major League Rugby", archiveKey: "rugby-union" },
  { re: /\b(?:autumn nations|international|test match|summer tour|end of year|pacific nations cup|lions tour|friendly)\b/, name: "Internationals", league: "Internationals", archiveKey: "rugby-union" },
];

// When the URL names no competition, the clubs give it away.
const NRL_CLUBS = ["brisbane broncos", "canberra raiders", "canterbury bulldogs", "cronulla sharks", "dolphins", "gold coast titans", "manly sea eagles", "melbourne storm", "newcastle knights", "new zealand warriors", "north queensland cowboys", "parramatta eels", "penrith panthers", "south sydney rabbitohs", "st george illawarra dragons", "sydney roosters", "wests tigers"];
const SUPER_LEAGUE_CLUBS = ["bradford bulls", "castleford tigers", "catalans dragons", "huddersfield giants", "hull fc", "hull kr", "leeds rhinos", "leigh leopards", "salford red devils", "st helens", "toulouse olympique", "wakefield trinity", "warrington wolves", "wigan warriors", "york knights"];
const NPC_CLUBS = ["auckland", "bay of plenty", "canterbury", "counties manukau", "hawkes bay", "manawatu", "north harbour", "northland", "otago", "southland", "taranaki", "tasman", "waikato", "wellington", "wellington lions"];
const CURRIE_ONLY_CLUBS = ["griquas", "pumas", "cheetahs", "boland", "boland kavaliers", "boland cavaliers", "kavaliers", "sanlam boland", "western province", "stormers xxiii"];
const CURRIE_CLUBS = [...CURRIE_ONLY_CLUBS, "bulls", "lions", "sharks", "stormers"];
const AFL_CLUBS = ["adelaide crows", "brisbane lions", "carlton blues", "collingwood magpies", "essendon bombers", "fremantle dockers", "geelong cats", "gold coast suns", "gws giants", "hawthorn hawks", "melbourne demons", "north melbourne", "port adelaide power", "richmond tigers", "st kilda", "st kilda saints", "sydney swans", "west coast eagles", "western bulldogs"];

const TEAM_COMPETITIONS = [
  { teams: NRL_CLUBS, name: "NRL", league: "NRL", archiveKey: "rugby-league" },
  { teams: SUPER_LEAGUE_CLUBS, name: "Super League", league: "Super League", archiveKey: "rugby-league" },
  { teams: NPC_CLUBS, name: "NPC", league: "NPC", archiveKey: "rugby-union" },
  { teams: CURRIE_CLUBS, needOneOf: CURRIE_ONLY_CLUBS, name: "Currie Cup", league: "Currie Cup", archiveKey: "rugby-union" },
];

function competitionFromTeams(home, away) {
  const h = String(home).toLowerCase();
  const a = String(away).toLowerCase();
  return (
    TEAM_COMPETITIONS.find(
      (c) => c.teams.includes(h) && c.teams.includes(a) && (!c.needOneOf || c.needOneOf.includes(h) || c.needOneOf.includes(a)),
    ) || null
  );
}

const JUNK_RE = /\b(?:all heart|golden cobra|fimbles|documentary|dvd|tribute|best tries|top tries|try of the|greatest|classic|retro|season review|podcast|press conference|interview|preview|trailer|the story of)\b/;
const HIGHLIGHTS_RE = /\b(?:highlights?|extended highlights?|recap|mini match|condensed)\b/;
const FULL_RE = /\b(?:full match|match replay|full game|replay)\b/;

const QUALITY_ORDER = ["ultra", "quad", "full", "hd", "sd", "low", "lowest", "mobile"];
const QUALITY_LABELS = {
  ultra: "4K", quad: "1440p", full: "1080p", hd: "720p", sd: "480p", low: "360p", lowest: "240p", mobile: "144p",
};

function decodeXmlEntities(value = "") {
  return String(value)
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&amp;/g, "&");
}

function titleCase(value = "") {
  return String(value)
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (/^(?:nrl|nrlw|urc|nz|nsw|qld|usa|uk)$/i.test(w) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
}

function isoDate(y, m, d) {
  const year = Number(y);
  const month = Number(m);
  const day = Number(d);
  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return "";
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCMonth() !== month - 1) return "";
  return dt.toISOString().slice(0, 10);
}

export function parseSitemapXml(xml = "") {
  const out = [];
  const blocks = String(xml).match(/<url>[\s\S]*?<\/url>/gi) || [];
  for (const block of blocks) {
    const loc = block.match(/<loc>\s*([\s\S]*?)\s*<\/loc>/i);
    if (!loc) continue;
    const lastmod = block.match(/<lastmod>\s*([\s\S]*?)\s*<\/lastmod>/i);
    out.push({ url: decodeXmlEntities(loc[1].trim()), lastmod: lastmod ? lastmod[1].trim() : "" });
  }
  return out;
}

/** Homepage listing pages: newest uploads first. The sitemap lags behind them by a day or more. */
export function rugby24ListingUrl(page = 1) {
  return page <= 1 ? `${RUGBY24_ORIGIN}/` : `${RUGBY24_ORIGIN}/?page${page}`;
}

/** Match-page links on a Rugby24 listing page, as sitemap-style entries (no lastmod). */
export function parseListingLinks(html = "") {
  const out = [];
  const seen = new Set();
  for (const m of String(html).matchAll(/href="([^"#?]+)"/gi)) {
    let href = decodeXmlEntities(m[1].trim());
    if (href.startsWith("/")) href = `${RUGBY24_ORIGIN}${href}`;
    if (!href.startsWith(`${RUGBY24_ORIGIN}/`)) continue;
    // Match pages only: "home-v-away-..." slugs; category, team and paging links are skipped
    if (!/-(?:v|vs)-/.test(href.slice(RUGBY24_ORIGIN.length))) continue;
    if (seen.has(href)) continue;
    seen.add(href);
    out.push({ url: href, lastmod: "" });
  }
  return out;
}

function slugFromUrl(url = "") {
  let path = "";
  try {
    path = new URL(url, RUGBY24_ORIGIN).pathname;
  } catch {
    path = String(url);
  }
  const segments = path.split("/").filter(Boolean).map((s) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  });
  // uCoz paths end with a numeric id segment like "1-1-0-1234"; pick the longest wordy segment as the slug.
  const wordy = segments.filter((s) => /[a-z]/i.test(s) && /[-_]/.test(s));
  const slug = wordy.sort((a, b) => b.length - a.length)[0] || segments[segments.length - 1] || "";
  return slug.replace(/\.html?$/i, "");
}

export function extractSlugDate(text = "") {
  const t = String(text).toLowerCase();
  // 12 june 2026 / 12th june 2026
  let m = t.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3,9})\s+(20\d{2})\b/);
  if (m && MONTHS[m[2]]) return isoDate(m[3], MONTHS[m[2]], m[1]);
  // june 12 2026
  m = t.match(/\b([a-z]{3,9})\s+(\d{1,2})(?:st|nd|rd|th)?\s+(20\d{2})\b/);
  if (m && MONTHS[m[1]]) return isoDate(m[3], MONTHS[m[1]], m[2]);
  // 2026 06 12
  m = t.match(/\b(20\d{2})\s+(\d{1,2})\s+(\d{1,2})\b/);
  if (m) return isoDate(m[1], m[2], m[3]);
  // 12 06 2026
  m = t.match(/\b(\d{1,2})\s+(\d{1,2})\s+(20\d{2})\b/);
  if (m) return isoDate(m[3], m[2], m[1]);
  return "";
}

/**
 * Parses a Rugby24 match URL / slug into a match descriptor.
 * e.g. chiefs-v-crusaders-full-match-replay-super-rugby-pacific-semi-final-12-june-2026
 */
export function parseRugby24Url(url = "", { lastmod = "" } = {}) {
  const slug = slugFromUrl(url);
  const words = slug
    .toLowerCase()
    .replace(/[-_.+]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\bhong kong china\b/g, "hong kong")
    .trim();

  const competition = COMPETITIONS.find((c) => c.re.test(words)) || null;
  let archiveKey = competition?.archiveKey || "rugby-union";

  let dateEvent = extractSlugDate(words);
  if (!dateEvent && lastmod) dateEvent = String(lastmod).slice(0, 10);

  const isAfl = /\bafl\b|\baflw\b|\baussie rules\b/.test(words) || AFL_CLUBS.some((c) => words.startsWith(`${c} v `) || words.includes(` v ${c} `) || words.includes(` vs ${c} `));
  let isJunk = JUNK_RE.test(words) || isAfl;
  const isHighlights = HIGHLIGHTS_RE.test(words) && !/\bfull match\b/.test(words);
  const isFullMatch = !isHighlights && (FULL_RE.test(words) || /\b(?:v|vs)\b/.test(words));

  // Teams: "<home> v(s) <away> <rest...>" — away team ends at the first descriptor keyword.
  let homeTeam = "";
  let awayTeam = "";
  const vs = words.match(/^(.+?)\s+(?:v|vs)\s+(.+)$/);
  if (vs) {
    homeTeam = vs[1]
      .replace(/^(?:.*?\b(?:replay|full match|highlights?)\s+)/, "")
      .replace(/^(?:.*?\bgame \d+\s+)/, "")
      .replace(/^(?:20\d{2}\s+)?(?:(?:national (?:provincial )?championship|npc|currie cup|nrl|super rugby|premiership|top 14|pro d2|mlr)(?:\s+final)?\s+)+/, "")
      .trim();
    const stopRe = /\s+(?:japan rugby|league one|full match|match replay|full game|replay|highlights?|extended|condensed|mini match|recap|nrlw?|state of origin|super league|rugby league|super rugby|gallagher|premiership|prem rugby|top ?14|urc|united rugby|champions cup|challenge cup|six nations|6 nations|nations championship|rugby championship|rugby world cup|international|autumn nations|summer tour|test match|womens?|wxv|pacific nations cup|npc|national championship|currie cup|pro ?d2|mlr|afl|round|rd|week|semi final|quarter final|grand final|final|game \d|\d{1,2}(?:st|nd|rd|th)?\s+[a-z]{3,9}\s+20\d{2}|20\d{2})\b.*$/;
    awayTeam = vs[2].replace(stopRe, "").replace(/\s+rugby$/, "").trim();
    homeTeam = homeTeam.replace(/\s+rugby$/, "").trim();
  }

  const isWomenMatch = /\bwomens?\b|\bwxv\b|\bnrlw\b|\bw6n\b/.test(words);
  const withWomen = (team) => (team && isWomenMatch && !/\bwomen\b/i.test(team) ? `${team} Women` : team);
  const home = titleCase(withWomen(homeTeam));
  const away = titleCase(withWomen(awayTeam));
  const byTeams = competition ? null : competitionFromTeams(homeTeam, awayTeam);
  if (byTeams) archiveKey = byTeams.archiveKey;
  // Currie Cup is not imported. South African franchise derbies in Jul-Sep are Currie Cup (URC runs Sep-Jun).
  const month = Number(String(dateEvent).slice(5, 7));
  const saDerbyOffSeason =
    CURRIE_CLUBS.includes(String(homeTeam).toLowerCase()) &&
    CURRIE_CLUBS.includes(String(awayTeam).toLowerCase()) &&
    month >= 7 && month <= 9 && !/\burc\b|united rugby/.test(words);
  if (competition?.name === "Currie Cup" || byTeams?.name === "Currie Cup" || saDerbyOffSeason) isJunk = true;
  const competitionName = competition?.name || byTeams?.name || "Rugby Union";
  const league = competition?.league || (byTeams && !isWomenMatch ? byTeams.league : "") || "Rugby Union";
  const roundMatch = words.match(/\b(round \d+|rd \d+|week \d+|semi finals?|quarter finals?|grand final|preliminary final|qualifying final|elimination final|bronze final|3rd place|final|game \d)\b/);

  return {
    url,
    slug,
    homeTeam: home,
    awayTeam: away,
    title: home && away ? `${home} vs ${away}` : titleCase(words),
    competition: competitionName,
    league,
    round: roundMatch ? titleCase(roundMatch[1].replace(/^(?:rd|week) /, "round ")) : "",
    archiveKey,
    dateEvent,
    isJunk,
    isHighlights,
    isFullMatch,
  };
}

export function extractOkRuIds(html = "") {
  const ids = [];
  const re = /(?:https?:)?\/\/(?:www\.|m\.)?ok\.ru\/(?:videoembed|video|live)\/(\d{6,})/gi;
  for (const m of String(html).matchAll(re)) {
    if (!ids.includes(m[1])) ids.push(m[1]);
  }
  return ids;
}

function qualityRank(name = "") {
  const idx = QUALITY_ORDER.indexOf(String(name).toLowerCase());
  return idx === -1 ? QUALITY_ORDER.length : idx;
}

/**
 * Parses the HTML returned by https://ok.ru/videoembed/<id>.
 * The player config lives in an HTML-escaped `data-options` JSON attribute whose
 * `flashvars.metadata` is itself a JSON string containing `videos` + `movie`.
 */
export function parseOkRuEmbedHtml(html = "") {
  const attr = String(html).match(/data-options\s*=\s*"([^"]+)"/i) || String(html).match(/data-options\s*=\s*'([^']+)'/i);
  if (!attr) return null;
  let options;
  try {
    options = JSON.parse(decodeXmlEntities(attr[1]));
  } catch {
    return null;
  }
  const flashvars = options?.flashvars || {};
  let metadata = flashvars.metadata;
  if (typeof metadata === "string") {
    try {
      metadata = JSON.parse(metadata);
    } catch {
      metadata = null;
    }
  }
  const mv = metadata || options?.mv || {};
  const rawVideos = Array.isArray(mv.videos) ? mv.videos : [];
  const videos = rawVideos
    .filter((v) => v?.url && !v.disallowed)
    .map((v) => ({
      name: String(v.name || "").toLowerCase(),
      quality: QUALITY_LABELS[String(v.name || "").toLowerCase()] || String(v.name || ""),
      url: String(v.url).startsWith("//") ? `https:${v.url}` : String(v.url),
    }))
    .sort((a, b) => qualityRank(a.name) - qualityRank(b.name));

  return {
    title: mv.movie?.title || "",
    duration: Number(mv.movie?.duration || 0),
    poster: mv.movie?.poster || "",
    hlsUrl: mv.hlsManifestUrl || "",
    videos,
  };
}

export async function resolveOkRuStreams(videoId, { fetchImpl = fetch, userAgent = OKRU_USER_AGENT } = {}) {
  const id = String(videoId || "").trim();
  if (!/^\d{6,}$/.test(id)) return null;
  const res = await fetchImpl(`https://ok.ru/videoembed/${id}`, {
    headers: {
      "User-Agent": userAgent,
      Accept: "text/html,application/xhtml+xml",
      "Accept-Language": "en-US,en;q=0.9",
      Referer: `${RUGBY24_ORIGIN}/`,
    },
  });
  if (!res.ok) return null;
  const parsed = parseOkRuEmbedHtml(await res.text());
  if (!parsed || !parsed.videos.length) return null;
  return parsed;
}

/** Picks the best stream, preferring 1080p (`full`) and never above `maxName` (default 1080p). */
export function pickOkRuVideo(videos = [], { preferred = "", maxName = "full" } = {}) {
  if (!Array.isArray(videos) || !videos.length) return null;
  if (preferred) {
    const exact = videos.find((v) => v.name === String(preferred).toLowerCase());
    if (exact) return exact;
  }
  const cap = qualityRank(maxName);
  return videos.find((v) => qualityRank(v.name) >= cap) || videos[videos.length - 1];
}
