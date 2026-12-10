import test from "node:test";
import assert from "node:assert/strict";
import {
  buildManifest,
  buildMatchMeta,
  buildTeamSeriesMeta,
  filterAndPaginateMetas,
  parseExtraSegment,
  resolveCatalogRoute,
} from "../src/stremio/mapper.js";

test("manifest scopes stream strictly to sportsdb:/torbox: and includes 12m archive catalogs", () => {
  const manifest = buildManifest({ torboxEnabled: true });
  assert.equal(manifest.version, "2.0.0");
  const streamRes = manifest.resources.find((r) => r.name === "stream");
  assert.deepEqual(streamRes.idPrefixes, ["sportsdb:", "torbox:"]);
  assert.equal(streamRes.idPrefixes.includes("sports-replay:"), false);
  const metaRes = manifest.resources.find((r) => r.name === "meta");
  assert.deepEqual(metaRes.idPrefixes, ["sports-replay:", "team.", "sportsdb:", "torbox:"]);
  assert.deepEqual(metaRes.types, ["movie", "series"]);
  assert.ok(manifest.catalogs.some((c) => c.id === "archive-rugby-union" && c.type === "movie"));
  assert.ok(manifest.catalogs.some((c) => c.id === "archive-rugby-league" && c.type === "movie"));
  assert.ok(manifest.catalogs.some((c) => c.id === "archive-ufc" && c.type === "movie"));
  assert.ok(manifest.catalogs.some((c) => c.id === "archive-nba" && c.type === "movie"));
  assert.ok(manifest.catalogs.some((c) => c.id === "archive-nfl" && c.type === "movie"));
  assert.ok(manifest.catalogs.some((c) => c.id === "archive-cricket" && c.type === "movie"));
  assert.ok(manifest.catalogs.some((c) => c.id === "archive-condensed" && c.type === "movie"));
  assert.ok(manifest.catalogs.some((c) => c.id === "torbox-library" && c.type === "movie"));
  assert.ok(manifest.catalogs.some((c) => c.id === "sportsdb-rugby" && c.type === "movie"));
  assert.ok(manifest.catalogs.some((c) => c.id === "sportsdb-rugby-teams" && c.type === "series"));
});

test("buildMatchMeta populates Nuvio TV landscape fields, logo, genres plural, and defaultVideoId", () => {
  const { meta, category } = buildMatchMeta(
    {
      id: "sports-replay:d08ce00ba555d35353a99814",
      name: "Sale Sharks v Exeter Chiefs Gallagher Premiership Download Live Union League",
      releaseInfo: "2026-12-06",
      runtime: "2h",
      genre: ["Rugby", "NRL"],
    },
    {
      idEvent: "2553411",
      strEvent: "Sale Sharks vs Exeter Chiefs",
      strLeague: "English Prem Rugby",
      strSeason: "2026-2027",
      intRound: "6",
      dateEvent: "2026-12-06",
      strVenue: "CorpAcq Stadium",
      strCountry: "United Kingdom",
      strHomeTeam: "Sale Sharks",
      strAwayTeam: "Exeter Chiefs",
      strThumb: "https://r2.thesportsdb.com/images/media/event/thumb/mzk.jpg",
      strLeagueBadge: "https://r2.thesportsdb.com/images/media/league/badge/prem.png",
    },
    "rugby",
    { origin: "https://addon.workers.dev", basePath: "/secret" },
  );

  assert.equal(meta.id, "sports-replay:d08ce00ba555d35353a99814");
  assert.equal(meta.name, "Sale Sharks vs Exeter Chiefs");
  assert.equal(meta.posterShape, "landscape");
  assert.equal(meta.poster, "https://r2.thesportsdb.com/images/media/event/thumb/mzk.jpg");
  assert.equal(meta.landscapePoster, "https://r2.thesportsdb.com/images/media/event/thumb/mzk.jpg");
  assert.equal(meta.logo, "https://r2.thesportsdb.com/images/media/league/badge/prem.png");
  assert.deepEqual(meta.genres, ["Rugby", "English Prem Rugby"]);
  assert.equal(meta.behaviorHints.defaultVideoId, "sports-replay:d08ce00ba555d35353a99814");
  assert.match(meta.description, /English Prem Rugby \(2026-2027, Round 6\)/);
  assert.match(meta.description, /CorpAcq Stadium/);
  assert.equal(category, "Premiership Rugby");
});

test("buildMatchMeta uses generated SVG poster URL when strThumb is absent", () => {
  const { meta } = buildMatchMeta(
    {
      id: "sports-replay:16c669b6",
      name: "Bristol Bears v Bath Premiership Cup Download",
      releaseInfo: "2026-11-20",
    },
    {
      strLeague: "English Prem Rugby Cup",
      strHomeTeam: "Bristol Bears",
      strAwayTeam: "Bath Rugby",
      strThumb: "",
      dateEvent: "2026-11-20",
    },
    "rugby",
    { origin: "https://addon.workers.dev", basePath: "/tok" },
  );

  assert.equal(
    meta.poster,
    "https://addon.workers.dev/tok/poster/rugby/sports-replay%3A16c669b6.svg",
  );
  assert.equal(meta.landscapePoster, meta.poster);
});

test("buildTeamSeriesMeta preserves exact Sports Replay video IDs while enriching episodes", () => {
  const meta = buildTeamSeriesMeta(
    {
      id: "team.rugby.bath-rugby",
      name: "Bath Rugby",
      poster: "",
      videos: [
        {
          id: "team.rugby.bath-rugby:2026:1",
          title: "Bath Rugby vs Bristol Bears",
          season: 2026,
          episode: 1,
          released: "2026-12-04T00:00:00.000Z",
          overview: "Bath Rugby v Bristol Bears 04.12.2026\r\nRugby Torrent Free Download Live Stream Video",
        },
      ],
    },
    {
      strTeam: "Bath Rugby",
      strLeague: "English Prem Rugby",
      strStadium: "The Recreation Ground",
      strBadge: "https://r2.thesportsdb.com/images/media/team/badge/bath.png",
      strFanart1: "https://r2.thesportsdb.com/images/media/team/fanart/bath.jpg",
    },
    {
      "sports-replay:bb9c": {
        status: "matched",
        event: {
          strEvent: "Bath Rugby vs Bristol Bears",
          strLeague: "English Prem Rugby",
          strHomeTeam: "Bath Rugby",
          strAwayTeam: "Bristol Bears",
          strVenue: "The Recreation Ground Bath",
          intRound: "6",
          dateEvent: "2026-12-04",
          strThumb: "https://r2.thesportsdb.com/images/media/event/thumb/bath-bristol.jpg",
        },
      },
    },
    "rugby",
    { origin: "https://addon.workers.dev" },
  );

  assert.equal(meta.posterShape, "square");
  assert.equal(meta.poster, "https://r2.thesportsdb.com/images/media/team/badge/bath.png");
  assert.equal(meta.background, "https://r2.thesportsdb.com/images/media/team/fanart/bath.jpg");
  assert.equal(meta.videos.length, 1);
  assert.equal(meta.videos[0].id, "team.rugby.bath-rugby:2026:1");
  assert.equal(meta.videos[0].thumbnail, "https://r2.thesportsdb.com/images/media/event/thumb/bath-bristol.jpg");
  assert.doesNotMatch(meta.videos[0].overview, /Torrent Free Download/i);
  assert.match(meta.videos[0].overview, /English Prem Rugby/);
});

test("supports genre, search, and skip filtering and catalog route resolution", () => {
  const extras = parseExtraSegment("genre=Top%2014&search=toulon&skip=0");
  assert.deepEqual(extras, { genre: "Top 14", search: "toulon", skip: "0" });

  const entries = [
    { category: "Top 14", meta: { id: "1", name: "ASM Clermont vs RC Toulonnais", genres: ["Rugby", "French Top 14"] } },
    { category: "URC", meta: { id: "2", name: "Cardiff Rugby vs Ulster", genres: ["Rugby", "URC"] } },
  ];
  const filtered = filterAndPaginateMetas(entries, extras);
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].id, "1");

  assert.deepEqual(resolveCatalogRoute("movie", "sportsdb-rugby-top14"), {
    kind: "replay",
    sportKey: "rugby",
    categoryFilter: "Top 14",
  });
  assert.deepEqual(resolveCatalogRoute("movie", "archive-ufc"), {
    kind: "archive",
    archiveKey: "ufc",
    sportKey: "mma",
  });
  assert.deepEqual(resolveCatalogRoute("series", "sportsdb-rugby-teams"), {
    kind: "replay-series",
    sportKey: "rugby",
  });
});
