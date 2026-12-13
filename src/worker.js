import { SPORTS_CONFIG, displayCompetitionName } from "./sportsdb/aliases.js";
import { SportsDbClient } from "./sportsdb/client.js";
import { ARCHIVE_KEYS, ARCHIVE_SPORTS, CATALOG_ARCHIVE_KEYS, displayLeagueName } from "./sportsdb/leagues.js";
import { findArchiveEventById, syncArchiveCatalogs } from "./sportsdb/archive.js";
import { parseMatchItem, parseTeamSeriesItem } from "./sportsdb/parser.js";
import { KvBundleStore, shouldLookupEventRecord } from "./cache/store.js";
import { SportsReplayClient } from "./sports-replay/client.js";
import { buildMatchPosterSvg, buildRugbyCardSvg, fetchBadgeDataUri } from "./poster/svg.js";
import { CARD_ARCHIVE_KEYS, buildBadgeIndex, cardInputsFor, posterKvKey } from "./poster/card.js";
import {
  TorBoxClient,
  attachIndexerApiKey,
  normalizeDownloadKind,
  parseCustomIndexers,
  pickBestVideoFile,
} from "./torbox/client.js";
import {
  buildSearchQueries,
  buildStreamsForEvent,
  classifyRelease,
  decodePlayToken,
  extractYoutubeId,
  formatBytes,
  isLikelySportsDownload,
  scoreReleaseMatch,
} from "./torbox/matcher.js";
import {
  ADDON_VERSION,
  archiveMatchTitle,
  buildArchiveMatchMeta,
  buildManifest,
  buildMatchMeta,
  buildTeamSeriesMeta,
  buildTeamSeriesPreview,
  buildTorBoxLibraryMeta,
  filterAndPaginateMetas,
  parseExtraSegment,
  resolveCatalogRoute,
  sportKeyFromTeamSeriesId,
  archiveRoundLabel,
} from "./stremio/mapper.js";
import { OKRU_USER_AGENT, pickOkRuVideo, resolveOkRuStreams } from "./rugby24/client.js";
import { backfillFromRugby24 } from "./rugby24/backfill.js";
import {
  findTeamInBundle,
  runScheduledSync,
} from "./sync/scheduler.js";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Range",
};

function jsonResponse(body, { status = 200, cacheControl = "no-store" } = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": cacheControl,
      ...CORS_HEADERS,
    },
  });
}

function textResponse(body, { status = 200, contentType = "text/plain; charset=utf-8", cacheControl = "no-store" } = {}) {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": cacheControl,
      ...CORS_HEADERS,
    },
  });
}

function stripTokenPrefix(pathname, token) {
  const cleanToken = String(token || "").trim();
  if (!cleanToken) return { basePath: "", path: pathname || "/" };
  const prefix = `/${encodeURIComponent(cleanToken)}`;
  if (pathname === prefix || pathname === `${prefix}/`) {
    return { basePath: prefix, path: "/" };
  }
  if (pathname.startsWith(`${prefix}/`)) {
    return { basePath: prefix, path: pathname.slice(prefix.length) };
  }
  return null;
}

function createClients(env, { fetchImpl = fetch, cacheStorage = undefined, maxSubrequests = 8, minIntervalMs = 0, pollDelayMs = 1000 } = {}) {
  const catalogTtl = Math.max(Number(env.CATALOG_CACHE_TTL_SECONDS || 300), 30);
  const replayClient = env.SPORTS_REPLAY_MANIFEST
    ? new SportsReplayClient({
        manifestUrl: env.SPORTS_REPLAY_MANIFEST,
        fetchImpl,
        cacheStorage: cacheStorage === undefined ? (typeof caches !== "undefined" ? caches.default : null) : cacheStorage,
        edgeCacheTtlSeconds: catalogTtl,
      })
    : null;
  const sportsDbClient = new SportsDbClient({
    apiKey: env.SPORTSDB_API_KEY || "123",
    apiBase: env.SPORTSDB_API_BASE,
    fetchImpl,
    maxSubrequests,
    minIntervalMs,
  });
  const torboxClient = new TorBoxClient({
    apiKey: env.TORBOX_API_KEY || "",
    fetchImpl,
    customIndexers: parseCustomIndexers(env.CUSTOM_INDEXERS_JSON || ""),
    pollDelayMs,
  });
  const store = new KvBundleStore(env.SPORTSDB_CACHE);
  return { replayClient, sportsDbClient, torboxClient, store };
}

async function loadAllArchiveEvents(store) {
  const bundles = await Promise.all(ARCHIVE_KEYS.map(async (key) => ({
    archiveKey: key,
    bundle: await store.getArchiveBundle(key),
  })));
  const all = [];
  for (const { archiveKey, bundle } of bundles) {
    for (const rec of Object.values(bundle || {})) {
      if (rec?.event) {
        all.push({
          archiveKey,
          event: rec.event,
          streams: Array.isArray(rec.streams) ? rec.streams : [],
        });
      }
    }
  }
  return all;
}

function matchDownloadToEvent(downloadName, allArchiveEvents) {
  let best = null;
  let bestScore = 0;
  for (const { archiveKey, event } of allArchiveEvents) {
    const sportKey = ARCHIVE_SPORTS[archiveKey]?.sportKey || "rugby";
    const score = scoreReleaseMatch(downloadName, event, sportKey);
    if (score > bestScore && score >= 0.7) {
      bestScore = score;
      best = event;
    }
  }
  return best;
}

async function handleCatalogRequest({ type, catalogId, extras, env, origin, basePath, deps, guest = false }) {
  const route = resolveCatalogRoute(type, catalogId);
  if (!route) return jsonResponse({ metas: [] }, { status: 404 });

  const { replayClient, torboxClient, store } = createClients(env, {
    ...deps,
    maxSubrequests: 6,
  });
  const catalogTtl = Math.max(Number(env.CATALOG_CACHE_TTL_SECONDS || 300), 30);

  // 1. 12-Month Archive Catalogs (`archive-rugby-union`, `archive-rugby-league`, `archive-ufc`, `archive-nba`, `archive-nfl`, `archive-cricket`)
  if (route.kind === "archive") {
    const bundle = await store.getArchiveBundle(route.archiveKey);
    const records = Object.values(bundle || {})
      .filter((rec) => rec?.event)
      // Rugby rows (and guests) only list games with an instant Rugby24 / OK.ru stream
      .filter((rec) => !(guest || RUGBY24_ONLY_KEYS.has(route.archiveKey)) || (rec.streams || []).some((s) => s?.kind === "okru"));
    const hasAnyPlayable = records.some((rec) => Array.isArray(rec.streams) && rec.streams.length > 0);
    // When playable Usenet matches are indexed for this sport, prioritize them and omit unplayable stubs
    const visible = hasAnyPlayable
      ? records.filter((rec) => (Array.isArray(rec.streams) && rec.streams.length > 0) || extractYoutubeId(rec.event?.strVideo))
      : records;

    const entries = visible
      .map((rec) => ({
        hasStreams: Array.isArray(rec.streams) && rec.streams.length > 0,
        ...buildArchiveMatchMeta(rec.event, route.archiveKey, { origin, basePath, streams: rec.streams }),
      }))
      .sort((a, b) => {
        // Strict newest-first by resolved match date; playable entries win ties only
        const byDate = String(b.meta.releaseInfo || "").localeCompare(String(a.meta.releaseInfo || ""));
        if (byDate !== 0) return byDate;
        if (a.hasStreams !== b.hasStreams) return a.hasStreams ? -1 : 1;
        return 0;
      });

    const metas = filterAndPaginateMetas(entries, extras);
    return jsonResponse({ metas }, { cacheControl: `public, max-age=${catalogTtl}` });
  }

  // 4. Recent (<30d) Sports Replay Companion Catalogs
  if (route.kind === "replay") {
    if (!replayClient) return jsonResponse({ metas: [] }, { cacheControl: "no-store" });
    const cfg = SPORTS_CONFIG[route.sportKey];
    const [sourceItems, eventBundle] = await Promise.all([
      replayClient.getMovieCatalog(cfg.sourceMovieCatalog),
      store.getEventBundle(route.sportKey),
    ]);

    const mapped = sourceItems
      .sort((a, b) => String(b.releaseInfo || "").localeCompare(String(a.releaseInfo || "")))
      .map((item) => {
        const cachedEvent = eventBundle[item.id]?.event || null;
        return buildMatchMeta(item, cachedEvent, route.sportKey, { origin, basePath });
      })
      .filter((entry) => !route.categoryFilter || entry.category === route.categoryFilter);

    const metas = filterAndPaginateMetas(mapped, extras);
    return jsonResponse({ metas }, { cacheControl: `public, max-age=${catalogTtl}` });
  }

  // 5. Team Series Companion Catalogs
  if (route.kind === "replay-series") {
    if (!replayClient) return jsonResponse({ metas: [] }, { cacheControl: "no-store" });
    const cfg = SPORTS_CONFIG[route.sportKey];
    if (!cfg?.sourceSeriesCatalog) return jsonResponse({ metas: [] }, { status: 404 });

    const [seriesItems, teamBundle] = await Promise.all([
      replayClient.getSeriesCatalog(cfg.sourceSeriesCatalog),
      store.getTeamBundle(route.sportKey),
    ]);

    const mapped = seriesItems.map((item) => {
      const team = findTeamInBundle(teamBundle, item.name, route.sportKey);
      return buildTeamSeriesPreview(item, team, route.sportKey);
    });

    const metas = filterAndPaginateMetas(mapped, extras);
    return jsonResponse({ metas }, { cacheControl: `public, max-age=${catalogTtl}` });
  }

  return jsonResponse({ metas: [] }, { status: 404 });
}

async function findMovieSourceAndSport(itemId, replayClient, store) {
  if (!replayClient) return null;
  for (const sportKey of Object.keys(SPORTS_CONFIG)) {
    const cfg = SPORTS_CONFIG[sportKey];
    if (!cfg.sourceMovieCatalog) continue;
    const bundle = await store.getEventBundle(sportKey);
    if (bundle[itemId]) {
      const sourceItems = await replayClient.getMovieCatalog(cfg.sourceMovieCatalog);
      const found = sourceItems.find((m) => m.id === itemId);
      if (found) return { sportKey, sourceItem: found, cachedRecord: bundle[itemId] };
    }
  }

  for (const sportKey of Object.keys(SPORTS_CONFIG)) {
    const cfg = SPORTS_CONFIG[sportKey];
    if (!cfg.sourceMovieCatalog) continue;
    try {
      const sourceItems = await replayClient.getMovieCatalog(cfg.sourceMovieCatalog);
      const found = sourceItems.find((m) => m.id === itemId);
      if (found) {
        const bundle = await store.getEventBundle(sportKey);
        return { sportKey, sourceItem: found, cachedRecord: bundle[itemId] || null };
      }
    } catch {
      // Continue
    }
  }

  const direct = await replayClient.getMovieMeta(itemId);
  if (direct) {
    const genreStr = `${(direct.genre || []).join(" ")} ${direct.description || ""} ${direct.name || ""}`.toLowerCase();
    const sportKey = /basketball|nba|ncaa/.test(genreStr)
      ? "basketball"
      : /nfl|football/.test(genreStr)
        ? "football"
        : /ufc|mma|fighting/.test(genreStr)
          ? "mma"
          : "rugby";
    const bundle = await store.getEventBundle(sportKey);
    return { sportKey, sourceItem: direct, cachedRecord: bundle[itemId] || null };
  }
  return null;
}

async function handleMetaRequest({ type, itemId, env, ctx, origin, basePath, deps }) {
  const { replayClient, sportsDbClient, torboxClient, store } = createClients(env, {
    ...deps,
    maxSubrequests: 6,
  });
  const metaTtl = Math.max(Number(env.META_CACHE_TTL_SECONDS || 900), 60);

  // 1. 12-Month Archive Match Meta (`sportsdb:<idEvent>`)
  if (type === "movie" && itemId.startsWith("sportsdb:")) {
    const idEvent = itemId.slice("sportsdb:".length).trim();
    let found = await findArchiveEventById(store, idEvent);
    if (!found) {
      const event = await sportsDbClient.lookupEventById(idEvent);
      if (!event) return jsonResponse({ meta: null }, { status: 404 });
      const archiveKey = /fighting|mma|ufc/i.test(event.strSport)
        ? "ufc"
        : /basketball/i.test(event.strSport)
          ? "nba"
          : /american football/i.test(event.strSport)
            ? "nfl"
            : /cricket/i.test(event.strSport)
              ? "cricket"
              : /nrl|super league|rugby league/i.test(event.strLeague)
                ? "rugby-league"
                : "rugby-union";
      found = { archiveKey, event };
    }
    const { meta } = buildArchiveMatchMeta(found.event, found.archiveKey, { origin, basePath, streams: found.streams || [] });
    return jsonResponse({ meta }, { cacheControl: `public, max-age=${metaTtl}` });
  }

  // 2. My TorBox Library Item Meta (`torbox:<kind>:<id>`)
  if (type === "movie" && itemId.startsWith("torbox:")) {
    if (!torboxClient.isConfigured) return jsonResponse({ meta: null }, { status: 404 });
    const parts = itemId.split(":");
    const kind = normalizeDownloadKind(parts[1]);
    const dlId = parts[2];
    const [downloads, allArchive] = await Promise.all([
      torboxClient.listMyDownloads({ limit: 250 }),
      loadAllArchiveEvents(store),
    ]);
    const match = downloads.find((d) => String(d.id) === String(dlId) && normalizeDownloadKind(d.download_type) === kind);
    if (!match) return jsonResponse({ meta: null }, { status: 404 });
    const { meta } = buildTorBoxLibraryMeta(match, matchDownloadToEvent(match.name, allArchive), { origin, basePath });
    return jsonResponse({ meta }, { cacheControl: "public, max-age=300" });
  }

  // 3. Recent Sports Replay Match Meta (`sports-replay:...`)
  if (type === "movie" && itemId.startsWith("sports-replay:")) {
    const located = await findMovieSourceAndSport(itemId, replayClient, store);
    if (!located) return jsonResponse({ meta: null }, { status: 404 });

    let event = located.cachedRecord?.event || null;
    if (shouldLookupEventRecord(located.cachedRecord)) {
      const parsed = parseMatchItem(located.sourceItem, located.sportKey);
      const fetchedEvent = await sportsDbClient.lookupMatchEvent(parsed);
      if (fetchedEvent) event = fetchedEvent;
      if (fetchedEvent || !sportsDbClient.rateLimited) {
        await store.setEventRecord(located.sportKey, itemId, fetchedEvent);
        if (ctx?.waitUntil) {
          ctx.waitUntil(store.flush().catch(() => {}));
        } else {
          await store.flush();
        }
      }
    }

    const { meta } = buildMatchMeta(located.sourceItem, event, located.sportKey, { origin, basePath });
    return jsonResponse({ meta }, { cacheControl: `public, max-age=${metaTtl}` });
  }

  // 4. Team Series Companion Meta (`team.*`)
  if (type === "series" && itemId.startsWith("team.")) {
    if (!replayClient) return jsonResponse({ meta: null }, { status: 404 });
    const sportKey = sportKeyFromTeamSeriesId(itemId);
    if (!sportKey) return jsonResponse({ meta: null }, { status: 404 });

    const [sourceSeries, teamBundle, eventBundle] = await Promise.all([
      replayClient.getSeriesMeta(itemId),
      store.getTeamBundle(sportKey),
      store.getEventBundle(sportKey),
    ]);
    if (!sourceSeries) return jsonResponse({ meta: null }, { status: 404 });

    let team = findTeamInBundle(teamBundle, sourceSeries.name, sportKey);
    if (!team) {
      const parsedTeam = parseTeamSeriesItem(sourceSeries, sportKey);
      const lookedUp = await sportsDbClient.lookupTeam(parsedTeam);
      if (lookedUp) {
        team = lookedUp;
        await store.setTeamRecord(sportKey, parsedTeam.normalizedKey, lookedUp, { partial: false });
        if (ctx?.waitUntil) {
          ctx.waitUntil(store.flush().catch(() => {}));
        } else {
          await store.flush();
        }
      }
    }

    const meta = buildTeamSeriesMeta(sourceSeries, team, eventBundle, sportKey, { origin, basePath });
    return jsonResponse({ meta }, { cacheControl: `public, max-age=${metaTtl}` });
  }

  return jsonResponse({ meta: null }, { status: 404 });
}

// Rugby comes only from Rugby24 (instant OK.ru); Usenet / TorBox stay for UFC.
const RUGBY24_ONLY_KEYS = new Set(["rugby-union", "rugby-league"]);

async function handleStreamRequest({ type, itemId, env, origin, basePath, deps, guest = false }) {
  if (type !== "movie") return jsonResponse({ streams: [] });
  const { sportsDbClient, torboxClient, store } = createClients(env, { ...deps, maxSubrequests: 4 });

  // 1. Direct TorBox Library Item (`torbox:<kind>:<id>`)
  if (itemId.startsWith("torbox:")) {
    if (!torboxClient.isConfigured) return jsonResponse({ streams: [] });
    const parts = itemId.split(":");
    const kind = normalizeDownloadKind(parts[1]);
    const dlId = parts[2];
    const downloads = await torboxClient.listMyDownloads({ limit: 250 });
    const dl = downloads.find((d) => String(d.id) === String(dlId) && normalizeDownloadKind(d.download_type) === kind);
    if (!dl) return jsonResponse({ streams: [] });

    const cleanOrigin = String(origin || "").replace(/\/+$/, "");
    const cleanBase = String(basePath || "").replace(/\/+$/, "");
    const videoFiles = (Array.isArray(dl.files) ? dl.files : [])
      .filter((f) => /\.(?:mkv|mp4|m4v|ts|mov|avi|webm)$/i.test(f?.short_name || f?.name || "") && !/\bsample\b/i.test(f?.short_name || f?.name || ""))
      .sort((a, b) => Number(b?.size || 0) - Number(a?.size || 0));

    const streams = videoFiles.map((file) => {
      const rel = classifyRelease(file.short_name || dl.name);
      return {
        name: `☁️ My TorBox\n${[rel.quality || "HD", rel.fps].filter(Boolean).join(" ")}`.trim(),
        description: `${file.short_name || dl.name}\n${[formatBytes(file.size), rel.broadcaster].filter(Boolean).join(" • ")}`.trim(),
        url: `${cleanOrigin}${cleanBase}/play/library/${kind}/${encodeURIComponent(String(dl.id))}/${encodeURIComponent(String(file.id))}`,
        behaviorHints: {
          bingeGroup: `torbox-item-${dl.id}`,
          filename: file.short_name || dl.name,
        },
      };
    });
    return jsonResponse({ streams }, { cacheControl: "public, max-age=120" });
  }

  // 2. 12-Month Archive Event (`sportsdb:<idEvent>`)
  if (itemId.startsWith("sportsdb:")) {
    const idEvent = itemId.slice("sportsdb:".length).trim();
    let found = await findArchiveEventById(store, idEvent);
    if (!found) {
      const event = await sportsDbClient.lookupEventById(idEvent);
      if (!event) return jsonResponse({ streams: [] });
      found = { archiveKey: "rugby-union", event, streams: [] };
    }

    const sportKey = ARCHIVE_SPORTS[found.archiveKey]?.sportKey || "rugby";
    const queries = buildSearchQueries(found.event, sportKey);
    const allIndexed = Array.isArray(found.streams) ? found.streams : [];
    // Rugby (and guests) only ever get instant Rugby24 / OK.ru streams: no TorBox / Usenet
    const rugby24Only = guest || RUGBY24_ONLY_KEYS.has(found.archiveKey);
    const indexedStreams = rugby24Only ? allIndexed.filter((s) => s?.kind === "okru") : allIndexed;

    const hasInstantOkRu = indexedStreams.some((s) => s?.kind === "okru" && s.videoId);

    let myDownloads = [];
    let searchResults = [];
    // Rugby24 / OK.ru instant streams win outright: skip TorBox round-trips entirely for a fast response
    if (!rugby24Only && !hasInstantOkRu && torboxClient.isConfigured && queries.length) {
      if (indexedStreams.length > 0) {
        // Pre-indexed NZBFinder streams are already in KV; only check user's personal TorBox library for instant-play
        myDownloads = await torboxClient.searchMyDownloads(queries[0], { limit: 20 });
      } else {
        const userInfo = await torboxClient.getUserInfo();
        const includeUsenet = Boolean(userInfo?.usenetEnabled);
        const [mine, searched] = await Promise.all([
          torboxClient.searchMyDownloads(queries[0], { limit: 20 }),
          torboxClient.searchReplays(queries, { includeUsenet }),
        ]);
        myDownloads = mine;
        searchResults = searched;
      }
    }

    const streams = buildStreamsForEvent({
      event: found.event,
      sportKey,
      archiveKey: found.archiveKey,
      myDownloads,
      indexedStreams,
      searchResults,
      origin,
      basePath,
      maxStreams: 1,
      displayTitle: archiveMatchTitle(found.event, found.archiveKey, allIndexed),
    });
    return jsonResponse({ streams }, { cacheControl: "public, max-age=180" });
  }

  return jsonResponse({ streams: [] });
}

async function handlePlayRequest({ request, mode, kind, idOrToken, fileId, archiveKey, streamIndex, env, deps }) {
  const { torboxClient, store } = createClients(env, deps);
  if (!torboxClient.isConfigured) {
    return jsonResponse({ error: "TORBOX_API_KEY secret is not configured." }, { status: 503 });
  }
  const userIp = request.headers.get("CF-Connecting-IP") || "";

  if (mode === "library") {
    const cdnUrl = await torboxClient.requestDownloadUrl(kind, idOrToken, fileId, userIp);
    if (!cdnUrl) {
      return jsonResponse({ error: "Could not resolve TorBox download link." }, { status: 502 });
    }
    return new Response(null, {
      status: 302,
      headers: {
        Location: cdnUrl,
        "Cache-Control": "no-store",
        ...CORS_HEADERS,
      },
    });
  }

  if (mode === "archive") {
    const bundle = await store.getArchiveBundle(archiveKey);
    const rec = bundle?.[idOrToken];
    const idx = Number(streamIndex);
    const entry = Number.isInteger(idx) && idx >= 0 ? rec?.streams?.[idx] : null;
    if (entry?.kind === "okru" && entry.videoId) {
      const target = new URL(request.url);
      target.pathname = target.pathname.replace(/\/play\/archive\/.*$/, `/play/okru/${encodeURIComponent(entry.videoId)}`);
      return new Response(null, { status: 302, headers: { Location: target.href, "Cache-Control": "no-store", ...CORS_HEADERS } });
    }
    if (!entry?.url) {
      return jsonResponse({ error: "Archived stream entry not found." }, { status: 404 });
    }
    const nzbUrl = attachIndexerApiKey(entry.url, torboxClient.customIndexers, env.NEWZNAB_API_KEY || "");
    const result = await torboxClient.addAndResolveUsenet(nzbUrl, userIp);
    if (result.status === "ready" && result.url) {
      return new Response(null, {
        status: 302,
        headers: {
          Location: result.url,
          "Cache-Control": "no-store",
          ...CORS_HEADERS,
        },
      });
    }
    return jsonResponse(
      { status: result.status, message: result.message || "Downloading via TorBox Usenet — click play again in ~20 seconds." },
      { status: result.status === "queued" ? 202 : 502 },
    );
  }

  if (mode === "resolve") {
    const payload = decodePlayToken(idOrToken);
    if (!payload?.u) {
      return jsonResponse({ error: "Invalid play token." }, { status: 400 });
    }
    const result = payload.k === "usenet"
      ? await torboxClient.addAndResolveUsenet(
          attachIndexerApiKey(payload.u, torboxClient.customIndexers, env.NEWZNAB_API_KEY || ""),
          userIp,
        )
      : await torboxClient.addAndResolveTorrent(payload.u, userIp);

    if (result.status === "ready" && result.url) {
      return new Response(null, {
        status: 302,
        headers: {
          Location: result.url,
          "Cache-Control": "no-store",
          ...CORS_HEADERS,
        },
      });
    }
    return jsonResponse(
      { status: result.status, message: result.message || "Replay queued on TorBox — retry in a moment." },
      { status: result.status === "queued" ? 202 : 502 },
    );
  }

  return textResponse("Not found", { status: 404 });
}

const OKRU_RESOLVE_TTL_SECONDS = 600;
const okruMemoryCache = new Map(); // videoId -> { expiresAt, data } (per-isolate fast path)

function okruCacheKey(videoId) {
  return new Request(`https://okru-resolve.internal/v1/${encodeURIComponent(videoId)}`);
}

async function getOkRuSource(videoId, { fetchImpl, cacheStorage, fresh = false, nowMs = Date.now() }) {
  if (!fresh) {
    const mem = okruMemoryCache.get(videoId);
    if (mem && mem.expiresAt > nowMs) return mem.data;
    if (cacheStorage) {
      try {
        const hit = await cacheStorage.match(okruCacheKey(videoId));
        if (hit) {
          const data = await hit.json();
          okruMemoryCache.set(videoId, { expiresAt: nowMs + OKRU_RESOLVE_TTL_SECONDS * 1000, data });
          return data;
        }
      } catch {
        // Ignore edge cache read failures
      }
    }
  }

  const resolved = await resolveOkRuStreams(videoId, { fetchImpl, userAgent: OKRU_USER_AGENT });
  if (!resolved) return null;
  const data = { videos: resolved.videos, title: resolved.title, duration: resolved.duration };
  okruMemoryCache.set(videoId, { expiresAt: nowMs + OKRU_RESOLVE_TTL_SECONDS * 1000, data });
  if (cacheStorage) {
    try {
      await cacheStorage.put(
        okruCacheKey(videoId),
        new Response(JSON.stringify(data), {
          headers: { "Content-Type": "application/json", "Cache-Control": `public, max-age=${OKRU_RESOLVE_TTL_SECONDS}` },
        }),
      );
    } catch {
      // Ignore edge cache write failures
    }
  }
  return data;
}

async function invalidateOkRuSource(videoId, cacheStorage) {
  okruMemoryCache.delete(videoId);
  if (cacheStorage) {
    try {
      await cacheStorage.delete(okruCacheKey(videoId));
    } catch {
      // Ignore
    }
  }
}

async function fetchOkRuUpstream(videoUrl, { method, range, fetchImpl }) {
  const headers = {
    "User-Agent": OKRU_USER_AGENT,
    Referer: "https://ok.ru/",
    Origin: "https://ok.ru",
    Accept: "*/*",
  };
  if (range) headers.Range = range;
  let res = await fetchImpl(videoUrl, { method, headers, redirect: "follow" });
  if (method === "HEAD" && res.status === 405) {
    res = await fetchImpl(videoUrl, { method: "GET", headers: { ...headers, Range: range || "bytes=0-0" }, redirect: "follow" });
  }
  return res;
}

/**
 * GET/HEAD /play/okru/:videoId — streams the signed okcdn.ru MP4 through the Worker.
 * okcdn binds signed URLs to the resolving IP + User-Agent, so the Worker both resolves and fetches,
 * forwarding the player's Range header and piping the 206 body straight through (no buffering).
 */
async function handleOkRuPlayRequest({ request, videoId, fileName = "", deps }) {
  const fetchImpl = deps.fetchImpl || fetch;
  const cacheStorage = deps.cacheStorage === undefined
    ? (typeof caches !== "undefined" ? caches.default : null)
    : deps.cacheStorage;
  const preferred = new URL(request.url).searchParams.get("q") || "";
  const range = request.headers.get("Range") || "";
  const method = request.method === "HEAD" ? "HEAD" : "GET";

  let source = await getOkRuSource(videoId, { fetchImpl, cacheStorage });
  let video = pickOkRuVideo(source?.videos, { preferred });
  if (!video) {
    return jsonResponse({ error: "OK.ru video unavailable." }, { status: 502 });
  }

  let upstream = await fetchOkRuUpstream(video.url, { method, range, fetchImpl });
  if ([401, 403, 404, 410].includes(upstream.status)) {
    // Signed URL expired or bound to a different egress IP: re-resolve once
    await invalidateOkRuSource(videoId, cacheStorage);
    source = await getOkRuSource(videoId, { fetchImpl, cacheStorage, fresh: true });
    video = pickOkRuVideo(source?.videos, { preferred });
    if (!video) return jsonResponse({ error: "OK.ru video unavailable." }, { status: 502 });
    upstream = await fetchOkRuUpstream(video.url, { method, range, fetchImpl });
  }

  if (upstream.status === 416) {
    return new Response(null, {
      status: 416,
      headers: { "Content-Range": upstream.headers.get("Content-Range") || "", ...CORS_HEADERS },
    });
  }
  if (!upstream.ok) {
    return jsonResponse({ error: `OK.ru CDN returned HTTP ${upstream.status}` }, { status: 502 });
  }

  const headers = new Headers({
    "Content-Type": (upstream.headers.get("Content-Type") || "").includes("video") ? upstream.headers.get("Content-Type") : "video/mp4",
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store",
    "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges",
    ...CORS_HEADERS,
  });
  for (const h of ["Content-Length", "Content-Range", "Last-Modified", "ETag"]) {
    const v = upstream.headers.get(h);
    if (v) headers.set(h, v);
  }
  // Players that read the response's file name show the game title instead of the video number
  let name = "";
  try {
    name = decodeURIComponent(fileName);
  } catch {
    name = "";
  }
  name = name.replace(/[^A-Za-z0-9 .,'()&+-]/g, "").trim();
  if (name) headers.set("Content-Disposition", `inline; filename="${name}"`);
  if (method === "HEAD" && upstream.body) {
    // HEAD fell back to a 1-byte GET; drop the body
    upstream.body.cancel?.().catch?.(() => {});
  }
  return new Response(method === "HEAD" ? null : upstream.body, { status: upstream.status, headers });
}

/**
 * Rugby match card for games without a TheSportsDB thumbnail. The PNG is drawn ahead of time by
 * scripts/render-posters.mjs (too much CPU for the free Worker plan); until it exists, the same
 * card is sent as SVG with a short cache so the PNG takes over once it is ready.
 */
async function handleMatchCardRequest({ request, archiveKey, idEvent, env, deps }) {
  const cacheStorage = deps.cacheStorage === undefined
    ? (typeof caches !== "undefined" ? caches.default : null)
    : deps.cacheStorage;
  if (cacheStorage) {
    try {
      const cached = await cacheStorage.match(request);
      if (cached) return cached;
    } catch {
      // Ignore cache lookup failure
    }
  }
  const putCache = async (response) => {
    if (!cacheStorage) return response;
    try {
      await cacheStorage.put(request, response.clone());
    } catch {
      // Ignore edge cache put errors
    }
    return response;
  };

  const kv = env.SPORTSDB_CACHE;
  const png = kv ? await kv.get(posterKvKey(archiveKey, idEvent), "arrayBuffer") : null;
  if (png) {
    const ttl = Math.max(Number(env.POSTER_CACHE_TTL_SECONDS || 2592000), 300);
    return putCache(new Response(png, {
      status: 200,
      headers: { "Content-Type": "image/png", "Cache-Control": `public, max-age=${ttl}`, ...CORS_HEADERS },
    }));
  }

  const { store } = createClients(env, deps);
  const bundles = {};
  for (const key of CARD_ARCHIVE_KEYS) bundles[key] = await store.getArchiveBundle(key);
  const event = bundles[archiveKey]?.[idEvent]?.event;
  if (!event) return textResponse("Not found", { status: 404 });
  const inputs = cardInputsFor(event, archiveKey, buildBadgeIndex(bundles));
  const fetchImpl = deps.fetchImpl || fetch;
  const [homeBadgeDataUri, awayBadgeDataUri, leagueBadgeDataUri] = await Promise.all([
    fetchBadgeDataUri(inputs.homeBadgeUrl, fetchImpl),
    fetchBadgeDataUri(inputs.awayBadgeUrl, fetchImpl),
    fetchBadgeDataUri(inputs.leagueBadgeUrl, fetchImpl),
  ]);
  const svg = buildRugbyCardSvg({ ...inputs, homeBadgeDataUri, awayBadgeDataUri, leagueBadgeDataUri });
  return putCache(textResponse(svg, {
    status: 200,
    contentType: "image/svg+xml; charset=utf-8",
    cacheControl: "public, max-age=600",
  }));
}

async function handlePosterRequest({ request, sportKey, itemId, isArchive = false, env, deps }) {
  const effectiveSport = isArchive ? (ARCHIVE_SPORTS[sportKey]?.sportKey || "rugby") : sportKey;
  if (!SPORTS_CONFIG[effectiveSport]) return textResponse("Unknown sport", { status: 404 });

  const cacheStorage = deps.cacheStorage === undefined
    ? (typeof caches !== "undefined" ? caches.default : null)
    : deps.cacheStorage;
  const posterTtl = Math.max(Number(env.POSTER_CACHE_TTL_SECONDS || 2592000), 300);

  if (cacheStorage) {
    try {
      const cached = await cacheStorage.match(request);
      if (cached) return cached;
    } catch {
      // Ignore cache lookup failure
    }
  }

  const { replayClient, store } = createClients(env, { ...deps, maxSubrequests: 4 });
  let event = null;
  let sourceItem = null;
  let archiveStreams = [];

  if (isArchive) {
    const bundle = await store.getArchiveBundle(sportKey);
    event = bundle[itemId]?.event || null;
    archiveStreams = bundle[itemId]?.streams || [];
  } else {
    const eventBundle = await store.getEventBundle(effectiveSport);
    event = eventBundle[itemId]?.event || null;
    if (!event && replayClient && SPORTS_CONFIG[effectiveSport]?.sourceMovieCatalog) {
      try {
        const catalog = await replayClient.getMovieCatalog(SPORTS_CONFIG[effectiveSport].sourceMovieCatalog);
        sourceItem = catalog.find((m) => m.id === itemId) || null;
      } catch {
        sourceItem = null;
      }
    }
  }

  const teamBundle = await store.getTeamBundle(effectiveSport);
  const parsed = parseMatchItem(sourceItem || { id: itemId, name: event?.strEvent || "" }, effectiveSport);
  const homeTeam = event?.strHomeTeam || parsed.homeTeam;
  const awayTeam = event?.strAwayTeam || parsed.awayTeam;
  const competition = displayCompetitionName(effectiveSport, event?.strLeague, sourceItem?.name || event?.strEvent || "");
  const date = event?.dateEvent || parsed.date || "";

  const homeBadgeUrl = event?.strHomeTeamBadge || findTeamInBundle(teamBundle, homeTeam, effectiveSport)?.strBadge || "";
  const awayBadgeUrl = event?.strAwayTeamBadge || findTeamInBundle(teamBundle, awayTeam, effectiveSport)?.strBadge || "";
  const leagueBadgeUrl = event?.strLeagueBadge || "";

  const fetchImpl = deps.fetchImpl || fetch;
  const [homeBadgeDataUri, awayBadgeDataUri, leagueBadgeDataUri] = await Promise.all([
    fetchBadgeDataUri(homeBadgeUrl, fetchImpl),
    fetchBadgeDataUri(awayBadgeUrl, fetchImpl),
    !homeTeam || !awayTeam ? fetchBadgeDataUri(leagueBadgeUrl, fetchImpl) : Promise.resolve(""),
  ]);

  const svg = buildMatchPosterSvg({
    sportKey: effectiveSport,
    competition,
    homeTeam,
    awayTeam,
    title: event?.strEvent || parsed.cleanTitle,
    date,
    round: event ? archiveRoundLabel(event, archiveStreams).replace(/^R(\d+)$/, "Round $1") : "",
    venue: event?.strVenue || "",
    homeBadgeDataUri,
    awayBadgeDataUri,
    leagueBadgeDataUri,
  });

  const response = textResponse(svg, {
    status: 200,
    contentType: "image/svg+xml; charset=utf-8",
    cacheControl: `public, max-age=${posterTtl}, immutable`,
  });

  if (cacheStorage) {
    try {
      await cacheStorage.put(request, response.clone());
    } catch {
      // Ignore edge cache put errors
    }
  }
  return response;
}

async function handleManifestRequest(env, deps = {}, { guest = false } = {}) {
  // Genre pickers list every league actually present in each archive row
  const { store } = createClients(env, deps);
  const leaguesByArchive = {};
  for (const key of CATALOG_ARCHIVE_KEYS) {
    const bundle = await store.getArchiveBundle(key);
    leaguesByArchive[key] = [...new Set(
      Object.values(bundle || {})
        .filter((rec) => rec?.event)
        .map((rec) => displayLeagueName(rec.event, key))
        .filter(Boolean),
    )];
  }
  return jsonResponse(buildManifest({ leaguesByArchive, guest }), { cacheControl: "public, max-age=3600" });
}

async function handleHealthRequest(env, deps = {}) {
  const { torboxClient, store } = createClients(env, deps);
  const torboxUser = torboxClient.isConfigured ? await torboxClient.getUserInfo().catch(() => null) : null;

  const summary = {
    ok: true,
    version: ADDON_VERSION,
    configured: {
      sportsReplay: Boolean(env.SPORTS_REPLAY_MANIFEST),
      torbox: torboxClient.isConfigured,
      customSportsDbKey: Boolean(env.SPORTSDB_API_KEY && env.SPORTSDB_API_KEY !== "123"),
    },
    torbox: torboxUser
      ? { planName: torboxUser.planName, usenetEnabled: torboxUser.usenetEnabled }
      : { planName: torboxClient.isConfigured ? "Unknown" : "Not configured", usenetEnabled: false },
    archive12m: {},
    sportsReplayCache: {},
  };

  for (const archiveKey of CATALOG_ARCHIVE_KEYS) {
    const bundle = await store.getArchiveBundle(archiveKey);
    const vals = Object.values(bundle || {});
    summary.archive12m[archiveKey] = {
      events: vals.length,
      playable: vals.filter((r) => Array.isArray(r?.streams) && r.streams.length > 0).length,
      withThumb: vals.filter((r) => r?.event?.strThumb).length,
      withHighlights: vals.filter((r) => extractYoutubeId(r?.event?.strVideo)).length,
    };
  }

  for (const sportKey of ["rugby", "mma"]) {
    const events = await store.getEventBundle(sportKey);
    const teams = await store.getTeamBundle(sportKey);
    const eventVals = Object.values(events);
    const teamVals = Object.values(teams);
    summary.sportsReplayCache[sportKey] = {
      cachedEvents: eventVals.length,
      matchedEvents: eventVals.filter((r) => r?.status === "matched").length,
      eventsWithThumb: eventVals.filter((r) => r?.event?.strThumb).length,
      cachedTeams: teamVals.length,
      matchedTeams: teamVals.filter((r) => r?.status === "matched").length,
    };
  }
  return jsonResponse(summary, { cacheControl: "no-store" });
}

export const GUEST_CATALOG_IDS = ["archive-rugby-union", "archive-rugby-league"];

function isGuestAllowedPath(path) {
  if (path === "/" || path === "/manifest.json") return true;
  const catalog = path.match(/^\/catalog\/movie\/([^/]+?)(?:\/[^/]+)?\.json$/);
  if (catalog) return GUEST_CATALOG_IDS.includes(decodeURIComponent(catalog[1]));
  if (/^\/(?:meta|stream)\/movie\/sportsdb(?::|%3A)/i.test(path)) return true;
  if (/^\/play\/okru\/\d{6,}(?:\/[^/]+)?$/.test(path)) return true;
  if (/^\/poster\/archive\/rugby-(?:union|league)\//.test(path)) return true;
  return false;
}

export async function handleFetch(request, env, ctx, deps = {}) {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    return textResponse("Method not allowed", { status: 405 });
  }

  const url = new URL(request.url);
  let stripped = stripTokenPrefix(url.pathname, env.ADDON_TOKEN);
  let guest = false;
  if (!stripped) {
    // Guest links (GUEST_TOKENS, comma-separated): rugby rows + instant OK.ru streams only, never TorBox
    for (const token of String(env.GUEST_TOKENS || "").split(",").map((t) => t.trim()).filter(Boolean)) {
      stripped = stripTokenPrefix(url.pathname, token);
      if (stripped) {
        guest = true;
        break;
      }
    }
  }
  if (!stripped) return textResponse("Not found", { status: 404 });

  const { basePath, path } = stripped;
  const origin = url.origin;

  if (guest && !isGuestAllowedPath(path)) {
    return textResponse("Not found", { status: 404 });
  }

  try {
    if (path === "/" || path === "/manifest.json") {
      return await handleManifestRequest(env, deps, { guest });
    }

    if (path === "/health") {
      return await handleHealthRequest(env, deps);
    }

    if (path === "/sync-rugby24") {
      const days = Math.min(Math.max(Number(url.searchParams.get("days") || 3) || 3, 1), 7);
      const stats = await runRugby24WorkerSync(env, deps, { days, refreshDays: days });
      return jsonResponse(stats, { status: stats.ok ? 200 : 502, cacheControl: "no-store" });
    }

    if (path === "/sync") {
      const stats = await handleScheduled({}, env, ctx, { ...deps, maxSubrequests: 12 });
      return jsonResponse({ ok: true, stats }, { cacheControl: "no-store" });
    }

    if (path === "/sync-archive") {
      const { sportsDbClient, store } = createClients(env, {
        ...deps,
        maxSubrequests: Number(env.SYNC_MAX_LOOKUPS_PER_RUN || 18),
        minIntervalMs: env.SPORTSDB_API_KEY && env.SPORTSDB_API_KEY !== "123" ? 650 : 2200,
      });
      const stats = await syncArchiveCatalogs({ sportsDbClient, store });
      return jsonResponse({ ok: true, stats }, { cacheControl: "no-store" });
    }

    // /catalog/:type/:id.json or /catalog/:type/:id/:extra.json
    const catalogMatch = path.match(/^\/catalog\/(movie|series)\/([^/]+?)(?:\/([^/]+))?\.json$/);
    if (catalogMatch) {
      return await handleCatalogRequest({
        guest,
        type: catalogMatch[1],
        catalogId: decodeURIComponent(catalogMatch[2]),
        extras: parseExtraSegment(catalogMatch[3] ? decodeURIComponent(catalogMatch[3]) : ""),
        env,
        origin,
        basePath,
        deps,
      });
    }

    // /meta/:type/:id.json
    const metaMatch = path.match(/^\/meta\/(movie|series)\/(.+)\.json$/);
    if (metaMatch) {
      return await handleMetaRequest({
        type: metaMatch[1],
        itemId: decodeURIComponent(metaMatch[2]),
        env,
        ctx,
        origin,
        basePath,
        deps,
      });
    }

    // /stream/:type/:id.json
    const streamMatch = path.match(/^\/stream\/(movie|series)\/(.+)\.json$/);
    if (streamMatch) {
      return await handleStreamRequest({
        guest,
        type: streamMatch[1],
        itemId: decodeURIComponent(streamMatch[2]),
        env,
        origin,
        basePath,
        deps,
      });
    }

    // /play/okru/:videoId (Rugby24 -> OK.ru 206 Range proxy)
    const playOkRuMatch = path.match(/^\/play\/okru\/(\d{6,})(?:\/([^/]+))?$/);
    if (playOkRuMatch) {
      return await handleOkRuPlayRequest({ request, videoId: playOkRuMatch[1], fileName: playOkRuMatch[2] || "", deps });
    }

    // /play/library/:kind/:id/:fileId
    const playLibMatch = path.match(/^\/play\/library\/([a-z]+)\/([^/]+)\/([^/]+)$/i);
    if (playLibMatch) {
      return await handlePlayRequest({
        request,
        mode: "library",
        kind: decodeURIComponent(playLibMatch[1]),
        idOrToken: decodeURIComponent(playLibMatch[2]),
        fileId: decodeURIComponent(playLibMatch[3]),
        env,
        deps,
      });
    }

    // /play/archive/:archiveKey/:idEvent/:idx
    const playArchiveMatch = path.match(/^\/play\/archive\/([a-z-]+)\/([^/]+)\/(\d+)$/i);
    if (playArchiveMatch) {
      return await handlePlayRequest({
        request,
        mode: "archive",
        archiveKey: decodeURIComponent(playArchiveMatch[1]).toLowerCase(),
        idOrToken: decodeURIComponent(playArchiveMatch[2]),
        streamIndex: Number(playArchiveMatch[3]),
        env,
        deps,
      });
    }

    // /play/resolve/:kind/:token
    const playResolveMatch = path.match(/^\/play\/resolve\/([a-z]+)\/([^/]+)$/i);
    if (playResolveMatch) {
      return await handlePlayRequest({
        request,
        mode: "resolve",
        kind: decodeURIComponent(playResolveMatch[1]),
        idOrToken: decodeURIComponent(playResolveMatch[2]),
        env,
        deps,
      });
    }

    // /poster/archive/:archiveKey/:idEvent.png: pre-rendered rugby match card
    const archiveCardMatch = path.match(/^\/poster\/archive\/(rugby-(?:union|league))\/(.+)\.png$/i);
    if (archiveCardMatch) {
      return await handleMatchCardRequest({
        request,
        archiveKey: archiveCardMatch[1].toLowerCase(),
        idEvent: decodeURIComponent(archiveCardMatch[2]),
        env,
        deps,
      });
    }

    // /poster/archive/:archiveKey/:idEvent.svg
    const archivePosterMatch = path.match(/^\/poster\/archive\/([a-z-]+)\/(.+)\.svg$/i);
    if (archivePosterMatch) {
      return await handlePosterRequest({
        request,
        sportKey: archivePosterMatch[1].toLowerCase(),
        itemId: decodeURIComponent(archivePosterMatch[2]),
        isArchive: true,
        env,
        deps,
      });
    }

    // /poster/:sport/:id.svg
    const posterMatch = path.match(/^\/poster\/([a-z]+)\/(.+)\.svg$/i);
    if (posterMatch) {
      return await handlePosterRequest({
        request,
        sportKey: posterMatch[1].toLowerCase(),
        itemId: decodeURIComponent(posterMatch[2]),
        isArchive: false,
        env,
        deps,
      });
    }

    return textResponse("Not found", { status: 404 });
  } catch (error) {
    console.error("Worker request failed:", error);
    return jsonResponse({ error: "Internal addon error", message: error.message }, { status: 502 });
  }
}

export const RUGBY24_CRON = "15,45 * * * *";
export const RUGBY24_DAILY_CRON = "30 18 * * *"; // 5:30am Sydney (AEDT)

/**
 * Small, budgeted Rugby24 sync that runs inside the Worker (no Mac needed): new games from the last
 * few days get their OK.ru stream + TheSportsDB poster, and recent stand-ins are re-checked.
 * Kept small for Workers free-plan limits (50 subrequests, low CPU per run).
 */
export async function runRugby24WorkerSync(env, deps = {}, { days = 3, refreshDays = 3 } = {}) {
  const fetchImpl = deps.fetchImpl || fetch;
  const fetchText = async (url) => {
    const res = await fetchImpl(url, {
      headers: {
        "User-Agent": OKRU_USER_AGENT,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-GB,en;q=0.9",
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).hostname}`);
    return res.text();
  };
  const sportsDbClient = new SportsDbClient({
    apiKey: env.SPORTSDB_API_KEY || "123",
    apiBase: env.SPORTSDB_API_BASE,
    fetchImpl,
    // + room for the round lookups (games whose title has no round yet)
    maxSubrequests: days > 3 ? 16 + 8 : 10 + 4,
    minIntervalMs: deps.minIntervalMs ?? (env.SPORTSDB_API_KEY && env.SPORTSDB_API_KEY !== "123" ? 650 : 2200),
    enableWebsiteFallback: false,
  });
  try {
    const stats = await backfillFromRugby24({
      store: new KvBundleStore(env.SPORTSDB_CACHE),
      fetchText,
      sportsDbClient,
      days,
      refreshDays,
      maxPages: days > 3 ? 10 : 6,
      maxSportsDbLookups: days > 3 ? 6 : 3,
      maxRoundLookups: days > 3 ? 8 : 4,
      roundDays: refreshDays,
      flushEvery: 0,
      poolLeagueResults: false,
      maxLastmodAgeDays: days + 21,
      // New games show on the homepage straight away; the big sitemap lags and costs too much CPU here
      source: "listing",
      listingPages: days > 3 ? 4 : 2,
    });
    return { ok: true, ...stats };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

export async function handleScheduled(event, env, ctx, deps = {}) {
  if (event?.cron === RUGBY24_CRON || event?.cron === RUGBY24_DAILY_CRON) {
    const daily = event.cron === RUGBY24_DAILY_CRON;
    const stats = await runRugby24WorkerSync(env, deps, { days: daily ? 7 : 3, refreshDays: daily ? 7 : 3 });
    console.log("Scheduled Rugby24 sync:", JSON.stringify(stats));
    return stats;
  }
  return handleSportsDbSync(event, env, ctx, deps);
}

async function handleSportsDbSync(_event, env, _ctx, deps = {}) {
  const maxSubrequests = Math.max(Number(deps.maxSubrequests || env.SYNC_MAX_LOOKUPS_PER_RUN || 16), 4);
  const defaultInterval = deps.minIntervalMs !== undefined
    ? deps.minIntervalMs
    : Number(env.SPORTSDB_MIN_INTERVAL_MS ?? (env.SPORTSDB_API_KEY && env.SPORTSDB_API_KEY !== "123" ? 650 : 2200));
  const { replayClient, sportsDbClient, store } = createClients(env, {
    ...deps,
    maxSubrequests,
    minIntervalMs: defaultInterval,
  });

  const replayStats = replayClient
    ? await runScheduledSync({ replayClient, sportsDbClient, store })
    : null;
  const archiveStats = sportsDbClient.hasBudget(1)
    ? await syncArchiveCatalogs({ sportsDbClient, store })
    : null;

  const combined = {
    ...(replayStats || {}),
    archive: archiveStats,
  };
  console.log("Scheduled SportsDB sync complete:", JSON.stringify(combined));
  return combined;
}

export default {
  fetch(request, env, ctx) {
    return handleFetch(request, env, ctx);
  },
  scheduled(event, env, ctx) {
    return handleScheduled(event, env, ctx);
  },
};
