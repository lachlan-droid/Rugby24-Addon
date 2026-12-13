import test from "node:test";
import assert from "node:assert/strict";
import {
  extractOkRuIds,
  extractSlugDate,
  parseOkRuEmbedHtml,
  parseRugby24Url,
  parseSitemapXml,
  pickOkRuVideo,
  resolveOkRuStreams,
} from "../src/rugby24/client.js";
import {
  backfillFromRugby24,
  findMatchingArchiveEvent,
  mergeOkRuStream,
  selectRugby24Matches,
} from "../src/rugby24/backfill.js";
import { KvBundleStore } from "../src/cache/store.js";

const NOW = Date.parse("2026-12-10T12:00:00Z");

function okRuEmbedHtml(videos, title = "Chiefs v Crusaders") {
  const metadata = JSON.stringify({
    movie: { title, duration: 6400, poster: "https://i.okcdn.ru/poster.jpg" },
    hlsManifestUrl: "https://vd1.okcdn.ru/video.m3u8",
    videos,
  });
  const options = JSON.stringify({ flashvars: { metadata } });
  const escaped = options.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  return `<html><body><div data-module="OKVideo" data-options="${escaped}" data-player-container-id="x"></div></body></html>`;
}

const SITEMAP = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://rugby24.net/publ/super_rugby/chiefs-v-crusaders-full-match-replay-super-rugby-pacific-semi-final-12-june-2026/1-1-0-5001</loc><lastmod>2026-06-13</lastmod></url>
  <url><loc>https://rugby24.net/publ/nrl/penrith-panthers-v-melbourne-storm-full-match-replay-nrl-grand-final-4-october-2026/2-1-0-5002</loc><lastmod>2026-10-05</lastmod></url>
  <url><loc>https://rugby24.net/publ/top14/toulouse-vs-la-rochelle-highlights-top-14-1-november-2026/1-1-0-5003</loc><lastmod>2026-11-02</lastmod></url>
  <url><loc>https://rugby24.net/publ/docs/all-heart-documentary-full-match-replay-3-march-2026/1-1-0-5004</loc><lastmod>2026-03-04</lastmod></url>
  <url><loc>https://rugby24.net/publ/six_nations/england-v-france-full-match-replay-six-nations-16-march-2024/1-1-0-5005</loc><lastmod>2024-03-17</lastmod></url>
  <url><loc>https://rugby24.net/publ/prem/bath-v-saracens-full-match-replay-premiership-rugby-round-5-29-november-2026/1-1-0-5006</loc><lastmod>2026-11-30</lastmod></url>
</urlset>`;

test("parseSitemapXml extracts loc + lastmod", () => {
  const entries = parseSitemapXml(SITEMAP);
  assert.equal(entries.length, 6);
  assert.match(entries[0].url, /chiefs-v-crusaders/);
  assert.equal(entries[0].lastmod, "2026-06-13");
});

test("parseRugby24Url parses teams, competition, archive key and date", () => {
  const su = parseRugby24Url("https://rugby24.net/publ/super_rugby/chiefs-v-crusaders-full-match-replay-super-rugby-pacific-semi-final-12-june-2026/1-1-0-5001");
  assert.equal(su.homeTeam, "Chiefs");
  assert.equal(su.awayTeam, "Crusaders");
  assert.equal(su.title, "Chiefs vs Crusaders");
  assert.equal(su.competition, "Super Rugby");
  assert.equal(su.league, "Super Rugby");
  assert.equal(su.archiveKey, "rugby-union");
  assert.equal(su.dateEvent, "2026-06-12");
  assert.equal(su.round, "Semi Final");
  assert.equal(su.isFullMatch, true);

  const nrl = parseRugby24Url("https://rugby24.net/publ/nrl/penrith-panthers-v-melbourne-storm-full-match-replay-nrl-grand-final-4-october-2026/2-1-0-5002");
  assert.equal(nrl.homeTeam, "Penrith Panthers");
  assert.equal(nrl.awayTeam, "Melbourne Storm");
  assert.equal(nrl.archiveKey, "rugby-league");
  assert.equal(nrl.dateEvent, "2026-10-04");

  const origin = parseRugby24Url("https://rugby24.net/publ/x/qld-maroons-vs-nsw-blues-full-match-replay-state-of-origin-game-2-24-june-2026/1");
  assert.equal(origin.archiveKey, "rugby-league");
  assert.equal(origin.competition, "State of Origin");
  assert.equal(origin.awayTeam, "NSW Blues");

  const hl = parseRugby24Url("https://rugby24.net/publ/top14/toulouse-vs-la-rochelle-highlights-top-14-1-november-2026/1-1-0-5003");
  assert.equal(hl.isHighlights, true);
  assert.equal(hl.isFullMatch, false);
  assert.equal(hl.league, "Top 14");

  assert.equal(parseRugby24Url("https://rugby24.net/publ/docs/all-heart-documentary-full-match-replay-3-march-2026/1").isJunk, true);
  assert.equal(parseRugby24Url("https://rugby24.net/publ/x/a_v_b_full_match_replay_urc/1", { lastmod: "2026-11-01T10:00:00+00:00" }).dateEvent, "2026-11-01");
});

test("extractSlugDate handles common formats", () => {
  assert.equal(extractSlugDate("12th june 2026"), "2026-06-12");
  assert.equal(extractSlugDate("june 12 2026"), "2026-06-12");
  assert.equal(extractSlugDate("2026 06 12"), "2026-06-12");
  assert.equal(extractSlugDate("31 feb 2026"), "");
});

test("selectRugby24Matches keeps recent full matches only, newest first", () => {
  const matches = selectRugby24Matches(parseSitemapXml(SITEMAP), { days: 365, nowMs: NOW });
  assert.deepEqual(matches.map((m) => m.dateEvent), ["2026-11-29", "2026-10-04", "2026-06-12"]);
  const week = selectRugby24Matches(parseSitemapXml(SITEMAP), { days: 14, nowMs: NOW });
  assert.equal(week.length, 1);
  const withHl = selectRugby24Matches(parseSitemapXml(SITEMAP), { days: 365, fullOnly: false, nowMs: NOW });
  assert.equal(withHl.length, 4);
});

test("extractOkRuIds finds embed ids from match page HTML", () => {
  const html = `<iframe src="//ok.ru/videoembed/14613193362132" allowfullscreen></iframe>
    <a href="https://ok.ru/video/14613193362999">Server 2</a>
    <iframe src="//ok.ru/videoembed/14613193362132"></iframe>`;
  assert.deepEqual(extractOkRuIds(html), ["14613193362132", "14613193362999"]);
  assert.deepEqual(extractOkRuIds("<p>no video</p>"), []);
});

test("parseOkRuEmbedHtml parses data-options and sorts highest quality first", () => {
  const html = okRuEmbedHtml([
    { name: "sd", url: "https://vd1.okcdn.ru/?id=1&type=2" },
    { name: "full", url: "https://vd1.okcdn.ru/?id=1&type=5" },
    { name: "hd", url: "https://vd1.okcdn.ru/?id=1&type=3" },
    { name: "quad", url: "https://vd1.okcdn.ru/?id=1&type=6", disallowed: true },
  ]);
  const parsed = parseOkRuEmbedHtml(html);
  assert.equal(parsed.title, "Chiefs v Crusaders");
  assert.equal(parsed.duration, 6400);
  assert.deepEqual(parsed.videos.map((v) => v.name), ["full", "hd", "sd"]);
  assert.equal(parsed.videos[0].url, "https://vd1.okcdn.ru/?id=1&type=5");
  assert.equal(pickOkRuVideo(parsed.videos).name, "full");
  assert.equal(pickOkRuVideo(parsed.videos, { preferred: "hd" }).name, "hd");
  assert.equal(pickOkRuVideo([{ name: "ultra", url: "a" }, { name: "hd", url: "b" }]).name, "hd");
  assert.equal(parseOkRuEmbedHtml("<html></html>"), null);
});

test("resolveOkRuStreams sends the shared User-Agent and rejects bad ids", async () => {
  let seenUa = "";
  const fetchImpl = async (url, init) => {
    seenUa = init.headers["User-Agent"];
    assert.equal(url, "https://ok.ru/videoembed/14613193362132");
    return new Response(okRuEmbedHtml([{ name: "full", url: "https://vd1.okcdn.ru/x" }]), { status: 200 });
  };
  const res = await resolveOkRuStreams("14613193362132", { fetchImpl });
  assert.equal(res.videos[0].quality, "1080p");
  assert.match(seenUa, /Mozilla/);
  assert.equal(await resolveOkRuStreams("../etc", { fetchImpl }), null);
});

test("findMatchingArchiveEvent prefers real SportsDB events within ±2 days", () => {
  const bundle = {
    "2400001": { event: { idEvent: "2400001", strHomeTeam: "Chiefs", strAwayTeam: "Crusaders", dateEvent: "2026-06-13" } },
    "nzb-rugby-union-chiefs-crusaders-2026-06-12": { event: { idEvent: "nzb-x", strHomeTeam: "Chiefs", strAwayTeam: "Crusaders", dateEvent: "2026-06-12" } },
    "2300000": { event: { idEvent: "2300000", strHomeTeam: "Chiefs", strAwayTeam: "Crusaders", dateEvent: "2026-03-01" } },
  };
  const match = parseRugby24Url("https://rugby24.net/publ/chiefs-v-crusaders-full-match-replay-super-rugby-pacific-semi-final-12-june-2026/1");
  assert.equal(findMatchingArchiveEvent(bundle, match).idEvent, "2400001");
  assert.equal(findMatchingArchiveEvent({ a: bundle["2300000"] }, match), null);
});

test("mergeOkRuStream puts OK.ru first and dedupes by video id", () => {
  const merged = mergeOkRuStream(
    [{ title: "nzb", url: "u" }, { kind: "okru", videoId: "1111111" }],
    { kind: "okru", videoId: "1111111", pageUrl: "p" },
  );
  assert.equal(merged.length, 2);
  assert.equal(merged[0].pageUrl, "p");
  assert.equal(merged[1].title, "nzb");
});

function createMockKv(initial = {}) {
  const map = new Map(Object.entries(initial).map(([k, v]) => [k, JSON.stringify(v)]));
  return {
    get: async (key, type) => (map.has(key) ? (type === "json" ? JSON.parse(map.get(key)) : map.get(key)) : null),
    put: async (key, value) => map.set(key, value),
    dump: () => Object.fromEntries([...map.entries()].map(([k, v]) => [k, JSON.parse(v)])),
  };
}

test("backfillFromRugby24 links SportsDB events, creates stubs, skips known pages and prunes junk", async () => {
  const kv = createMockKv({
    "archive:rugby-union": {
      "2400001": {
        status: "matched",
        schemaVersion: 1,
        event: {
          idEvent: "2400001", strEvent: "Chiefs vs Crusaders", strLeague: "Super Rugby",
          strHomeTeam: "Chiefs", strAwayTeam: "Crusaders", dateEvent: "2026-06-12",
          strThumb: "https://r2.thesportsdb.com/thumb.jpg",
        },
        streams: [{ title: "Super.Rugby.Chiefs.v.Crusaders.1080p", url: "https://nzbfinder.ws/getnzb/x.nzb" }],
      },
      "nzb-rugby-union-golden-cobra": {
        status: "matched",
        schemaVersion: 1,
        event: { idEvent: "nzb-rugby-union-golden-cobra", strEvent: "The Golden Cobra", dateEvent: "2026-05-01" },
        streams: [{ title: "Golden Cobra", url: "u" }],
      },
      old: { status: "matched", schemaVersion: 1, event: { idEvent: "old", strEvent: "Old", dateEvent: "2025-01-01" } },
    },
    "archive:rugby-league": {
      known: {
        status: "matched",
        schemaVersion: 1,
        event: { idEvent: "known", strEvent: "Penrith Panthers vs Melbourne Storm", strHomeTeam: "Penrith Panthers", strAwayTeam: "Melbourne Storm", dateEvent: "2026-10-04" },
        streams: [{ kind: "okru", videoId: "9999999", pageUrl: "https://rugby24.net/publ/nrl/penrith-panthers-v-melbourne-storm-full-match-replay-nrl-grand-final-4-october-2026/2-1-0-5002" }],
      },
    },
  });
  const fetched = [];
  const fetchText = async (url) => {
    fetched.push(url);
    if (url.endsWith("sitemap-publ.xml")) return SITEMAP;
    if (url.includes("chiefs-v-crusaders")) return `<iframe src="//ok.ru/videoembed/14613193362132"></iframe>`;
    if (url.includes("bath-v-saracens")) return `<iframe src="//ok.ru/videoembed/14613193362555"></iframe>`;
    throw new Error(`unexpected ${url}`);
  };

  const store = new KvBundleStore(kv);
  const stats = await backfillFromRugby24({ store, fetchText, days: 365, nowMs: NOW });
  assert.equal(stats.candidates, 3);
  assert.equal(stats.skippedKnown, 1);
  assert.equal(stats.stored, 2);
  assert.equal(stats.linkedSportsDb, 1);
  assert.equal(stats.stubs, 1);
  assert.equal(stats.junkRemoved, 0); // the junk Usenet-only stand-in is removed with all Usenet entries
  assert.equal(stats.usenetGamesRemoved, 1);
  assert.equal(stats.usenetStreamsRemoved, 2);
  assert.equal(stats.pruned, 1);
  assert.ok(!fetched.some((u) => u.includes("penrith")));

  const union = kv.dump()["archive:rugby-union"];
  const chiefs = union["2400001"];
  assert.equal(chiefs.event.strThumb, "https://r2.thesportsdb.com/thumb.jpg");
  assert.equal(chiefs.streams[0].kind, "okru");
  assert.equal(chiefs.streams[0].videoId, "14613193362132");
  assert.equal(chiefs.streams.length, 1); // Usenet release stripped: rugby is Rugby24-only
  const stub = union["r24-bath-saracens-2026-11-29"];
  assert.ok(stub);
  assert.equal(stub.event.strLeague, "Premiership Rugby");
  assert.equal(stub.event.dateEvent, "2026-11-29");
  assert.ok(!union["nzb-rugby-union-golden-cobra"]);
  assert.ok(!union.old);
});

test("relinkRugby24Stubs moves OK.ru streams from r24 stubs onto real SportsDB events", async () => {
  const { relinkRugby24Stubs } = await import("../src/rugby24/backfill.js");
  const kv = createMockKv({
    "archive:rugby-union": {
      "r24-sale-sharks-exeter-chiefs-2026-12-06": {
        status: "matched",
        schemaVersion: 1,
        event: { idEvent: "r24-sale-sharks-exeter-chiefs-2026-12-06", strHomeTeam: "Sale Sharks", strAwayTeam: "Exeter Chiefs", dateEvent: "2026-12-06" },
        streams: [{ kind: "okru", videoId: "16771191147220", pageUrl: "p1" }],
      },
      "2500001": {
        status: "matched",
        schemaVersion: 1,
        event: { idEvent: "2500001", strHomeTeam: "Sale Sharks", strAwayTeam: "Exeter Chiefs", dateEvent: "2026-12-06", strThumb: "https://r2.thesportsdb.com/sale.jpg" },
        streams: [{ title: "nzb", url: "u" }],
      },
      "r24-unmatched-2026-12-06": {
        status: "matched",
        schemaVersion: 1,
        event: { idEvent: "r24-unmatched-2026-12-06", strHomeTeam: "Lions", strAwayTeam: "Bulls", dateEvent: "2026-12-05" },
        streams: [{ kind: "okru", videoId: "16749771360980", pageUrl: "p2" }],
      },
    },
  });
  const store = new KvBundleStore(kv);
  assert.equal(await relinkRugby24Stubs(store, "rugby-union"), 1);
  await store.flush();
  const union = kv.dump()["archive:rugby-union"];
  assert.ok(!union["r24-sale-sharks-exeter-chiefs-2026-12-06"]);
  assert.equal(union["2500001"].streams[0].videoId, "16771191147220");
  assert.equal(union["2500001"].streams[1].title, "nzb");
  assert.equal(union["2500001"].event.strThumb, "https://r2.thesportsdb.com/sale.jpg");
  assert.ok(union["r24-unmatched-2026-12-06"]);
});

test("new Rugby24 games link to fresh TheSportsDB events (with thumbnails) from the recent-results pool", async () => {
  const kv = createMockKv({ "archive:rugby-union": {}, "archive:rugby-league": {} });
  const calls = [];
  const sportsDbClient = {
    hasBudget: () => true,
    lookupMatchEvent: async () => null,
    fetchPastLeagueEvents: async (id) => {
      calls.push(`past:${id}`);
      if (id !== "4414") return [];
      return [{
        idEvent: "2600001", strEvent: "Bath vs Saracens", strSport: "Rugby", strLeague: "English Prem Rugby",
        strHomeTeam: "Bath Rugby", strAwayTeam: "Saracens", dateEvent: "2026-11-29",
        strThumb: "https://r2.thesportsdb.com/bath-saracens.jpg",
      }, {
        idEvent: "2600002", strEvent: "Unrelated", strSport: "Rugby", strLeague: "English Prem Rugby",
        strHomeTeam: "Gloucester", strAwayTeam: "Sale Sharks", dateEvent: "2026-11-28",
      }];
    },
    fetchEventsByDay: async (date) => {
      calls.push(`day:${date}`);
      return [];
    },
  };
  const fetchText = async (url) => {
    if (url.endsWith("sitemap-publ.xml")) return SITEMAP;
    return `<iframe src="//ok.ru/videoembed/1461319336${url.length}"></iframe>`;
  };
  const store = new KvBundleStore(kv);
  const stats = await backfillFromRugby24({ store, fetchText, sportsDbClient, maxSportsDbLookups: 5, days: 30, nowMs: NOW });
  assert.equal(stats.stored, 1);
  assert.equal(stats.linkedSportsDb, 1);
  assert.ok(calls.includes("past:4414"));
  assert.ok(calls.includes("day:2026-11-29"));
  const union = kv.dump()["archive:rugby-union"];
  assert.equal(union["2600001"].event.strThumb, "https://r2.thesportsdb.com/bath-saracens.jpg");
  assert.equal(union["2600001"].streams[0].kind, "okru");
  assert.ok(!union["2600002"], "pool events without a stream are not stored");
});

test("league names are shown consistently for genres", async () => {
  const { displayLeagueName, genresForArchive } = await import("../src/sportsdb/leagues.js");
  assert.equal(displayLeagueName({ strLeague: "English Prem Rugby" }, "rugby-union"), "Premiership Rugby");
  assert.equal(displayLeagueName({ strLeague: "French Top 14" }, "rugby-union"), "Top 14");
  assert.equal(displayLeagueName({ strLeague: "United Rugby Championship" }, "rugby-union"), "URC");
  assert.equal(displayLeagueName({ strLeague: "European Rugby Champions Cup" }, "rugby-union"), "Champions Cup");
  assert.equal(displayLeagueName({ strLeague: "The Rugby Championship" }, "rugby-union"), "The Rugby Championship");
  assert.equal(displayLeagueName({ strLeague: "Rugby Union", strHomeTeam: "France", strAwayTeam: "South Africa" }, "rugby-union"), "Internationals");
  assert.equal(displayLeagueName({ strLeague: "Nations Championship" }, "rugby-union"), "Nations Championship");
  assert.equal(displayLeagueName({ strLeague: "State of Origin" }, "rugby-league"), "State of Origin");
  assert.equal(displayLeagueName({ strLeague: "UFC" }, "ufc"), "UFC");
  const genres = genresForArchive("rugby-union", ["Premiership Rugby", "Pro D2"]);
  assert.ok(genres.includes("Nations Championship") && genres.includes("Internationals") && genres.includes("Pro D2"));
  assert.deepEqual(genresForArchive("ufc", ["UFC"]), []);
});

test("Japan Rugby League One is rugby union, and misfiled League One games move out of Rugby League", async () => {
  const url = "https://rugby24.net/publ/more/kubota-spears-v-saitama-wild-knights-full-match-replay-japan-rugby-league-one-25-april-2026/9-1-0-4800";
  const jp = parseRugby24Url(url);
  assert.equal(jp.archiveKey, "rugby-union");
  assert.equal(jp.league, "Japan Rugby League One");
  assert.equal(jp.homeTeam, "Kubota Spears");
  assert.equal(jp.awayTeam, "Saitama Wild Knights");
  assert.equal(jp.dateEvent, "2026-04-25");

  const { displayLeagueName } = await import("../src/sportsdb/leagues.js");
  assert.equal(displayLeagueName({ strLeague: "Japan Rugby League One" }, "rugby-union"), "Japan Rugby League One");

  const { refileRugby24Stubs } = await import("../src/rugby24/backfill.js");
  const stubId = "r24-kubota-spears-saitama-wild-knights-2026-04-25";
  const kv = createMockKv({
    "archive:rugby-union": {},
    "archive:rugby-league": {
      [stubId]: {
        status: "matched",
        schemaVersion: 1,
        event: { idEvent: stubId, strLeague: "NRL", strHomeTeam: "Kubota Spears", strAwayTeam: "Saitama Wild Knights", dateEvent: "2026-04-25" },
        streams: [{ kind: "okru", videoId: "12345678", pageUrl: url }],
      },
    },
  });
  const store = new KvBundleStore(kv);
  assert.equal(await refileRugby24Stubs(store), 1);
  await store.flush();
  const dump = kv.dump();
  assert.ok(!dump["archive:rugby-league"][stubId]);
  assert.equal(dump["archive:rugby-union"][stubId].event.strLeague, "Japan Rugby League One");
  assert.equal(dump["archive:rugby-union"][stubId].streams[0].videoId, "12345678");
});

test("refreshRecentArtwork upgrades the last 30 days only: stand-ins relinked, late thumbnails filled in", async () => {
  const { refreshRecentArtwork } = await import("../src/rugby24/backfill.js");
  const rec = (id, extra, streams) => ({ status: "matched", schemaVersion: 1, event: { idEvent: id, ...extra }, streams });
  const kv = createMockKv({
    "archive:rugby-union": {
      "r24-toulon-bordeaux-begles-2026-12-06": rec("r24-toulon-bordeaux-begles-2026-12-06",
        { strEvent: "Toulon vs Bordeaux Begles", strLeague: "Top 14", strHomeTeam: "Toulon", strAwayTeam: "Bordeaux Begles", dateEvent: "2026-12-06" },
        [{ kind: "okru", videoId: "16771252292308", pageUrl: "p1" }]),
      "2700001": rec("2700001",
        { strEvent: "Sale Sharks vs Exeter Chiefs", strHomeTeam: "Sale Sharks", strAwayTeam: "Exeter Chiefs", dateEvent: "2026-12-06", strThumb: "" },
        [{ kind: "okru", videoId: "16771191147220", pageUrl: "p2" }]),
      "r24-old-2026-09-01": rec("r24-old-2026-09-01",
        { strEvent: "Old vs Game", strHomeTeam: "Old", strAwayTeam: "Game", dateEvent: "2026-09-01" },
        [{ kind: "okru", videoId: "11111111", pageUrl: "p3" }]),
    },
    "archive:rugby-league": {},
  });
  const looked = [];
  const sportsDbClient = {
    hasBudget: () => true,
    lookupMatchEvent: async (m) => {
      looked.push(m.homeTeam);
      return m.homeTeam === "Toulon"
        ? { idEvent: "2700002", strEvent: "RC Toulonnais vs Union Bordeaux Begles", strLeague: "French Top 14", strHomeTeam: "RC Toulonnais", strAwayTeam: "Union Bordeaux Begles", dateEvent: "2026-12-06", strThumb: "https://r2.thesportsdb.com/toulon.jpg" }
        : null;
    },
    lookupEventById: async (id) => (id === "2700001" ? { idEvent: "2700001", strThumb: "https://r2.thesportsdb.com/sale.jpg" } : null),
  };
  const store = new KvBundleStore(kv);
  const res = await refreshRecentArtwork({ store, sportsDbClient, pool: {}, refreshDays: 30, nowMs: NOW, maxLookups: 10 });
  await store.flush();
  assert.equal(res.relinked, 1);
  assert.equal(res.thumbsUpdated, 1);
  assert.deepEqual(looked, ["Toulon"]);
  const union = kv.dump()["archive:rugby-union"];
  assert.ok(!union["r24-toulon-bordeaux-begles-2026-12-06"]);
  assert.equal(union["2700002"].event.strThumb, "https://r2.thesportsdb.com/toulon.jpg");
  assert.equal(union["2700002"].streams[0].videoId, "16771252292308");
  assert.equal(union["2700001"].event.strThumb, "https://r2.thesportsdb.com/sale.jpg");
  assert.equal(union["2700001"].event.strEvent, "Sale Sharks vs Exeter Chiefs");
  assert.ok(union["r24-old-2026-09-01"], "older than 30 days is left alone");
});

test("per-genre selection: newest N playable games per league, skipping ones that already have posters", async () => {
  const { findRecordsNeedingArtwork, recentGamesPerLeague } = await import("../src/rugby24/backfill.js");
  const union = {};
  const add = (id, league, date, thumb) => {
    union[id] = { event: { idEvent: id, strLeague: league, dateEvent: date, strHomeTeam: "A", strAwayTeam: "B", strThumb: thumb }, streams: [{ kind: "okru", videoId: "1234567" }] };
  };
  // Super Rugby: 4 games, newest has a poster
  add("100", "Super Rugby", "2026-06-12", "https://t/1.jpg");
  add("r24-sr-2", "Super Rugby", "2026-06-05", "");
  add("r24-sr-3", "Super Rugby", "2026-05-29", "");
  add("r24-sr-4", "Super Rugby", "2026-05-22", "");
  // Top 14 (SportsDB name): 1 linked game without thumbnail
  add("200", "French Top 14", "2026-11-28", "");
  // Not playable: ignored
  union["r24-noplay"] = { event: { idEvent: "r24-noplay", strLeague: "Super Rugby", dateEvent: "2026-06-13" } };

  const bundles = { "rugby-union": union, "rugby-league": {} };
  const groups = recentGamesPerLeague(bundles, 3);
  const sr = groups.find((g) => g.league === "Super Rugby");
  assert.deepEqual(sr.games.map((g) => g.id), ["100", "r24-sr-2", "r24-sr-3"]);
  assert.ok(groups.some((g) => g.league === "Top 14"));

  const todo = findRecordsNeedingArtwork(bundles, 0, NOW, { perLeagueRecent: 3 }).map((x) => x.id).sort();
  assert.deepEqual(todo, ["200", "r24-sr-2", "r24-sr-3"]);
  assert.deepEqual(findRecordsNeedingArtwork(bundles, 0, NOW).map((x) => x.id), []);
});

test("teamsAgree needs BOTH teams and the same men/women side", async () => {
  const { teamsAgree } = await import("../src/sportsdb/client.js");
  const ev = (h, a, extra = {}) => ({ strHomeTeam: h, strAwayTeam: a, strEvent: `${h} vs ${a}`, ...extra });
  const m = (h, a, extra = {}) => ({ sportKey: "rugby", homeTeam: h, awayTeam: a, cleanTitle: `${h} vs ${a}`, ...extra });
  // genuine links with different spellings still pass
  assert.ok(teamsAgree(m("Toulon", "Pau"), ev("RC Toulonnais", "Section Paloise")));
  assert.ok(teamsAgree(m("Wigan Warriors", "Hull Kr"), ev("Wigan Warriors", "Hull Kingston Rovers")));
  assert.ok(teamsAgree(m("Western Force", "Waratahs"), ev("Western Force", "New South Wales Waratahs")));
  assert.ok(teamsAgree(m("Bath", "Exeter Chiefs"), ev("Exeter Chiefs", "Bath Rugby"))); // reversed order
  // only one team matches -> rejected
  assert.ok(!teamsAgree(m("Penrith Panthers", "Canterbury Bulldogs"), ev("Penrith Panthers", "Wests Tigers")));
  assert.ok(!teamsAgree(m("England", "Tonga"), ev("Tonga Rugby League", "Lebanon Rugby League")));
  // men vs women -> rejected
  assert.ok(!teamsAgree(m("Brisbane Broncos", "Newcastle Knights"), ev("Brisbane Broncos Women", "Newcastle Knights Women")));
  assert.ok(!teamsAgree(m("Australia Women", "Fiji Women"), ev("Australia Rugby", "Fiji Rugby")));
  // union vs league, when known
  assert.ok(!teamsAgree(m("England", "France", { isRugbyLeague: false }), ev("England Rugby League", "France Rugby League")));
  assert.ok(teamsAgree(m("England", "France", { isRugbyLeague: true }), ev("England Rugby League", "France Rugby League")));
});

test("parseRugby24Url drops AFL and files NPC / Currie Cup / Super League games by their clubs", () => {
  const p = (slug) => parseRugby24Url(`https://rugby24.net/${slug}`);
  assert.ok(p("fremantle-dockers-v-brisbane-lions-full-match-replay-26-september-2026").isJunk);
  assert.ok(p("sydney-swans-v-adelaide-crows-full-match-replay-afl-17-july-2026").isJunk);
  const npc = p("canterbury-v-waikato-full-match-replay-11-october-2026");
  assert.equal(npc.league, "NPC");
  const npc2 = p("national-championship-southland-v-bay-of-plenty-full-match-replay-6-november-2026");
  assert.equal(npc2.homeTeam, "Southland");
  assert.equal(npc2.league, "NPC");
  // Currie Cup is not imported
  assert.ok(p("griquas-v-pumas-full-match-replay-12-september-2026").isJunk);
  assert.ok(p("currie-cup-western-province-v-bulls-full-match-replay-final-4-november-2026").isJunk);
  assert.ok(p("bulls-v-stormers-full-match-replay-21-august-2026").isJunk); // SA derby in Currie Cup season
  assert.ok(!p("bulls-v-stormers-full-match-replay-urc-21-december-2026").isJunk);
  assert.ok(!p("sharks-v-bulls-full-match-replay-28-november-2026").isJunk); // URC season
  const sl = p("wigan-warriors-v-hull-kr-full-match-replay-30-may-2026");
  assert.equal(sl.archiveKey, "rugby-league");
  assert.equal(sl.league, "Super League");
  const w = p("australia-v-fiji-womens-full-match-replay-rugby-league-pacific-championships-8-november-2026");
  assert.equal(w.homeTeam, "Australia Women");
  assert.equal(w.awayTeam, "Fiji Women");
  assert.equal(p("brive-v-colomiers-pro-d2-rugby-full-match-replay-24-september-2026").awayTeam, "Colomiers");
});

test("repairMismatchedLinks moves wrongly linked OK.ru streams back to stand-ins and drops AFL", async () => {
  const { repairMismatchedLinks } = await import("../src/rugby24/backfill.js");
  const page = (slug) => `https://rugby24.net/${slug}`;
  const kv = createMockKv({
    "archive:rugby-league": {
      "999": {
        status: "matched",
        schemaVersion: 1,
        event: { idEvent: "999", strEvent: "Penrith Panthers vs Wests Tigers", strHomeTeam: "Penrith Panthers", strAwayTeam: "Wests Tigers", dateEvent: "2026-09-06", strThumb: "t.jpg" },
        streams: [
          { kind: "okru", videoId: "111111", pageUrl: page("penrith-panthers-v-wests-tigers-full-match-replay-nrl-6-september-2026") },
          { kind: "okru", videoId: "222222", pageUrl: page("penrith-panthers-v-canterbury-bulldogs-full-match-replay-nrl-6-september-2026") },
        ],
      },
    },
    "archive:rugby-union": {
      "888": {
        status: "matched",
        schemaVersion: 1,
        event: { idEvent: "888", strEvent: "England Rugby vs Australia Rugby", strHomeTeam: "England Rugby", strAwayTeam: "Australia Rugby", dateEvent: "2026-11-08" },
        streams: [{ kind: "okru", videoId: "333333", pageUrl: page("australia-v-fiji-womens-full-match-replay-wxv-8-november-2026") }],
      },
      "r24-sydney-swans-brisbane-lions-2026-09-05": {
        status: "matched",
        schemaVersion: 1,
        event: { idEvent: "r24-sydney-swans-brisbane-lions-2026-09-05", strHomeTeam: "Sydney Swans", strAwayTeam: "Brisbane Lions", dateEvent: "2026-09-05" },
        streams: [{ kind: "okru", videoId: "444444", pageUrl: page("sydney-swans-v-brisbane-lions-full-match-replay-5-september-2026") }],
      },
    },
  });
  const store = new KvBundleStore(kv);
  const res = await repairMismatchedLinks(store, "2026-12-10T00:00:00Z");
  assert.equal(res.unlinked, 2);
  const { refileRugby24Stubs } = await import("../src/rugby24/backfill.js");
  await refileRugby24Stubs(store, "2026-12-10T00:00:00Z");
  await store.flush();
  const league = kv.dump()["archive:rugby-league"];
  const union = kv.dump()["archive:rugby-union"];
  assert.deepEqual(league["999"].streams.map((s) => s.videoId), ["111111"]);
  assert.ok(league["r24-penrith-panthers-canterbury-bulldogs-2026-09-06"]);
  assert.ok(!union["888"]); // its only stream was the wrong match
  assert.ok(union["r24-australia-women-fiji-women-2026-11-08"]);
  assert.ok(!union["r24-sydney-swans-brisbane-lions-2026-09-05"]); // AFL removed
});

test("Usenet stand-ins: renamed from their own title, and folded into the real game when dated a few days late", async () => {
  const { refileRugby24Stubs, mergeUsenetDuplicates } = await import("../src/rugby24/backfill.js");
  const rec = (event, streams) => ({ status: "matched", schemaVersion: 1, event, streams });
  const kv = createMockKv({
    "archive:rugby-league": {
      "2600100": rec(
        { idEvent: "2600100", strEvent: "Canterbury Bulldogs vs Brisbane Broncos", strHomeTeam: "Canterbury Bulldogs", strAwayTeam: "Brisbane Broncos", dateEvent: "2026-09-03", strThumb: "t.jpg" },
        [{ kind: "okru", videoId: "555555", pageUrl: "https://rugby24.net/canterbury-bulldogs-v-brisbane-broncos-full-match-replay-nrl-3-september-2026" }],
      ),
      "nzb-rugby-league-canterbury-bulldogs-brisbane-broncos-2026-09-06": rec(
        { idEvent: "nzb-rugby-league-canterbury-bulldogs-brisbane-broncos-2026-09-06", strEvent: "Canterbury Bulldogs vs Brisbane Broncos", strHomeTeam: "Canterbury Bulldogs", strAwayTeam: "Brisbane Broncos", dateEvent: "2026-09-06" },
        [{ kind: "usenet", title: "NRL.2026.Bulldogs.v.Broncos.1080p" }],
      ),
    },
    "archive:rugby-union": {
      "nzb-rugby-union-national-championship-southland-bay-of-plenty-2026-11-06": rec(
        { idEvent: "nzb-rugby-union-national-championship-southland-bay-of-plenty-2026-11-06", strEvent: "National Championship Southland vs Bay Of Plenty", strHomeTeam: "National Championship Southland", strAwayTeam: "Bay Of Plenty", dateEvent: "2026-11-06", strLeague: "Rugby Union" },
        [{ kind: "usenet", title: "NPC.Southland.v.Bay.of.Plenty" }],
      ),
    },
  });
  const store = new KvBundleStore(kv);
  await refileRugby24Stubs(store, "2026-12-10T00:00:00Z");
  assert.equal(await mergeUsenetDuplicates(store, "2026-12-10T00:00:00Z"), 1);
  await store.flush();
  const league = kv.dump()["archive:rugby-league"];
  assert.deepEqual(Object.keys(league), ["2600100"]);
  assert.deepEqual(league["2600100"].streams.map((s) => s.kind), ["okru", "usenet"]);
  const npc = kv.dump()["archive:rugby-union"]["r24-southland-bay-of-plenty-2026-11-06"];
  assert.equal(npc.event.strHomeTeam, "Southland");
  assert.equal(npc.event.strLeague, "NPC");
});

test("Hong Kong China and PM's XIII parse cleanly", () => {
  const hk = parseRugby24Url("https://rugby24.net/hong-kong-china-v-tonga-full-match-replay-21-november-2026");
  assert.equal(hk.homeTeam, "Hong Kong");
  const pm = parseRugby24Url("https://rugby24.net/papua-new-guinea-v-australia-prime-ministers-xiii-full-match-replay-3-october-2026");
  assert.equal(pm.archiveKey, "rugby-league");
});

test("archive titles read 'Competition Round: Home vs Away'", async () => {
  const { archiveMatchTitle } = await import("../src/stremio/mapper.js");
  const ok = (slug) => [{ kind: "okru", pageUrl: `https://rugby24.net/${slug}` }];
  assert.equal(
    archiveMatchTitle(
      { strEvent: "Chiefs Super Rugby vs Crusaders Super Rugby", strHomeTeam: "Chiefs Super Rugby", strAwayTeam: "Crusaders Super Rugby", strLeague: "Super Rugby", intRound: "125" },
      "rugby-union",
      ok("chiefs-v-crusaders-full-match-replay-super-rugby-pacific-semi-final-12-june-2026"),
    ),
    "Super Rugby Semi Final: Chiefs vs Crusaders",
  );
  assert.equal(
    archiveMatchTitle({ strEvent: "RC Toulonnais vs Section Paloise", strHomeTeam: "RC Toulonnais", strAwayTeam: "Section Paloise", strLeague: "French Top 14", intRound: "8" }, "rugby-union", ok("toulon-v-pau-full-match-replay-top-14-24-october-2026")),
    "Top 14 R8: Toulon vs Pau",
  );
  assert.equal(archiveMatchTitle({ strEvent: "Sale Sharks vs Exeter Chiefs", strLeague: "Premiership Rugby" }, "rugby-union", []), "Premiership Rugby: Sale Sharks vs Exeter Chiefs");
  assert.equal(archiveMatchTitle({ strEvent: "UFC 310", strLeague: "UFC" }, "ufc", []), "UFC 310");
});

test("NRL finals codes from TheSportsDB become finals names in titles", async () => {
  const { archiveMatchTitle, sportsDbRoundLabel } = await import("../src/stremio/mapper.js");
  const nrl = (intRound) => ({ strEvent: "Penrith Panthers vs Newcastle Knights", strHomeTeam: "Penrith Panthers", strAwayTeam: "Newcastle Knights", strLeague: "Australian National Rugby League", intRound });
  assert.equal(archiveMatchTitle(nrl("26"), "rugby-league", []), "NRL R26: Penrith Panthers vs Newcastle Knights");
  assert.equal(archiveMatchTitle(nrl("125"), "rugby-league", []), "NRL Finals Week 1: Penrith Panthers vs Newcastle Knights");
  assert.equal(archiveMatchTitle(nrl("150"), "rugby-league", []), "NRL Semi Final: Penrith Panthers vs Newcastle Knights");
  assert.equal(archiveMatchTitle(nrl("180"), "rugby-league", []), "NRL Preliminary Final: Penrith Panthers vs Newcastle Knights");
  assert.equal(archiveMatchTitle(nrl("200"), "rugby-league", []), "NRL Grand Final: Penrith Panthers vs Newcastle Knights");
  assert.equal(sportsDbRoundLabel("150", "United Rugby Championship"), "Semi Final");
  assert.equal(sportsDbRoundLabel("500", "NRL"), "");
  assert.equal(sportsDbRoundLabel("", "NRL"), "");
  // The Rugby24 page wording still wins
  assert.equal(
    archiveMatchTitle(nrl("125"), "rugby-league", [{ kind: "okru", pageUrl: "https://rugby24.net/penrith-panthers-v-newcastle-knights-full-match-replay-nrl-qualifying-final-13-september-2026" }]),
    "NRL Qualifying Final: Penrith Panthers vs Newcastle Knights",
  );
});

test("missing rounds are filled from TheSportsDB rounds: linked games get the number, stand-ins are relinked", async () => {
  const { fillMissingRounds, roundCandidates } = await import("../src/rugby24/backfill.js");
  const rec = (event, videoId) => ({ status: "matched", schemaVersion: 1, event, streams: [{ kind: "okru", videoId, pageUrl: `https://rugby24.net/x-${videoId}-full-match-replay` }] });
  const kv = createMockKv({
    "archive:rugby-league": {
      // known anchor: R27
      "2700001": rec({ idEvent: "2700001", strEvent: "Penrith Panthers vs Wests Tigers", strHomeTeam: "Penrith Panthers", strAwayTeam: "Wests Tigers", strLeague: "Australian National Rugby League", idLeague: "4416", intRound: "27", dateEvent: "2026-09-06" }, "1"),
      // linked, no round
      "2600001": rec({ idEvent: "2600001", strEvent: "Penrith Panthers vs Canterbury Bulldogs", strHomeTeam: "Penrith Panthers", strAwayTeam: "Canterbury Bulldogs", strLeague: "Australian National Rugby League", idLeague: "4416", intRound: "", dateEvent: "2026-08-28" }, "2"),
      // stand-in in the finals
      "r24-dolphins-sydney-roosters-2026-09-25": rec({ idEvent: "r24-dolphins-sydney-roosters-2026-09-25", strEvent: "Dolphins vs Sydney Roosters", strHomeTeam: "Dolphins", strAwayTeam: "Sydney Roosters", strLeague: "NRL", intRound: "", dateEvent: "2026-09-25" }, "3"),
    },
    "archive:rugby-union": {},
  });
  const rounds = {
    26: [{ idEvent: "2600001", strEvent: "Penrith Panthers vs Canterbury Bankstown Bulldogs", strHomeTeam: "Penrith Panthers", strAwayTeam: "Canterbury Bankstown Bulldogs", strLeague: "Australian National Rugby League", intRound: "26", dateEvent: "2026-08-28" }],
    180: [{ idEvent: "2800001", strEvent: "Dolphins vs Sydney Roosters", strHomeTeam: "Dolphins", strAwayTeam: "Sydney Roosters", strLeague: "Australian National Rugby League", intRound: "180", dateEvent: "2026-09-25", strThumb: "https://x/t.jpg" }],
  };
  const calls = [];
  const sportsDbClient = {
    hasBudget: () => true,
    async fetchEventsByRound(id, r, s) {
      calls.push(`${id}/${r}/${s}`);
      return rounds[r] || [];
    },
  };
  const store = new KvBundleStore(kv);
  const res = await fillMissingRounds({ store, sportsDbClient, days: 365, nowMs: NOW, maxLookups: 50 });
  await store.flush();
  assert.equal(res.filled, 2);
  assert.equal(res.relinked, 1);
  const league = kv.dump()["archive:rugby-league"];
  assert.equal(league["2600001"].event.intRound, "26");
  assert.equal(league["2600001"].event.strHomeTeam, "Penrith Panthers");
  assert.ok(!league["r24-dolphins-sydney-roosters-2026-09-25"]);
  assert.equal(league["2800001"].event.intRound, "180");
  assert.deepEqual(league["2800001"].streams.map((s) => s.videoId), ["3"]);
  assert.ok(calls.every((c) => c.startsWith("4416/") && c.endsWith("/2026")));
  assert.ok(calls.length <= 10, calls.join(", "));
  // Week-by-week estimate from the nearest known round; finals first once past the last known round
  assert.deepEqual(roundCandidates("2026-08-28", [{ round: 27, dateEvent: "2026-09-06" }]).slice(0, 2), [26, 25]);
  assert.equal(roundCandidates("2026-09-25", [{ round: 27, dateEvent: "2026-09-06" }])[0], 125);
  // Nothing to look up without a budget
  assert.equal((await fillMissingRounds({ store, sportsDbClient, maxLookups: 0 })).lookups, 0);
});

test("the Worker's own Rugby24 sync fills in a missing round from TheSportsDB", async () => {
  const { runRugby24WorkerSync } = await import("../src/worker.js");
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const kv = createMockKv({
    "archive:rugby-league": {
      "2600009": {
        status: "matched",
        schemaVersion: 1,
        event: { idEvent: "2600009", strEvent: "Penrith Panthers vs Newcastle Knights", strHomeTeam: "Penrith Panthers", strAwayTeam: "Newcastle Knights", strLeague: "Australian National Rugby League", idLeague: "4416", intRound: "", dateEvent: yesterday },
        streams: [{ kind: "okru", videoId: "9", pageUrl: "https://rugby24.net/penrith-panthers-v-newcastle-knights-full-match-replay" }],
      },
    },
    "archive:rugby-union": {},
  });
  const fetchImpl = async (url) => {
    const u = new URL(url);
    if (u.pathname.endsWith("/eventsround.php") && u.searchParams.get("r") === "1") {
      return new Response(JSON.stringify({ events: [{ idEvent: "2600009", strEvent: "Penrith Panthers vs Newcastle Knights", strHomeTeam: "Penrith Panthers", strAwayTeam: "Newcastle Knights", strLeague: "Australian National Rugby League", intRound: "1", dateEvent: yesterday }] }));
    }
    if (u.hostname.includes("rugby24")) return new Response("<urlset></urlset>");
    return new Response(JSON.stringify({ events: null }));
  };
  const stats = await runRugby24WorkerSync({ SPORTSDB_CACHE: kv }, { fetchImpl, minIntervalMs: 0 });
  assert.equal(stats.ok, true, stats.error);
  assert.equal(stats.roundsFilled, 1);
  assert.equal(kv.dump()["archive:rugby-league"]["2600009"].event.intRound, "1");
});

test("rounds are looked up for every competition, not only the configured leagues", async () => {
  const { fillMissingRounds } = await import("../src/rugby24/backfill.js");
  const rec = (event, videoId) => ({ status: "matched", schemaVersion: 1, event, streams: [{ kind: "okru", videoId, pageUrl: `https://rugby24.net/x-${videoId}-full-match-replay` }] });
  const npc = (idEvent, home, away, date, intRound) => ({ idEvent, strEvent: `${home} vs ${away}`, strHomeTeam: home, strAwayTeam: away, strLeague: "New Zealand National Provincial Championship", idLeague: "4620", strSeason: "2026", intRound, dateEvent: date });
  const friendly = (idEvent, home, away, date) => ({ idEvent, strEvent: `${home} vs ${away}`, strHomeTeam: home, strAwayTeam: away, strLeague: "Rugby Union Friendlies", idLeague: "4999", strSeason: "2026", intRound: "", dateEvent: date });
  const kv = createMockKv({
    "archive:rugby-union": {
      // NPC is not a configured league: its id comes from the linked games
      "500": rec(npc("500", "Canterbury", "Auckland", "2026-09-20", "7"), "1"),
      "501": rec(npc("501", "Wellington", "Waikato", "2026-09-26", ""), "2"),
      // stand-in with no idLeague borrows NPC's
      "r24-tasman-otago-2026-09-27": rec({ idEvent: "r24-tasman-otago-2026-09-27", strEvent: "Tasman vs Otago", strHomeTeam: "Tasman", strAwayTeam: "Otago", strLeague: "NPC", intRound: "", dateEvent: "2026-09-27" }, "3"),
      // friendlies have no rounds on TheSportsDB: never looked up
      "600": rec(friendly("600", "Fiji", "Samoa", "2026-11-01"), "4"),
      "601": rec(friendly("601", "Tonga", "Samoa", "2026-11-08"), "5"),
      "602": rec(friendly("602", "Fiji", "Tonga", "2026-11-15"), "6"),
    },
    "archive:rugby-league": {},
  });
  const calls = [];
  const sportsDbClient = {
    hasBudget: () => true,
    async fetchEventsByRound(id, r, s) {
      calls.push(`${id}/${r}/${s}`);
      if (id === "4620" && r === 8) return [npc("501", "Wellington", "Waikato", "2026-09-26", "8"), npc("502", "Tasman", "Otago", "2026-09-27", "8")];
      return [];
    },
  };
  const store = new KvBundleStore(kv);
  const res = await fillMissingRounds({ store, sportsDbClient, days: 365, nowMs: NOW, maxLookups: 50 });
  await store.flush();
  const union = kv.dump()["archive:rugby-union"];
  assert.equal(res.filled, 2);
  assert.equal(union["501"].event.intRound, "8");
  assert.equal(union["502"].event.intRound, "8");
  assert.ok(!union["r24-tasman-otago-2026-09-27"]);
  assert.ok(calls.every((c) => c.startsWith("4620/") && c.endsWith("/2026")), calls.join(", "));
});

test("an older season can be imported on purpose and kept past the 12-month cleanup", async () => {
  const { isExpiredRecord } = await import("../src/sportsdb/archive.js");
  const now = Date.parse("2026-12-11T00:00:00Z");
  const entries = [
    { url: "https://rugby24.net/australia-v-argentina-full-match-replay-rugby-championship-16-august-2025", lastmod: "2025-08-17" },
    { url: "https://rugby24.net/chiefs-v-crusaders-full-match-replay-super-rugby-16-august-2025", lastmod: "2025-08-17" },
    { url: "https://rugby24.net/australia-v-new-zealand-full-match-replay-rugby-championship-2-october-2024", lastmod: "2024-10-03" },
  ];
  const picked = selectRugby24Matches(entries, { from: "2025-01-01", to: "2025-12-31", competition: "rugby championship", nowMs: now });
  assert.deepEqual(picked.map((m) => m.dateEvent), ["2025-08-16"]);
  assert.equal(selectRugby24Matches(entries, { nowMs: now }).length, 0); // the rolling window still excludes them
  const old = { event: { dateEvent: "2025-08-16" }, streams: [{ kind: "okru", videoId: "1" }] };
  assert.equal(isExpiredRecord(old, now), true);
  assert.equal(isExpiredRecord({ ...old, streams: [{ kind: "okru", videoId: "1", keep: true }] }, now), false);
});

test("parseListingLinks picks match pages off the Rugby24 homepage and skips category/paging links", async () => {
  const { parseListingLinks, rugby24ListingUrl } = await import("../src/rugby24/client.js");
  const html = `<a href="/leinster-v-sale-sharks-full-match-replay-12-december-2026-european-champions-cup-rugby">x</a>
    <a href="https://rugby24.net/leinster-v-sale-sharks-full-match-replay-12-december-2026-european-champions-cup-rugby">dup</a>
    <a href="/champions-cup">cat</a><a href="/?page2">2</a><a href="https://other.site/a-v-b">ext</a>`;
  assert.deepEqual(parseListingLinks(html), [{
    url: "https://rugby24.net/leinster-v-sale-sharks-full-match-replay-12-december-2026-european-champions-cup-rugby",
    lastmod: "",
  }]);
  assert.equal(rugby24ListingUrl(1), "https://rugby24.net/");
  assert.equal(rugby24ListingUrl(3), "https://rugby24.net/?page3");
});
