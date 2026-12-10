import test from "node:test";
import assert from "node:assert/strict";
import { KvBundleStore } from "../src/cache/store.js";
import {
  backfillSportFromNzbFinder,
  compactStreamEntry,
  extractReleaseDate,
  isValidSportsNzb,
  parseNzbMatchDescriptor,
  stripApiKeyFromUrl,
} from "../src/nzbfinder/backfill.js";

function createMemoryKv(initial = {}) {
  const map = new Map(Object.entries(initial).map(([k, v]) => [k, JSON.stringify(v)]));
  return {
    get: async (key, type) => {
      const val = map.get(key);
      if (val === undefined) return null;
      return type === "json" ? JSON.parse(val) : val;
    },
    put: async (key, value) => {
      map.set(key, value);
    },
    dump: () => Object.fromEntries([...map.entries()].map(([k, v]) => [k, JSON.parse(v)])),
  };
}

test("extractReleaseDate parses YYYY.MM.DD, YYYYMMDD, DD-MM-YYYY, DD_MM+YYYY, and pubDate fallback", () => {
  assert.equal(extractReleaseDate("NFL.2026.12.08.Dallas.Cowboys.vs.Seattle.Seahawks.1080p"), "2026-12-08");
  assert.equal(extractReleaseDate("NBA_20261208_SAS__MEM_1080p60_Prime_Video"), "2026-12-08");
  assert.equal(extractReleaseDate("Guinness.Mens.Six.Nations.Rugby.14-03-2026.Wales.vs.Italy.1080p50"), "2026-03-14");
  assert.equal(extractReleaseDate("NFL_2026_W13_Cowboys_vs_Seahawks_Condensed_07_12_1080pEN30fps"), "2026-12-07");
  assert.equal(extractReleaseDate("UFC.328.Chimaev.vs.Strickland.1080p", "Mon, 08 Jun 2026 05:00:00 +0000"), "2026-06-08");
});

test("isValidSportsNzb rejects junk/small/old releases and separates rugby-league vs rugby-union", () => {
  const nowMs = Date.parse("2026-12-09T00:00:00Z");
  const base = { downloadUrl: "https://nzbfinder.ws/getnzb/1.nzb", size: 2_500_000_000, pubDate: "Mon, 01 Jun 2026 00:00:00 +0000" };

  assert.equal(isValidSportsNzb({ ...base, title: "UFC.328.Chimaev.vs.Strickland.1080p.WEB.h264" }, "ufc", nowMs), true);
  assert.equal(isValidSportsNzb({ ...base, title: "UFC.328.Weigh.In.1080p.WEB" }, "ufc", nowMs), false);
  assert.equal(isValidSportsNzb({ ...base, title: "UFC.328.Chimaev.vs.Strickland.1080p", size: 5_000_000 }, "ufc", nowMs), false);
  assert.equal(isValidSportsNzb({ ...base, title: "NRL.2026.Grand.Final.Roosters.Vs.Knights.1080p", pubDate: "Mon, 01 Jan 2024 00:00:00 +0000" }, "rugby-league", nowMs), false);

  // Retro re-uploads with recent pubDate are rejected
  assert.equal(isValidSportsNzb({ ...base, title: "NBA.1999.Lakers.at.Spurs.1080p" }, "nba", nowMs), false);
  assert.equal(isValidSportsNzb({ ...base, title: "UFC.115.Liddell.vs.Franklin.720p" }, "ufc", nowMs), false);
  assert.equal(isValidSportsNzb({ ...base, title: "Rugby.Union.Guinness.Premiership.2009.2010.Round.11.PDTV.XviD" }, "rugby-union", nowMs), false);
  assert.equal(isValidSportsNzb({ ...base, title: "Cricket.2026.England.vs.Pakistan.1st.Test.Day.2.S0.Pre.Match.SKY.720p50" }, "cricket", nowMs), false);

  // Rugby league vs union separation
  assert.equal(isValidSportsNzb({ ...base, title: "NRL.2026.Grand.Final.Roosters.Vs.Knights.1080p.HDTV" }, "rugby-league", nowMs), true);
  assert.equal(isValidSportsNzb({ ...base, title: "NRL.2026.Grand.Final.Roosters.Vs.Knights.1080p.HDTV" }, "rugby-union", nowMs), false);
  assert.equal(isValidSportsNzb({ ...base, title: "Super.League.Rugby.2026.Wigan.vs.St.Helens.1080p" }, "rugby-union", nowMs), false);
  assert.equal(isValidSportsNzb({ ...base, title: "Guinness.Mens.Six.Nations.Rugby.14-03-2026.Wales.vs.Italy.1080p50" }, "rugby-union", nowMs), true);
});

test("parseNzbMatchDescriptor normalizes UFC, NBA 3-letter codes, NFL nicknames, NRL clubs, and Rugby Union", () => {
  const ufc = parseNzbMatchDescriptor({
    title: "UFC.328.Chimaev.vs.Strickland.1080p.WEB.h264-GROUP",
    pubDate: "Sun, 07 Jun 2026 06:00:00 +0000",
  }, "ufc");
  assert.equal(ufc.groupKey, "ufc-328");
  assert.equal(ufc.strEvent, "UFC 328: Chimaev vs Strickland");

  const nba = parseNzbMatchDescriptor({
    title: "NBA_20261208_SAS__MEM_1080p60_Prime_Video",
    pubDate: "Tue, 08 Dec 2026 06:00:00 +0000",
  }, "nba");
  assert.equal(nba.strEvent, "San Antonio Spurs @ Memphis Grizzlies");
  assert.equal(nba.strHomeTeam, "Memphis Grizzlies");
  assert.equal(nba.strAwayTeam, "San Antonio Spurs");

  const nbaEn = parseNzbMatchDescriptor({
    title: "NBA_Cup_2026_SF_Boston_Celtics_vs_Atlanta_Hawks_08_12_1080pEN60fps_Prime",
    pubDate: "Tue, 08 Dec 2026 06:00:00 +0000",
  }, "nba");
  assert.equal(nbaEn.strEvent, "Boston Celtics vs Atlanta Hawks");

  const nflFull = parseNzbMatchDescriptor({
    title: "NFL.2026.12.08.Dallas.Cowboys.vs.Seattle.Seahawks.1080p.WEB.h264-BILLIE",
    pubDate: "Tue, 08 Dec 2026 06:00:00 +0000",
  }, "nfl");
  const nflCond = parseNzbMatchDescriptor({
    title: "NFL_2026_W13_Cowboys_vs_Seahawks_Condensed_07_12_1080pEN30fps_ESPN_MNF",
    pubDate: "Mon, 07 Dec 2026 06:00:00 +0000",
  }, "nfl");
  assert.equal(nflFull.groupKey, nflCond.groupKey); // Full + Condensed group into ONE match card!
  assert.equal(nflCond.strHomeTeam, "Dallas Cowboys");
  assert.equal(nflCond.strAwayTeam, "Seattle Seahawks");

  const nflCityV = parseNzbMatchDescriptor({
    title: "NFL.2026.Week13.Detroit.v.Atlanta.480p.HDTV",
    pubDate: "Mon, 07 Dec 2026 06:00:00 +0000",
  }, "nfl");
  assert.equal(nflCityV.strEvent, "Detroit Lions vs Atlanta Falcons");

  const nrl = parseNzbMatchDescriptor({
    title: "NRL.2026.Grand.Final.Roosters.Vs.Knights.1080p.HDTV.H264-DARKSPORT",
    pubDate: "Sun, 04 Oct 2026 11:00:00 +0000",
  }, "rugby-league");
  assert.equal(nrl.strHomeTeam, "Sydney Roosters");
  assert.equal(nrl.strAwayTeam, "Newcastle Knights");
  assert.equal(nrl.strLeague, "NRL");

  const origin = parseNzbMatchDescriptor({
    title: "NRL.2026.State.Of.Origin.Game.3.QLD.Vs.NSW.1080p.HDTV.H264-DARKSPORT",
    pubDate: "Wed, 08 Jul 2026 11:00:00 +0000",
  }, "rugby-league");
  assert.equal(origin.strEvent, "Queensland Maroons vs New South Wales Blues");
  assert.equal(origin.strLeague, "State of Origin");
});

test("stripApiKeyFromUrl and compactStreamEntry never persist NZBFinder API keys", () => {
  const cleaned = stripApiKeyFromUrl("https://nzbfinder.ws/getnzb/abc.nzb?i=123&apikey=secret-key-999");
  assert.equal(cleaned, "https://nzbfinder.ws/getnzb/abc.nzb?i=123");
  assert.doesNotMatch(cleaned, /secret-key-999/);

  const compact = compactStreamEntry({
    title: "NFL_2026_W13_Cowboys_vs_Seahawks_Condensed_07_12_1080pEN30fps_ESPN",
    downloadUrl: "https://nzbfinder.ws/api?t=get&id=xyz&apikey=secret-key-999",
    size: 1_500_000_000,
    sourceName: "NZBFinder",
  });
  assert.equal(compact.replayType, "condensed");
  assert.equal(compact.quality, "1080p");
  assert.doesNotMatch(compact.url, /secret-key-999/);
});

test("backfillSportFromNzbFinder attaches streams to existing SportsDB events, creates cards, and prunes >365d entries", async () => {
  const kv = createMemoryKv({
    "archive:ufc": {
      "2389037": {
        status: "matched",
        schemaVersion: 1,
        checkedAt: "2026-12-01T00:00:00.000Z",
        event: {
          idEvent: "2389037",
          strEvent: "UFC 325 Volkanovski vs Lopes 2",
          strSport: "Fighting",
          strLeague: "UFC",
          dateEvent: "2026-01-31",
          strThumb: "https://r2.thesportsdb.com/ufc325.jpg",
        },
      },
      "old-event-2024": {
        status: "matched",
        schemaVersion: 1,
        checkedAt: "2025-01-01T00:00:00.000Z",
        event: {
          idEvent: "old-event-2024",
          strEvent: "UFC 300 Pereira vs Hill",
          strSport: "Fighting",
          strLeague: "UFC",
          dateEvent: "2024-04-13",
        },
      },
    },
  });
  const store = new KvBundleStore(kv);

  const rss = `<?xml version="1.0" encoding="UTF-8"?>
  <rss><channel>
    <item>
      <title>UFC.325.Volkanovski.vs.Lopes.2.1080p.WEB.h264-VERUM</title>
      <pubDate>Sun, 01 Feb 2026 06:00:00 +0000</pubDate>
      <enclosure url="https://nzbfinder.ws/getnzb/u325.nzb?apikey=TOPSECRET" length="4500000000" type="application/x-nzb"/>
    </item>
    <item>
      <title>UFC.328.Chimaev.vs.Strickland.1080p.WEB.h264-VERUM</title>
      <pubDate>Sun, 07 Jun 2026 06:00:00 +0000</pubDate>
      <enclosure url="https://nzbfinder.ws/getnzb/u328.nzb?apikey=TOPSECRET" length="5100000000" type="application/x-nzb"/>
    </item>
  </channel></rss>`;

  const stats = await backfillSportFromNzbFinder({
    archiveKey: "ufc",
    apiKey: "TOPSECRET",
    store,
    nowMs: Date.parse("2026-12-09T00:00:00Z"),
    fetchImpl: async () => new Response(rss, { status: 200 }),
  });

  assert.equal(stats.validReleases, 2);
  assert.equal(stats.pruned, 1);
  assert.equal(stats.totalPlayable, 2);
  assert.equal(stats.totalEvents, 2);

  const dumped = kv.dump()["archive:ufc"];
  assert.equal(dumped["old-event-2024"], undefined);
  assert.equal(dumped["2389037"].streams.length, 1);
  assert.equal(dumped["2389037"].event.strThumb, "https://r2.thesportsdb.com/ufc325.jpg");
  assert.doesNotMatch(dumped["2389037"].streams[0].url, /TOPSECRET/);
  assert.equal(dumped["nzb-ufc-328"].streams.length, 1);
});
