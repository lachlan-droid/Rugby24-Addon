import test from "node:test";
import assert from "node:assert/strict";
import { handleFetch, handleScheduled } from "../src/worker.js";

function createMockKv() {
  const map = new Map();
  let puts = 0;
  return {
    get: async (key, type) => {
      const val = map.get(key);
      if (val === undefined) return null;
      return type === "json" ? JSON.parse(val) : val;
    },
    put: async (key, value) => {
      puts += 1;
      map.set(key, value);
    },
    get puts() {
      return puts;
    },
    dump: () => Object.fromEntries([...map.entries()].map(([k, v]) => [k, JSON.parse(v)])),
  };
}

function createMockFetch() {
  return async (url) => {
    const href = String(url);
    if (href.includes("/catalog/movie/rugby.json")) {
      return new Response(JSON.stringify({
        metas: [
          {
            id: "sports-replay:sale123",
            type: "movie",
            name: "Sale Sharks v Exeter Chiefs Gallagher Premiership Download Live Union League",
            releaseInfo: "2026-12-06",
            runtime: "2h",
            genre: ["Rugby", "NRL"],
          },
          {
            id: "sports-replay:premcup1",
            type: "movie",
            name: "Bristol Bears v Bath Premiership Cup Download",
            releaseInfo: "2026-11-20",
            runtime: "2h",
            genre: ["Rugby", "NRL"],
          },
        ],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (href.includes("/catalog/series/rugby_teams.json")) {
      return new Response(JSON.stringify({
        metas: [{ id: "team.rugby.sale-sharks", type: "series", name: "Sale Sharks", poster: "" }],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (href.includes("/meta/series/team.rugby.sale-sharks.json")) {
      return new Response(JSON.stringify({
        meta: {
          id: "team.rugby.sale-sharks",
          type: "series",
          name: "Sale Sharks",
          videos: [
            {
              id: "team.rugby.sale-sharks:2026:1",
              title: "Sale Sharks vs Exeter Chiefs",
              season: 2026,
              episode: 1,
              released: "2026-12-06T00:00:00.000Z",
              overview: "Sale Sharks v Exeter Chiefs\nRugby Torrent Free Download",
            },
          ],
        },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (href.includes("/catalog/")) {
      return new Response(JSON.stringify({ metas: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (href.includes("searchevents.php") && href.includes("Sale_Sharks_vs_Exeter_Chiefs")) {
      return new Response(JSON.stringify({
        event: [
          {
            idEvent: "2553411",
            strEvent: "Sale Sharks vs Exeter Chiefs",
            strSport: "Rugby",
            strLeague: "English Prem Rugby",
            idLeague: "4414",
            strSeason: "2026-2027",
            intRound: "6",
            dateEvent: "2026-12-06",
            strVenue: "CorpAcq Stadium",
            strHomeTeam: "Sale Sharks",
            strAwayTeam: "Exeter Chiefs",
            idHomeTeam: "134001",
            idAwayTeam: "134002",
            strThumb: "https://r2.thesportsdb.com/images/media/event/thumb/sale.jpg",
            strLeagueBadge: "https://r2.thesportsdb.com/images/media/league/badge/prem.png",
            strHomeTeamBadge: "https://r2.thesportsdb.com/images/media/team/badge/sale.png",
            strAwayTeamBadge: "https://r2.thesportsdb.com/images/media/team/badge/exeter.png",
          },
        ],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (href.includes("searchevents.php") && href.includes("Bristol_Bears_vs_Bath")) {
      return new Response(JSON.stringify({
        event: [
          {
            idEvent: "2611710",
            strEvent: "Bristol Bears vs Bath Rugby",
            strSport: "Rugby",
            strLeague: "English Prem Rugby Cup",
            dateEvent: "2026-11-20",
            strHomeTeam: "Bristol Bears",
            strAwayTeam: "Bath Rugby",
            strThumb: "",
            strHomeTeamBadge: "https://r2.thesportsdb.com/images/media/team/badge/bristol.png",
            strAwayTeamBadge: "https://r2.thesportsdb.com/images/media/team/badge/bath.png",
          },
        ],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (href.includes("lookupteam.php?id=134001")) {
      return new Response(JSON.stringify({
        teams: [
          {
            idTeam: "134001",
            strTeam: "Sale Sharks",
            strSport: "Rugby",
            strLeague: "English Prem Rugby",
            strStadium: "CorpAcq Stadium",
            strBadge: "https://r2.thesportsdb.com/images/media/team/badge/sale.png",
            strFanart1: "https://r2.thesportsdb.com/images/media/team/fanart/sale.jpg",
          },
        ],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (href.includes("r2.thesportsdb.com")) {
      return new Response(new Uint8Array([137, 80, 78, 71]), {
        status: 200,
        headers: { "Content-Type": "image/png" },
      });
    }
    return new Response(JSON.stringify({ event: null, events: null }), { status: 200 });
  };
}

test("end-to-end scheduled sync + token-gated Nuvio TV catalog, meta, series, and SVG poster routes", async () => {
  const kv = createMockKv();
  const env = {
    SPORTS_REPLAY_MANIFEST: "https://sports-replay.example/stremio/secret/manifest.json",
    ADDON_TOKEN: "my-private-token",
    SPORTSDB_API_KEY: "123",
    SPORTSDB_CACHE: kv,
  };
  const deps = { fetchImpl: createMockFetch(), cacheStorage: null, minIntervalMs: 0 };

  // 1. Run scheduled sync -> populates KV bundles and harvests teams
  const syncStats = await handleScheduled({}, env, {}, deps);
  assert.equal(syncStats.matchedMovies, 2);
  assert.ok(kv.puts <= 4, `Expected bundled KV writes <= 4, got ${kv.puts}`);

  // Second run finishes remaining archive league seasons; third run does ZERO KV writes
  const secondSync = await handleScheduled({}, env, {}, deps);
  assert.equal(secondSync.enrichedMovies, 0);
  const putsBeforeThird = kv.puts;
  const thirdSync = await handleScheduled({}, env, {}, deps);
  assert.equal(thirdSync.enrichedMovies, 0);
  assert.equal(thirdSync.archive.leagueSeasonsFetched, 0);
  assert.equal(kv.puts, putsBeforeThird);

  // 2. Requests without ADDON_TOKEN return 404
  const unauth = await handleFetch(new Request("https://addon.workers.dev/manifest.json"), env, {}, deps);
  assert.equal(unauth.status, 404);

  // 3. Manifest with token
  const manifestRes = await handleFetch(new Request("https://addon.workers.dev/my-private-token/manifest.json"), env, {}, deps);
  assert.equal(manifestRes.status, 200);
  assert.equal(manifestRes.headers.get("Access-Control-Allow-Origin"), "*");
  const manifest = await manifestRes.json();
  assert.equal(manifest.id, "com.sportsdb.replay.companion");

  // 4. Rugby catalog (includes search support and SVG fallback URL for missing thumb)
  const catRes = await handleFetch(
    new Request("https://addon.workers.dev/my-private-token/catalog/movie/sportsdb-rugby.json"),
    env,
    {},
    deps,
  );
  assert.equal(catRes.status, 200);
  assert.match(catRes.headers.get("Cache-Control"), /max-age=300/);
  const catJson = await catRes.json();
  assert.equal(catJson.metas.length, 2);
  assert.equal(catJson.metas[0].name, "Sale Sharks vs Exeter Chiefs");
  assert.equal(catJson.metas[0].poster, "https://r2.thesportsdb.com/images/media/event/thumb/sale.jpg");
  assert.equal(catJson.metas[1].poster, "https://addon.workers.dev/my-private-token/poster/rugby/sports-replay%3Apremcup1.svg");

  // 5. URL-encoded meta route (`sports-replay%3Asale123.json` as Nuvio TV sends it!)
  const metaRes = await handleFetch(
    new Request("https://addon.workers.dev/my-private-token/meta/movie/sports-replay%3Asale123.json"),
    env,
    {},
    deps,
  );
  assert.equal(metaRes.status, 200);
  const metaJson = await metaRes.json();
  assert.equal(metaJson.meta.id, "sports-replay:sale123");
  assert.equal(metaJson.meta.logo, "https://r2.thesportsdb.com/images/media/league/badge/prem.png");
  assert.deepEqual(metaJson.meta.genres, ["Rugby", "English Prem Rugby"]);

  // 6. Team series meta preserves episode ID and enriches episode thumbnail & overview
  const seriesRes = await handleFetch(
    new Request("https://addon.workers.dev/my-private-token/meta/series/team.rugby.sale-sharks.json"),
    env,
    {},
    deps,
  );
  assert.equal(seriesRes.status, 200);
  const seriesJson = await seriesRes.json();
  assert.equal(seriesJson.meta.posterShape, "square");
  assert.equal(seriesJson.meta.videos[0].id, "team.rugby.sale-sharks:2026:1");
  assert.equal(seriesJson.meta.videos[0].thumbnail, "https://r2.thesportsdb.com/images/media/event/thumb/sale.jpg");

  // 7. Generated SVG fallback poster endpoint
  const posterRes = await handleFetch(
    new Request("https://addon.workers.dev/my-private-token/poster/rugby/sports-replay%3Apremcup1.svg"),
    env,
    {},
    deps,
  );
  assert.equal(posterRes.status, 200);
  assert.equal(posterRes.headers.get("Content-Type"), "image/svg+xml; charset=utf-8");
  const svg = await posterRes.text();
  assert.match(svg, /ENGLISH PREM RUGBY CUP/);
  assert.match(svg, /data:image\/png;base64,iVBORw==/);

  // 8. Health endpoint
  const healthRes = await handleFetch(new Request("https://addon.workers.dev/my-private-token/health"), env, {}, deps);
  const health = await healthRes.json();
  assert.equal(health.ok, true);
  assert.equal(health.sportsReplayCache.rugby.matchedEvents, 2);
});

test("12m archive catalog + TorBox stream & server-side /play 302 redirect keep TORBOX_API_KEY hidden", async () => {
  const kv = createMockKv();
  await kv.put(
    "archive:ufc",
    JSON.stringify({
      "2389037": {
        status: "matched",
        schemaVersion: 1,
        checkedAt: "2026-12-09T00:00:00.000Z",
        event: {
          idEvent: "2389037",
          strEvent: "UFC 325 Volkanovski vs Lopes 2",
          strSport: "Fighting",
          strLeague: "UFC",
          dateEvent: "2026-01-31",
          strThumb: "https://r2.thesportsdb.com/images/media/event/thumb/ufc325.jpg",
          strVideo: "https://www.youtube.com/watch?v=abcdefghijk",
        },
      },
    }),
  );

  const env = {
    ADDON_TOKEN: "tok",
    TORBOX_API_KEY: "super-secret-tb-key",
    SPORTSDB_API_KEY: "123",
    SPORTSDB_CACHE: kv,
  };
  const deps = {
    cacheStorage: null,
    minIntervalMs: 0,
    fetchImpl: async (url) => {
      const href = String(url);
      if (href.includes("api.torbox.app/v1/api/user/me")) {
        return new Response(JSON.stringify({ success: true, data: { plan: 3, is_subscribed: true } }), { status: 200 });
      }
      if (href.includes("api.torbox.app/v1/api/downloads/search")) {
        return new Response(JSON.stringify({
          success: true,
          data: [
            {
              id: 501,
              download_type: "torrent",
              name: "UFC.325.Volkanovski.vs.Lopes.2.1080p.mkv",
              files: [{ id: 9, short_name: "UFC.325.Volkanovski.vs.Lopes.2.1080p.mkv", size: 3_000_000_000 }],
            },
          ],
        }), { status: 200 });
      }
      if (href.includes("search-api.torbox.app")) {
        return new Response("<rss><channel></channel></rss>", { status: 200 });
      }
      if (href.includes("torrents/requestdl")) {
        assert.match(href, /token=super-secret-tb-key/);
        assert.match(href, /torrent_id=501/);
        assert.match(href, /file_id=9/);
        return new Response(JSON.stringify({ success: true, data: "https://cdn.torbox.app/direct/ufc325.mkv" }), { status: 200 });
      }
      return new Response(JSON.stringify({ success: true, data: [] }), { status: 200 });
    },
  };

  // Archive UFC catalog
  const catRes = await handleFetch(new Request("https://addon.workers.dev/tok/catalog/movie/archive-ufc.json"), env, {}, deps);
  assert.equal(catRes.status, 200);
  const cat = await catRes.json();
  assert.equal(cat.metas.length, 1);
  assert.equal(cat.metas[0].id, "sportsdb:2389037");
  assert.equal(cat.metas[0].trailers[0].source, "abcdefghijk");

  // Stream resolution for sportsdb:2389037
  const streamRes = await handleFetch(new Request("https://addon.workers.dev/tok/stream/movie/sportsdb%3A2389037.json"), env, {}, deps);
  assert.equal(streamRes.status, 200);
  const { streams } = await streamRes.json();
  assert.equal(streams.length, 2); // My TorBox + YouTube highlights
  assert.match(streams[0].url, /\/tok\/play\/library\/torrents\/501\/9$/);
  assert.doesNotMatch(streams[0].url, /super-secret-tb-key/);

  // /play 302 redirect to TorBox CDN
  const playRes = await handleFetch(new Request(streams[0].url), env, {}, deps);
  assert.equal(playRes.status, 302);
  assert.equal(playRes.headers.get("Location"), "https://cdn.torbox.app/direct/ufc325.mkv");
});

test("scheduled sync does not cache items as unmatched when SportsDB returns 429", async () => {
  const kv = createMockKv();
  const env = {
    SPORTS_REPLAY_MANIFEST: "https://sports-replay.example/stremio/secret/manifest.json",
    SPORTSDB_API_KEY: "123",
    SPORTSDB_CACHE: kv,
  };
  const stats = await handleScheduled(
    {},
    env,
    {},
    {
      cacheStorage: null,
      minIntervalMs: 0,
      fetchImpl: async (url) => {
        if (String(url).includes("/catalog/movie/rugby.json")) {
          return new Response(JSON.stringify({
            metas: [{ id: "sports-replay:x1", type: "movie", name: "Sale Sharks v Exeter Chiefs", releaseInfo: "2026-12-06" }],
          }), { status: 200, headers: { "Content-Type": "application/json" } });
        }
        if (String(url).includes("/catalog/")) {
          return new Response(JSON.stringify({ metas: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
        }
        return new Response("Too Many Requests", { status: 429 });
      },
    },
  );

  assert.equal(stats.rateLimited, true);
  assert.equal(stats.enrichedMovies, 0);
  assert.equal(kv.puts, 0);
  assert.deepEqual(kv.dump(), {});
});
