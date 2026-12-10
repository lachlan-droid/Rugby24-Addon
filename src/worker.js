import { SPORTS_CONFIG, displayCompetitionName } from "./sportsdb/aliases.js";
import { SportsDbClient } from "./sportsdb/client.js";
import { parseMatchItem, parseTeamSeriesItem } from "./sportsdb/parser.js";
import { KvBundleStore, shouldLookupEventRecord } from "./cache/store.js";
import { SportsReplayClient } from "./sports-replay/client.js";
import { buildMatchPosterSvg, fetchBadgeDataUri } from "./poster/svg.js";
import {
  buildManifest,
  buildMatchMeta,
  buildTeamSeriesMeta,
  buildTeamSeriesPreview,
  filterAndPaginateMetas,
  parseExtraSegment,
  resolveCatalogRoute,
  sportKeyFromTeamSeriesId,
} from "./stremio/mapper.js";
import {
  enrichUncachedMoviesInBackground,
  findTeamInBundle,
  runScheduledSync,
} from "./sync/scheduler.js";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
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

function createClients(env, { fetchImpl = fetch, cacheStorage = undefined, maxSubrequests = 8, minIntervalMs = 0 } = {}) {
  const catalogTtl = Math.max(Number(env.CATALOG_CACHE_TTL_SECONDS || 300), 30);
  const replayClient = new SportsReplayClient({
    manifestUrl: env.SPORTS_REPLAY_MANIFEST,
    fetchImpl,
    cacheStorage: cacheStorage === undefined ? (typeof caches !== "undefined" ? caches.default : null) : cacheStorage,
    edgeCacheTtlSeconds: catalogTtl,
  });
  const sportsDbClient = new SportsDbClient({
    apiKey: env.SPORTSDB_API_KEY || "123",
    apiBase: env.SPORTSDB_API_BASE,
    fetchImpl,
    maxSubrequests,
    minIntervalMs,
  });
  const store = new KvBundleStore(env.SPORTSDB_CACHE);
  return { replayClient, sportsDbClient, store };
}

async function handleCatalogRequest({ type, catalogId, extras, env, ctx, origin, basePath, deps }) {
  const route = resolveCatalogRoute(type, catalogId);
  if (!route) return jsonResponse({ metas: [] }, { status: 404 });

  const { replayClient, sportsDbClient, store } = createClients(env, {
    ...deps,
    maxSubrequests: 6,
  });
  const cfg = SPORTS_CONFIG[route.sportKey];
  const catalogTtl = Math.max(Number(env.CATALOG_CACHE_TTL_SECONDS || 300), 30);

  if (type === "movie") {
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

    // Opportunistically enrich up to 2 brand-new items in the background without delaying Nuvio TV
    const hasUncached = sourceItems.some((item) => item?.id && shouldLookupEventRecord(eventBundle[item.id]));
    if (hasUncached && ctx?.waitUntil) {
      ctx.waitUntil(
        enrichUncachedMoviesInBackground({
          sportKey: route.sportKey,
          sourceItems,
          sportsDbClient,
          store,
          maxItems: 2,
        }).catch((err) => console.warn(`Background enrichment error: ${err.message}`)),
      );
    }

    const metas = filterAndPaginateMetas(mapped, extras);
    return jsonResponse({ metas }, { cacheControl: `public, max-age=${catalogTtl}` });
  }

  if (type === "series" && cfg.sourceSeriesCatalog) {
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
  // Check cached bundles first (fast KV reads)
  for (const sportKey of Object.keys(SPORTS_CONFIG)) {
    const bundle = await store.getEventBundle(sportKey);
    if (bundle[itemId]) {
      const sourceItems = await replayClient.getMovieCatalog(SPORTS_CONFIG[sportKey].sourceMovieCatalog);
      const found = sourceItems.find((m) => m.id === itemId);
      if (found) return { sportKey, sourceItem: found, cachedRecord: bundle[itemId] };
    }
  }

  // Not yet in KV — search live Sports Replay catalogs
  for (const sportKey of Object.keys(SPORTS_CONFIG)) {
    try {
      const sourceItems = await replayClient.getMovieCatalog(SPORTS_CONFIG[sportKey].sourceMovieCatalog);
      const found = sourceItems.find((m) => m.id === itemId);
      if (found) {
        const bundle = await store.getEventBundle(sportKey);
        return { sportKey, sourceItem: found, cachedRecord: bundle[itemId] || null };
      }
    } catch {
      // Continue searching other catalogs
    }
  }

  // Fallback to Sports Replay's direct meta endpoint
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
  const { replayClient, sportsDbClient, store } = createClients(env, {
    ...deps,
    maxSubrequests: 6,
  });
  const metaTtl = Math.max(Number(env.META_CACHE_TTL_SECONDS || 900), 60);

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

  if (type === "series" && itemId.startsWith("team.")) {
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

async function handlePosterRequest({ request, sportKey, itemId, env, deps }) {
  if (!SPORTS_CONFIG[sportKey]) return textResponse("Unknown sport", { status: 404 });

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
  const [eventBundle, teamBundle] = await Promise.all([
    store.getEventBundle(sportKey),
    store.getTeamBundle(sportKey),
  ]);
  const event = eventBundle[itemId]?.event || null;

  let sourceItem = null;
  if (!event) {
    try {
      const catalog = await replayClient.getMovieCatalog(SPORTS_CONFIG[sportKey].sourceMovieCatalog);
      sourceItem = catalog.find((m) => m.id === itemId) || null;
    } catch {
      sourceItem = null;
    }
  }

  const parsed = parseMatchItem(sourceItem || { id: itemId, name: event?.strEvent || "" }, sportKey);
  const homeTeam = event?.strHomeTeam || parsed.homeTeam;
  const awayTeam = event?.strAwayTeam || parsed.awayTeam;
  const competition = displayCompetitionName(sportKey, event?.strLeague, sourceItem?.name || event?.strEvent || "");
  const date = event?.dateEvent || parsed.date || "";

  const homeBadgeUrl = event?.strHomeTeamBadge || findTeamInBundle(teamBundle, homeTeam, sportKey)?.strBadge || "";
  const awayBadgeUrl = event?.strAwayTeamBadge || findTeamInBundle(teamBundle, awayTeam, sportKey)?.strBadge || "";
  const leagueBadgeUrl = event?.strLeagueBadge || "";

  const fetchImpl = deps.fetchImpl || fetch;
  const [homeBadgeDataUri, awayBadgeDataUri, leagueBadgeDataUri] = await Promise.all([
    fetchBadgeDataUri(homeBadgeUrl, fetchImpl),
    fetchBadgeDataUri(awayBadgeUrl, fetchImpl),
    !homeTeam || !awayTeam ? fetchBadgeDataUri(leagueBadgeUrl, fetchImpl) : Promise.resolve(""),
  ]);

  const svg = buildMatchPosterSvg({
    sportKey,
    competition,
    homeTeam,
    awayTeam,
    title: event?.strEvent || parsed.cleanTitle,
    date,
    round: event?.intRound || "",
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

async function handleHealthRequest(env) {
  const store = new KvBundleStore(env.SPORTSDB_CACHE);
  const summary = {
    ok: true,
    configured: Boolean(env.SPORTS_REPLAY_MANIFEST),
    usingCustomSportsDbKey: Boolean(env.SPORTSDB_API_KEY && env.SPORTSDB_API_KEY !== "123"),
    sports: {},
  };

  for (const sportKey of Object.keys(SPORTS_CONFIG)) {
    const events = await store.getEventBundle(sportKey);
    const teams = await store.getTeamBundle(sportKey);
    const eventVals = Object.values(events);
    const teamVals = Object.values(teams);
    summary.sports[sportKey] = {
      cachedEvents: eventVals.length,
      matchedEvents: eventVals.filter((r) => r?.status === "matched").length,
      eventsWithThumb: eventVals.filter((r) => r?.event?.strThumb).length,
      cachedTeams: teamVals.length,
      matchedTeams: teamVals.filter((r) => r?.status === "matched").length,
    };
  }
  return jsonResponse(summary, { cacheControl: "no-store" });
}

export async function handleFetch(request, env, ctx, deps = {}) {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    return textResponse("Method not allowed", { status: 405 });
  }

  const url = new URL(request.url);
  const stripped = stripTokenPrefix(url.pathname, env.ADDON_TOKEN);
  if (!stripped) return textResponse("Not found", { status: 404 });

  const { basePath, path } = stripped;
  const origin = url.origin;

  try {
    if (path === "/" || path === "/manifest.json") {
      return jsonResponse(buildManifest(), { cacheControl: "public, max-age=3600" });
    }

    if (path === "/health") {
      return await handleHealthRequest(env);
    }

    if (!env.SPORTS_REPLAY_MANIFEST) {
      return jsonResponse(
        { error: "SPORTS_REPLAY_MANIFEST secret is not configured on this Worker." },
        { status: 503 },
      );
    }

    // /catalog/:type/:id.json or /catalog/:type/:id/:extra.json
    const catalogMatch = path.match(/^\/catalog\/(movie|series)\/([^/]+?)(?:\/([^/]+))?\.json$/);
    if (catalogMatch) {
      return await handleCatalogRequest({
        type: catalogMatch[1],
        catalogId: decodeURIComponent(catalogMatch[2]),
        extras: parseExtraSegment(catalogMatch[3] ? decodeURIComponent(catalogMatch[3]) : ""),
        env,
        ctx,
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

    // /poster/:sport/:id.svg
    const posterMatch = path.match(/^\/poster\/([a-z]+)\/(.+)\.svg$/i);
    if (posterMatch) {
      return await handlePosterRequest({
        request,
        sportKey: posterMatch[1].toLowerCase(),
        itemId: decodeURIComponent(posterMatch[2]),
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

export async function handleScheduled(_event, env, _ctx, deps = {}) {
  if (!env.SPORTS_REPLAY_MANIFEST) {
    console.warn("Skipping scheduled sync: SPORTS_REPLAY_MANIFEST is not configured.");
    return null;
  }
  const maxSubrequests = Math.max(Number(env.SYNC_MAX_LOOKUPS_PER_RUN || 16), 4);
  const defaultInterval = deps.minIntervalMs !== undefined
    ? deps.minIntervalMs
    : Number(env.SPORTSDB_MIN_INTERVAL_MS ?? (env.SPORTSDB_API_KEY && env.SPORTSDB_API_KEY !== "123" ? 650 : 2200));
  const { replayClient, sportsDbClient, store } = createClients(env, {
    ...deps,
    maxSubrequests,
    minIntervalMs: defaultInterval,
  });
  const stats = await runScheduledSync({ replayClient, sportsDbClient, store });
  console.log("Scheduled SportsDB sync complete:", JSON.stringify(stats));
  return stats;
}

export default {
  fetch(request, env, ctx) {
    return handleFetch(request, env, ctx);
  },
  scheduled(event, env, ctx) {
    return handleScheduled(event, env, ctx);
  },
};
