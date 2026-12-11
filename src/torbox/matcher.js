import { normalizeKey, significantTokens } from "../sportsdb/aliases.js";
import { pickBestVideoFile } from "./client.js";

export function extractYoutubeId(url = "") {
  const str = String(url || "").trim();
  if (!str) return "";
  const match = str.match(/(?:youtube\.com\/watch\?[^#]*\bv=|youtu\.be\/|youtube\.com\/embed\/)([A-Za-z0-9_-]{11})/i);
  return match ? match[1] : "";
}

export function formatBytes(bytes = 0) {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n <= 0) return "";
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`;
  if (n >= 1024 ** 2) return `${Math.round(n / 1024 ** 2)} MB`;
  return `${Math.round(n / 1024)} KB`;
}

const TV_EPISODE_RE = /\bS\d{1,2}E\d{1,2}\b|\bSeason\s+\d+\b|\bComplete\s+Series\b|\bBDRemux\b|\bBluRay\b|\bDVDRip\b/i;
const SPORTS_HINT_RE = /\b(?:rugby|nrl|super\s+league|top\s*14|premiership|prem\s+rugby|\burc\b|united\s+rugby|champions\s+cup|challenge\s+cup|six\s+nations|nations\s+championship|super\s+rugby|wallabies|all\s+blacks|springboks|\bufc\b|\bmma\b|fight\s+night|\bnba\b|\bnfl\b|ncaa|cricket|\bipl\b|big\s+bash|\bbbl\b|ashes|test\s+match|t20|odi|condensed|game\s+in\s+40|mini\s+match|full\s+match|match\s+replay|f1|formula\s*1|motogp|boxing|premier\s+league|champions\s+league|afl|nhl|mlb)\b/i;

export function isLikelySportsDownload(name = "", matchedEvent = null) {
  if (matchedEvent) return true;
  const raw = String(name || "");
  if (!raw) return false;
  if (SPORTS_HINT_RE.test(raw)) return true;
  if (TV_EPISODE_RE.test(raw)) return false;
  return /\b(?:vs\.?|v)\b/i.test(raw) && /\b20\d{2}\b/.test(raw);
}

export function classifyRelease(title = "") {
  const raw = String(title || "").replace(/[._]+/g, " ");
  let replayType = "full";
  if (/\b(?:condensed|game[\s-]+in[\s-]+40|mini[\s-]*match|extended[\s-]+highlights?)\b/i.test(raw)) {
    replayType = "condensed";
  } else if (/\b(?:highlights?|recap|post[\s-]*fight|weigh[\s-]*in|press[\s-]*conference)\b/i.test(raw)) {
    replayType = "highlights";
  }

  let quality = "";
  if (/(?:^|\s)(?:2160p|4k|uhd)(?:[a-z0-9]*\b|\b)/i.test(raw)) quality = "4K";
  else if (/(?:^|\s)1080[pi](?:[a-z0-9]*\b|\b)/i.test(raw)) quality = "1080p";
  else if (/(?:^|\s)720p(?:[a-z0-9]*\b|\b)/i.test(raw)) quality = "720p";
  else if (/(?:^|\s)(?:480p|540p|576p|sd)\b/i.test(raw)) quality = "SD";

  const fpsMatch = raw.match(/(?:^|\s|p|en)(50|60)\s*fps\b/i) || raw.match(/\b(?:1080|720)p(50|60)\b/i);
  const fps = fpsMatch ? `${fpsMatch[1]}fps` : "";

  const broadcasterMatch = raw.match(/\b(Sky[\s-]*Sports|TNT[\s-]*Sports|Stan[\s-]*Sport|Fox[\s-]*League|Fox[\s-]*Sports|ESPN\+?|Canal\+?|Premier[\s-]*Sports|UFC[\s-]*Fight[\s-]*Pass|NFL[\s-]*Network|NBA[\s-]*TV|Prime[\s-]*Video|Kay[o0])\b/i);
  const broadcaster = broadcasterMatch ? broadcasterMatch[1].replace(/\s+/g, " ").trim() : "";

  return { replayType, quality, fps, broadcaster };
}

export function buildSearchQueries(event, sportKey = "rugby") {
  if (!event) return [];
  const year = String(event.dateEvent || "").slice(0, 4);
  const date = String(event.dateEvent || "").slice(0, 10);
  const home = String(event.strHomeTeam || "").replace(/\s+(?:Rugby(?:\s+League)?)$/i, "").trim();
  const away = String(event.strAwayTeam || "").replace(/\s+(?:Rugby(?:\s+League)?)$/i, "").trim();
  const evName = String(event.strEvent || "").trim();

  const queries = [];
  const add = (q) => {
    const clean = String(q || "").replace(/\s+/g, " ").trim();
    if (clean && !queries.some((x) => x.toLowerCase() === clean.toLowerCase())) {
      queries.push(clean);
    }
  };

  if (sportKey === "mma") {
    // e.g. "UFC 325 Volkanovski vs Lopes 2" -> "UFC 325" + full event title
    const numbered = evName.match(/^(UFC\s+\d{2,4})/i);
    if (numbered) add(numbered[1]);
    const fightNight = evName.match(/^(UFC\s+Fight\s+Night(?:\s+\d+)?)\s+(.+)$/i);
    if (fightNight) {
      const surname = fightNight[2].split(/\s+vs\.?\s+/i)[0]?.trim();
      add(`UFC Fight Night ${surname}`);
    }
    add(evName);
  } else if (home && away) {
    if (sportKey === "basketball") {
      add(`NBA ${away} ${home} ${date}`);
      add(`${away} ${home} ${year}`);
    } else if (sportKey === "football") {
      add(`NFL ${away} ${home} ${year}`);
      add(`${away} ${home} ${year}`);
    } else if (sportKey === "cricket") {
      add(`${home} ${away} ${year}`);
      add(`${event.strLeague || ""} ${home} ${away} ${year}`);
    } else {
      // Rugby Union / Rugby League
      add(`${home} ${away} ${year}`);
      add(`${event.strLeague || "Rugby"} ${home} ${away} ${year}`);
    }
  } else if (evName) {
    add(`${evName} ${year}`);
  }

  return queries;
}

export function scoreReleaseMatch(releaseTitle, event, sportKey = "rugby") {
  if (!releaseTitle || !event) return 0;
  const normRelease = normalizeKey(releaseTitle);
  if (!normRelease) return 0;

  const year = String(event.dateEvent || "").slice(0, 4);
  const date = String(event.dateEvent || "").slice(0, 10);

  if (sportKey === "mma") {
    const numbered = String(event.strEvent || "").match(/\b(ufc\s+\d{2,4})\b/i);
    if (numbered && normRelease.includes(normalizeKey(numbered[1]))) return 0.95;
    const tokens = significantTokens(event.strEvent, "mma");
    if (!tokens.size) return 0;
    const hits = [...tokens].filter((t) => normRelease.includes(t)).length;
    const score = hits / tokens.size;
    return score >= 0.45 ? score : 0;
  }

  const homeTokens = significantTokens(event.strHomeTeam || "", sportKey);
  const awayTokens = significantTokens(event.strAwayTeam || "", sportKey);
  if (!homeTokens.size || !awayTokens.size) {
    const evTokens = significantTokens(event.strEvent || "", sportKey);
    if (!evTokens.size) return 0;
    const hits = [...evTokens].filter((t) => normRelease.includes(t)).length;
    return hits / evTokens.size;
  }

  const homeHit = [...homeTokens].some((t) => normRelease.includes(t));
  const awayHit = [...awayTokens].some((t) => normRelease.includes(t));
  if (!homeHit || !awayHit) return 0;
  // Never attach a men's replay to a women's fixture (or vice versa), e.g. Broncos v Knights vs Broncos Women v Knights Women
  const womenRe = /\b(?:women'?s?|womens|wxv|w6n|nrlw|ladies|female|aupiki)\b/i;
  const eventText = `${event.strEvent || ""} ${event.strHomeTeam || ""} ${event.strAwayTeam || ""} ${event.strLeague || ""}`;
  if (womenRe.test(releaseTitle) !== womenRe.test(eventText)) return 0;

  let score = 0.72;
  if (date && releaseTitle.includes(date)) score += 0.2;
  else if (year && normRelease.includes(year)) score += 0.12;
  return Math.min(score, 1);
}

export function encodePlayToken(payloadObj) {
  const json = JSON.stringify(payloadObj);
  const bytes = new TextEncoder().encode(json);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodePlayToken(token = "") {
  try {
    const padded = String(token || "").replace(/-/g, "+").replace(/_/g, "/");
    const pad = padded.length % 4 ? "=".repeat(4 - (padded.length % 4)) : "";
    const binary = atob(padded + pad);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

function replayTypeLabel(replayType) {
  if (replayType === "condensed") return "⚡ Condensed";
  if (replayType === "highlights") return "🎞️ Highlights";
  return "🎬 Full Match";
}

function rankWeight(item) {
  let score = 0;
  if (item.kind === "okru") score += 1100; // instant 1080p MP4 via /play/okru range proxy
  else if (item.sourceTier === "library") score += 1000;
  else if (item.cached) score += 600;
  else if (item.kind === "usenet") score += 450;
  else score += 200;

  if (item.meta.replayType === "full") score += 80;
  else if (item.meta.replayType === "condensed") score += 60;
  else score += 20;

  if (item.meta.quality === "4K") score += 40;
  else if (item.meta.quality === "1080p") score += 30;
  else if (item.meta.quality === "720p") score += 15;

  score += Math.min(Number(item.seeders || 0), 50);
  return score;
}

/** "Super Rugby R12: Chiefs vs Crusaders" -> "Super Rugby R12 - Chiefs vs Crusaders.mp4" (safe for URLs / headers). */
export function okRuFileName(title = "") {
  const clean = String(title || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/:\s*/g, " - ")
    .replace(/[^A-Za-z0-9 .,'()&+-]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  return clean ? `${clean}.mp4` : "";
}

export function buildStreamsForEvent({
  event,
  sportKey = "rugby",
  archiveKey = "",
  myDownloads = [],
  indexedStreams = [],
  searchResults = [],
  origin = "",
  basePath = "",
  maxStreams = 15,
  displayTitle = "",
} = {}) {
  const cleanOrigin = String(origin || "").replace(/\/+$/, "");
  const fileName = okRuFileName(displayTitle);
  const cleanBase = String(basePath || "").replace(/\/+$/, "");
  const candidates = [];

  // 1. Matches already inside user's own TorBox library (instant 1-click play)
  for (const dl of myDownloads) {
    if (!dl?.id || !dl?.name) continue;
    const matchScore = scoreReleaseMatch(dl.name, event, sportKey);
    if (matchScore < 0.45) continue;
    const videoFile = pickBestVideoFile(dl.files);
    if (!videoFile) continue;

    const meta = classifyRelease(videoFile.short_name || dl.name);
    const kind = dl.download_type === "usenet" ? "usenet" : dl.download_type === "webdl" ? "webdl" : "torrents";
    candidates.push({
      sourceTier: "library",
      kind,
      cached: true,
      seeders: 999,
      meta,
      stream: {
        name: `☁️ My TorBox\n${[meta.quality || "HD", meta.fps].filter(Boolean).join(" ")}`.trim(),
        description: [
          `${replayTypeLabel(meta.replayType)} • Instant from your TorBox library`,
          videoFile.short_name || dl.name,
          [formatBytes(videoFile.size || dl.size), meta.broadcaster].filter(Boolean).join(" • "),
        ].filter(Boolean).join("\n"),
        url: `${cleanOrigin}${cleanBase}/play/library/${kind}/${encodeURIComponent(String(dl.id))}/${encodeURIComponent(String(videoFile.id))}`,
        behaviorHints: {
          bingeGroup: `torbox-lib-${sportKey}`,
          filename: videoFile.short_name || dl.name,
        },
      },
    });
  }

  // 2. Pre-indexed NZBFinder Usenet streams stored in KV (instant load, zero key exposure!)
  if (archiveKey && event?.idEvent && Array.isArray(indexedStreams)) {
    indexedStreams.forEach((entry, idx) => {
      // 2a. Rugby24.net -> OK.ru direct MP4 (instant start, range-seekable through the Worker)
      if (entry?.kind === "okru" && /^\d{6,}$/.test(String(entry.videoId || ""))) {
        const meta = {
          replayType: entry.replayType || "full",
          quality: entry.quality || "1080p",
          fps: entry.fps || "",
          broadcaster: entry.broadcaster || "",
        };
        candidates.push({
          sourceTier: "indexed",
          kind: "okru",
          cached: true,
          seeders: 0,
          meta,
          stream: {
            name: `⚡ Instant HD\n${meta.quality}`,
            description: [
              `${replayTypeLabel(meta.replayType)} • ${entry.sourceName || "Rugby24 (OK.ru)"}`,
              entry.title || event.strEvent || "",
            ].filter(Boolean).join("\n"),
            // The player shows the link's last part as the file name: end it with the game title
            url: `${cleanOrigin}${cleanBase}/play/okru/${encodeURIComponent(String(entry.videoId))}${
              fileName ? `/${encodeURIComponent(fileName)}` : ""
            }`,
            ...(displayTitle ? { title: displayTitle } : {}),
            behaviorHints: {
              bingeGroup: `okru-${sportKey}`,
              ...(fileName ? { filename: fileName } : {}),
            },
          },
        });
        return;
      }
      if (!entry?.url || !entry?.title) return;
      const meta = {
        replayType: entry.replayType || classifyRelease(entry.title).replayType,
        quality: entry.quality || classifyRelease(entry.title).quality,
        fps: entry.fps || classifyRelease(entry.title).fps,
        broadcaster: entry.broadcaster || classifyRelease(entry.title).broadcaster,
      };
      candidates.push({
        sourceTier: "indexed",
        kind: "usenet",
        cached: Boolean(entry.cached),
        seeders: 0,
        meta,
        stream: {
          name: `${entry.cached ? "⚡ TorBox Usenet" : "📰 TorBox Usenet"}\n${[meta.quality || "HD", meta.fps].filter(Boolean).join(" ")}`.trim(),
          description: [
            `${replayTypeLabel(meta.replayType)} • ${entry.sourceName || "NZBFinder"} (TorBox Pro)`,
            entry.title,
            [entry.sizeLabel || formatBytes(entry.size), meta.broadcaster].filter(Boolean).join(" • "),
          ].filter(Boolean).join("\n"),
          url: `${cleanOrigin}${cleanBase}/play/archive/${encodeURIComponent(archiveKey)}/${encodeURIComponent(event.idEvent)}/${idx}`,
          behaviorHints: {
            bingeGroup: `torbox-usenet-${sportKey}-${meta.replayType}`,
          },
        },
      });
    });
  }

  // 3. Live search results (if any custom indexer is reachable directly from Workers)
  for (const res of searchResults) {
    const matchScore = scoreReleaseMatch(res.title, event, sportKey);
    if (matchScore < 0.45) continue;
    const meta = classifyRelease(res.title);

    const badge = res.cached
      ? (res.kind === "usenet" ? "⚡ TorBox Usenet" : "⚡ TorBox Cached")
      : (res.kind === "usenet" ? "📰 TorBox Usenet" : "⬇️ TorBox Torrent");

    const token = encodePlayToken({
      k: res.kind,
      u: res.downloadUrl,
      h: res.infoHash || "",
    });

    candidates.push({
      sourceTier: "search",
      kind: res.kind,
      cached: Boolean(res.cached),
      seeders: res.seeders || 0,
      meta,
      stream: {
        name: `${badge}\n${[meta.quality || "HD", meta.fps].filter(Boolean).join(" ")}`.trim(),
        description: [
          `${replayTypeLabel(meta.replayType)} • ${res.sourceName}`,
          res.title,
          [
            formatBytes(res.size),
            meta.broadcaster,
            res.kind === "torrent" && res.seeders ? `👤 ${res.seeders} seeders` : "",
          ].filter(Boolean).join(" • "),
        ].filter(Boolean).join("\n"),
        url: `${cleanOrigin}${cleanBase}/play/resolve/${res.kind}/${token}`,
        behaviorHints: {
          bingeGroup: `torbox-search-${sportKey}-${meta.replayType}`,
        },
      },
    });
  }

  const ranked = candidates
    .sort((a, b) => rankWeight(b) - rankWeight(a))
    .slice(0, Math.max(Number(maxStreams) || 1, 1))
    .map((c) => c.stream);

  // 3. Official YouTube Highlights from TheSportsDB (when available)
  const ytId = extractYoutubeId(event?.strVideo);
  if (ytId) {
    ranked.push({
      name: "🎬 Official Highlights\nYouTube",
      description: `Official match highlights for ${event.strEvent || "this event"} (via TheSportsDB).`,
      ytId,
      behaviorHints: { bingeGroup: "sportsdb-highlights" },
    });
  }

  return ranked;
}
