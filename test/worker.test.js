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

test("pre-indexed NZBFinder archive streams serve /play/archive URLs with zero key leakage and redirect via TorBox Usenet", async () => {
  const kv = createMockKv();
  await kv.put(
    "archive:nfl",
    JSON.stringify({
      "nzb-nfl-cowboys-seahawks-2026-12-08": {
        status: "matched",
        schemaVersion: 1,
        checkedAt: "2026-12-09T00:00:00.000Z",
        event: {
          idEvent: "nzb-nfl-cowboys-seahawks-2026-12-08",
          strEvent: "Dallas Cowboys vs Seattle Seahawks",
          strSport: "American Football",
          strLeague: "NFL",
          dateEvent: "2026-12-08",
          strHomeTeam: "Dallas Cowboys",
          strAwayTeam: "Seattle Seahawks",
        },
        streams: [
          {
            title: "NFL.2026.12.08.Dallas.Cowboys.vs.Seattle.Seahawks.1080p.WEB.h264-BILLIE",
            url: "https://nzbfinder.ws/getnzb/nfl123.nzb",
            size: 6_200_000_000,
            sizeLabel: "5.8 GB",
            sourceName: "NZBFinder",
            replayType: "full",
            quality: "1080p",
            fps: "",
            broadcaster: "",
          },
          {
            title: "NFL_2026_W13_Cowboys_vs_Seahawks_Condensed_07_12_1080pEN30fps_ESPN_MNF",
            url: "https://nzbfinder.ws/getnzb/nfl123c.nzb",
            size: 1_800_000_000,
            sizeLabel: "1.7 GB",
            sourceName: "NZBFinder",
            replayType: "condensed",
            quality: "1080p",
            fps: "",
            broadcaster: "ESPN",
          },
        ],
      },
      "unplayable-stub": {
        status: "matched",
        schemaVersion: 1,
        checkedAt: "2026-12-09T00:00:00.000Z",
        event: {
          idEvent: "unplayable-stub",
          strEvent: "No Streams Game",
          strSport: "American Football",
          strLeague: "NFL",
          dateEvent: "2026-12-09",
        },
      },
    }),
  );

  const env = {
    ADDON_TOKEN: "tok",
    TORBOX_API_KEY: "secret-tb-pro",
    CUSTOM_INDEXERS_JSON: JSON.stringify([
      { name: "NZBFinder", url: "https://nzbfinder.ws/api", apiKey: "secret-nzb-key", kind: "newznab" },
    ]),
    SPORTSDB_CACHE: kv,
  };

  let createdNzbLink = "";
  const deps = {
    cacheStorage: null,
    minIntervalMs: 0,
    pollDelayMs: 0,
    fetchImpl: async (url, init) => {
      const href = String(url);
      if (href.includes("downloads/search")) {
        return new Response(JSON.stringify({ success: true, data: [] }), { status: 200 });
      }
      if (href.includes("downloads/mylist")) {
        return new Response(JSON.stringify({ success: true, data: [] }), { status: 200 });
      }
      if (href.includes("usenet/createusenetdownload")) {
        createdNzbLink = init.body.get("link");
        return new Response(JSON.stringify({ success: true, data: { usenetdownload_id: 888 } }), { status: 200 });
      }
      if (href.includes("usenet/mylist")) {
        return new Response(JSON.stringify({
          success: true,
          data: {
            id: 888,
            download_present: true,
            files: [{ id: 12, short_name: "NFL.2026.12.08.Cowboys.vs.Seahawks.1080p.mkv", size: 6_200_000_000 }],
          },
        }), { status: 200 });
      }
      if (href.includes("usenet/requestdl")) {
        return new Response(JSON.stringify({ success: true, data: "https://cdn.torbox.app/usenet/nfl123.mkv" }), { status: 200 });
      }
      return new Response(JSON.stringify({ success: true, data: {} }), { status: 200 });
    },
  };

  // 1-2. NFL and Condensed & Highlights rows are no longer listed or served
  const catRes = await handleFetch(new Request("https://addon.workers.dev/tok/catalog/movie/archive-nfl.json"), env, {}, deps);
  assert.equal(catRes.status, 404);
  const condRes = await handleFetch(new Request("https://addon.workers.dev/tok/catalog/movie/archive-condensed.json"), env, {}, deps);
  assert.equal(condRes.status, 404);

  // 3. /stream emits /play/archive/... URLs with zero secrets exposed
  const streamRes = await handleFetch(
    new Request("https://addon.workers.dev/tok/stream/movie/sportsdb%3Anzb-nfl-cowboys-seahawks-2026-12-08.json"),
    env,
    {},
    deps,
  );
  const { streams } = await streamRes.json();
  assert.equal(streams.length, 1); // single best link per match
  assert.equal(streams[0].url, "https://addon.workers.dev/tok/play/archive/nfl/nzb-nfl-cowboys-seahawks-2026-12-08/0");
  assert.doesNotMatch(JSON.stringify(streams), /secret-tb-pro|secret-nzb-key/);

  // 4. /play/archive attaches NZBFinder API key server-side and redirects 302 to TorBox CDN
  const playRes = await handleFetch(new Request(streams[0].url), env, {}, deps);
  assert.equal(playRes.status, 302);
  assert.equal(playRes.headers.get("Location"), "https://cdn.torbox.app/usenet/nfl123.mkv");
  assert.equal(createdNzbLink, "https://nzbfinder.ws/getnzb/nfl123.nzb?apikey=secret-nzb-key");

  // 5. /health reports playable count
  const healthRes = await handleFetch(new Request("https://addon.workers.dev/tok/health"), env, {}, deps);
  const health = await healthRes.json();
  assert.equal(health.archive12m.nfl, undefined); // NFL no longer listed
  assert.ok(health.archive12m["rugby-union"]);
});


function okRuEmbedHtml(videos) {
  const metadata = JSON.stringify({ movie: { title: "Chiefs v Crusaders", duration: 6400 }, videos });
  const escaped = JSON.stringify({ flashvars: { metadata } }).replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  return `<div data-module="OKVideo" data-options="${escaped}"></div>`;
}

test("Rugby24 OK.ru streams emit 1 instant /play/okru link and proxy 206 Range responses", async () => {
  const kv = createMockKv();
  await kv.put(
    "archive:rugby-union",
    JSON.stringify({
      "2400001": {
        status: "matched",
        schemaVersion: 1,
        checkedAt: "2026-12-09T00:00:00.000Z",
        event: {
          idEvent: "2400001",
          strEvent: "Chiefs vs Crusaders",
          strSport: "Rugby",
          strLeague: "Super Rugby",
          dateEvent: "2026-06-12",
          strHomeTeam: "Chiefs",
          strAwayTeam: "Crusaders",
          strThumb: "https://r2.thesportsdb.com/images/media/event/thumb/chiefs.jpg",
          strVideo: "https://www.youtube.com/watch?v=abcdefghijk",
        },
        streams: [
          { kind: "okru", videoId: "14613193362132", title: "Chiefs vs Crusaders • Super Rugby • 2026-06-12", sourceName: "Rugby24 (OK.ru)", replayType: "full", quality: "1080p" },
          { title: "Super.Rugby.2026.Chiefs.v.Crusaders.1080p", url: "https://nzbfinder.ws/getnzb/abc.nzb", replayType: "full", quality: "1080p" },
        ],
      },
      "2400002": {
        status: "matched",
        schemaVersion: 1,
        event: { idEvent: "2400002", strEvent: "Blues vs Brumbies", strLeague: "Super Rugby", dateEvent: "2026-06-20" },
        streams: [{ title: "Super.Rugby.Blues.v.Brumbies.1080p", url: "https://nzbfinder.ws/getnzb/def.nzb" }],
      },
    }),
  );
  const env = { ADDON_TOKEN: "tok", TORBOX_API_KEY: "tb-secret", SPORTSDB_CACHE: kv };

  let embedFetches = 0;
  let cdnCalls = [];
  let expireFirst = true;
  const deps = {
    cacheStorage: null,
    minIntervalMs: 0,
    fetchImpl: async (url, init = {}) => {
      const href = String(url);
      if (href.startsWith("https://ok.ru/videoembed/14613193362132")) {
        embedFetches += 1;
        return new Response(okRuEmbedHtml([
          { name: "hd", url: `https://vd1.okcdn.ru/?id=1&type=3&sig=${embedFetches}` },
          { name: "full", url: `https://vd1.okcdn.ru/?id=1&type=5&sig=${embedFetches}` },
        ]), { status: 200 });
      }
      if (href.startsWith("https://vd1.okcdn.ru/")) {
        cdnCalls.push({ href, method: init.method, range: init.headers?.Range, ua: init.headers?.["User-Agent"] });
        if (expireFirst && href.includes("sig=1")) {
          return new Response("expired", { status: 403 });
        }
        return new Response(init.method === "HEAD" ? null : new Uint8Array(1024), {
          status: 206,
          headers: {
            "Content-Type": "video/mp4",
            "Content-Range": "bytes 0-1023/1500000000",
            "Content-Length": "1024",
          },
        });
      }
      throw new Error(`TorBox should not be called for OK.ru matches: ${href}`);
    },
  };

  // Manifest: only the kept rows, and genres list every league present
  const manifest = await (await handleFetch(new Request("https://addon.workers.dev/tok/manifest.json"), env, {}, deps)).json();
  const ids = manifest.catalogs.map((c) => c.id);
  for (const gone of ["archive-nba", "archive-nfl", "archive-cricket", "archive-condensed", "torbox-library"]) {
    assert.ok(!ids.includes(gone), gone);
  }
  const unionGenres = manifest.catalogs.find((c) => c.id === "archive-rugby-union").extra.find((e) => e.name === "genre").options;
  assert.ok(unionGenres.includes("Super Rugby") && unionGenres.includes("Top 14") && unionGenres.includes("Internationals"));

  // Genre filter uses the friendly league name
  const genreRes = await handleFetch(new Request("https://addon.workers.dev/tok/catalog/movie/archive-rugby-union/genre=Super%20Rugby.json"), env, {}, deps);
  assert.equal((await genreRes.json()).metas.length, 1);

  // Catalog: rugby lists only games with a Rugby24 stream (the Usenet-only Blues v Brumbies is hidden)
  const catRes = await handleFetch(new Request("https://addon.workers.dev/tok/catalog/movie/archive-rugby-union.json"), env, {}, deps);
  const cat = await catRes.json();
  assert.deepEqual(cat.metas.map((m) => m.id), ["sportsdb:2400001"]);
  assert.equal(cat.metas[0].poster, "https://r2.thesportsdb.com/images/media/event/thumb/chiefs.jpg");

  const streamRes = await handleFetch(new Request("https://addon.workers.dev/tok/stream/movie/sportsdb%3A2400001.json"), env, {}, deps);
  const { streams } = await streamRes.json();
  const playable = streams.filter((s) => s.url);
  assert.equal(playable.length, 1);
  assert.equal(playable[0].url, "https://addon.workers.dev/tok/play/okru/14613193362132/Super%20Rugby%20-%20Chiefs%20vs%20Crusaders.mp4");
  assert.equal(playable[0].behaviorHints.filename, "Super Rugby - Chiefs vs Crusaders.mp4");
  assert.match(playable[0].name, /Instant HD/);

  // First CDN call gets 403 (stale signature) -> re-resolve once -> 206 with full 1080p
  const playRes = await handleFetch(
    new Request(playable[0].url, { headers: { Range: "bytes=0-1023" } }),
    env,
    {},
    deps,
  );
  assert.equal(playRes.status, 206);
  assert.equal(playRes.headers.get("Content-Type"), "video/mp4");
  assert.equal(playRes.headers.get("Content-Range"), "bytes 0-1023/1500000000");
  assert.equal(playRes.headers.get("Accept-Ranges"), "bytes");
  assert.equal(playRes.headers.get("Content-Disposition"), 'inline; filename="Super Rugby - Chiefs vs Crusaders.mp4"');
  assert.equal(playRes.headers.get("Access-Control-Allow-Origin"), "*");
  assert.equal((await playRes.arrayBuffer()).byteLength, 1024);
  assert.equal(embedFetches, 2);
  assert.equal(cdnCalls.length, 2);
  assert.match(cdnCalls[1].href, /type=5/);
  assert.equal(cdnCalls[1].range, "bytes=0-1023");
  assert.match(cdnCalls[1].ua, /Mozilla/);

  // Seeking reuses the cached signed URL (no new ok.ru/videoembed fetch); HEAD has no body
  const headRes = await handleFetch(
    new Request(playable[0].url, { method: "HEAD", headers: { Range: "bytes=500000-" } }),
    env,
    {},
    deps,
  );
  assert.equal(headRes.status, 206);
  assert.equal(headRes.body, null);
  assert.equal(embedFetches, 2);
  assert.equal(cdnCalls[2].method, "HEAD");

  // Non-numeric ids never reach the proxy
  const bad = await handleFetch(new Request("https://addon.workers.dev/tok/play/okru/abc"), env, {}, deps);
  assert.equal(bad.status, 404);
});

test("guest links only expose rugby rows with instant OK.ru streams, never TorBox or admin pages", async () => {
  const kv = createMockKv();
  await kv.put("archive:rugby-union", JSON.stringify({
    "2400001": {
      status: "matched", schemaVersion: 1,
      event: { idEvent: "2400001", strEvent: "Chiefs vs Crusaders", strLeague: "Super Rugby", dateEvent: "2026-06-12", strHomeTeam: "Chiefs", strAwayTeam: "Crusaders" },
      streams: [
        { kind: "okru", videoId: "14613193362132", title: "Chiefs vs Crusaders", replayType: "full", quality: "1080p" },
        { title: "Super.Rugby.Chiefs.v.Crusaders.1080p", url: "https://nzbfinder.ws/getnzb/abc.nzb" },
      ],
    },
    "2400002": {
      status: "matched", schemaVersion: 1,
      event: { idEvent: "2400002", strEvent: "Blues vs Brumbies", strLeague: "Super Rugby", dateEvent: "2026-06-20" },
      streams: [{ title: "Super.Rugby.Blues.v.Brumbies.1080p", url: "https://nzbfinder.ws/getnzb/def.nzb" }],
    },
  }));
  const env = { ADDON_TOKEN: "owner", GUEST_TOKENS: "mate1, mate2", TORBOX_API_KEY: "tb-secret", SPORTSDB_CACHE: kv };
  const deps = {
    cacheStorage: null,
    fetchImpl: async (url) => {
      throw new Error(`no external calls expected for guests: ${url}`);
    },
  };
  const get = (p) => handleFetch(new Request(`https://addon.workers.dev${p}`), env, {}, deps);

  const manifest = await (await get("/mate2/manifest.json")).json();
  assert.deepEqual(manifest.catalogs.map((c) => c.id), ["archive-rugby-union", "archive-rugby-league"]);
  assert.equal(manifest.name, "Rugby Replays (Instant)");
  assert.doesNotMatch(JSON.stringify(manifest), /torbox/i);

  const cat = await (await get("/mate1/catalog/movie/archive-rugby-union.json")).json();
  assert.deepEqual(cat.metas.map((m) => m.id), ["sportsdb:2400001"]);

  const { streams } = await (await get("/mate1/stream/movie/sportsdb%3A2400001.json")).json();
  assert.equal(streams.length, 1);
  assert.equal(streams[0].url, "https://addon.workers.dev/mate1/play/okru/14613193362132/Super%20Rugby%20-%20Chiefs%20vs%20Crusaders.mp4");

  for (const p of ["/mate1/health", "/mate1/sync", "/mate1/catalog/movie/archive-ufc.json", "/mate1/play/archive/rugby-union/2400002/0", "/mate1/stream/movie/torbox%3Ausenet%3A1.json"]) {
    assert.equal((await get(p)).status, 404, p);
  }
  assert.equal((await get("/stranger/manifest.json")).status, 404);
  assert.equal((await get("/owner/health")).status, 200);
});

test("Worker-side Rugby24 sync (cron + /sync-rugby24) stores new games and reports a Rugby24 block", async () => {
  const kv = createMockKv();
  await kv.put("archive:rugby-union", JSON.stringify({}));
  const now = new Date();
  const iso = (d) => d.toISOString().slice(0, 10);
  const yesterday = new Date(now.getTime() - 86400000);
  const months = ["january","february","march","april","may","june","july","august","september","october","november","december"];
  const slugDate = `${yesterday.getUTCDate()}-${months[yesterday.getUTCMonth()]}-${yesterday.getUTCFullYear()}`;
  // Homepage listing: newest uploads plus sidebar links to old games and category pages
  const listing = `<a href="/toulon-v-pau-top-14-rugby-full-match-replay-${slugDate}">Toulon v Pau</a>
    <a href="https://rugby24.net/a-v-b-full-match-replay-top-14-1-january-2020">old</a>
    <a href="/champions-cup">Champions Cup</a> <a href="/?page2">2</a>`;
  let blocked = false;
  const fetched = [];
  const deps = {
    cacheStorage: null,
    minIntervalMs: 0,
    fetchImpl: async (url) => {
      const href = String(url);
      fetched.push(href);
      if (href.includes("rugby24.net")) {
        if (blocked) return new Response("blocked", { status: 403 });
        if (href.endsWith("sitemap-publ.xml")) throw new Error("the Worker reads the homepage, not the sitemap");
        if (href === "https://rugby24.net/") return new Response(listing, { status: 200 });
        if (href === "https://rugby24.net/?page2") return new Response("<p>nothing new</p>", { status: 200 });
        return new Response(`<iframe src="//ok.ru/videoembed/17000000000001"></iframe>`, { status: 200 });
      }
      if (href.includes("thesportsdb.com")) {
        return new Response(JSON.stringify({ events: [{
          idEvent: "2800001", strEvent: "RC Toulon vs Section Paloise", strSport: "Rugby", strLeague: "French Top 14",
          strHomeTeam: "Toulon", strAwayTeam: "Pau", dateEvent: iso(yesterday), strThumb: "https://r2.thesportsdb.com/toulon-pau.jpg",
        }] }), { status: 200 });
      }
      throw new Error(`unexpected ${href}`);
    },
  };
  const env = { ADDON_TOKEN: "owner", SPORTSDB_CACHE: kv };

  const stats = await handleScheduled({ cron: "15,45 * * * *" }, env, {}, deps);
  assert.equal(stats.ok, true);
  assert.equal(stats.stored, 1);
  assert.equal(stats.linkedSportsDb, 1);
  const union = kv.dump()["archive:rugby-union"];
  assert.equal(union["2800001"].event.strThumb, "https://r2.thesportsdb.com/toulon-pau.jpg");
  assert.equal(union["2800001"].streams[0].videoId, "17000000000001");
  assert.ok(!fetched.some((u) => u.includes("a-v-b")), "old games linked from the homepage are skipped by their date");
  assert.equal(stats.listingLinks, 2);

  // Second run: nothing new, page skipped
  const again = await (await handleFetch(new Request("https://addon.workers.dev/owner/sync-rugby24"), env, {}, deps)).json();
  assert.equal(again.ok, true);
  assert.equal(again.skippedKnown, 1);

  // Rugby24 blocking the Worker is reported clearly instead of crashing
  blocked = true;
  const res = await handleFetch(new Request("https://addon.workers.dev/owner/sync-rugby24"), env, {}, deps);
  assert.equal(res.status, 502);
  assert.match((await res.json()).error, /HTTP 403 from rugby24\.net/);
});
