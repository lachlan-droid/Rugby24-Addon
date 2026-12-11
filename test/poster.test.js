import test from "node:test";
import assert from "node:assert/strict";
import { buildMatchPosterSvg, fetchBadgeDataUri } from "../src/poster/svg.js";

test("generates 1280x720 SVG match card with embedded badges and XML escaping", () => {
  const svg = buildMatchPosterSvg({
    sportKey: "rugby",
    competition: "English Prem Rugby Cup",
    homeTeam: "Bristol Bears",
    awayTeam: "Bath & Co",
    date: "2026-11-20",
    round: "4",
    venue: "Ashton Gate",
    homeBadgeDataUri: "data:image/png;base64,AAAA",
    awayBadgeDataUri: "",
  });

  assert.match(svg, /viewBox="0 0 1280 720"/);
  assert.match(svg, /ENGLISH PREM RUGBY CUP/);
  assert.match(svg, /data:image\/png;base64,AAAA/);
  assert.match(svg, /Bath &amp; Co/);
  assert.match(svg, /2026-11-20\s+•\s+Round 4\s+•\s+Ashton Gate/);
  // Monogram fallback rendered when away badge URI is empty
  assert.match(svg, />BC</);
});

test("fetchBadgeDataUri optimizes TheSportsDB r2 URLs with /small and encodes base64", async () => {
  let requested = "";
  const uri = await fetchBadgeDataUri(
    "https://r2.thesportsdb.com/images/media/team/badge/test.png",
    async (url) => {
      requested = url;
      return new Response(new Uint8Array([137, 80, 78, 71]), {
        status: 200,
        headers: { "Content-Type": "image/png" },
      });
    },
  );
  assert.equal(requested, "https://r2.thesportsdb.com/images/media/team/badge/test.png/small");
  assert.equal(uri, "data:image/png;base64,iVBORw==");
});

import { buildRugbyCardSvg } from "../src/poster/svg.js";
import { buildBadgeIndex, cardInputsFor, findTeamBadge, gamesNeedingCards, posterKvKey } from "../src/poster/card.js";
import { archivePosterEndpointUrl } from "../src/stremio/mapper.js";
import { handleFetch } from "../src/worker.js";

const cardBundles = () => ({
  "rugby-union": {
    "2261720": { event: {
      idEvent: "2261720", strLeague: "Six Nations Championship", strHomeTeam: "Ireland", strAwayTeam: "Scotland",
      strHomeTeamBadge: "https://r2.thesportsdb.com/ire.png", strAwayTeamBadge: "https://r2.thesportsdb.com/sco.png",
      strLeagueBadge: "https://r2.thesportsdb.com/6n.png", strThumb: "https://r2.thesportsdb.com/thumb.jpg", dateEvent: "2026-03-14",
    }, streams: [{ kind: "okru", videoId: "1" }] },
    "2800002": { event: {
      idEvent: "2800002", strLeague: "French Top 14", strHomeTeam: "Union Bordeaux-Begles", strAwayTeam: "RC Toulonnais",
      strHomeTeamBadge: "https://r2.thesportsdb.com/ubb.png", strAwayTeamBadge: "https://r2.thesportsdb.com/rct.png",
      strLeagueBadge: "https://r2.thesportsdb.com/t14.png", strThumb: "", dateEvent: "2026-03-01",
    }, streams: [{ kind: "okru", videoId: "2" }] },
    "r24-ireland-scotland-u20-2026-03-15": { event: {
      idEvent: "r24-ireland-scotland-u20-2026-03-15", strLeague: "U20 Championship", strHomeTeam: "Ireland U20",
      strAwayTeam: "Scotland U20", strThumb: "", dateEvent: "2026-03-15",
    }, streams: [{ kind: "okru", videoId: "3" }] },
    "r24-toulon-bordeaux-begles-2026-04-01": { event: {
      idEvent: "r24-toulon-bordeaux-begles-2026-04-01", strLeague: "Top 14", strHomeTeam: "Toulon",
      strAwayTeam: "Bordeaux Begles", strThumb: "", dateEvent: "2026-04-01",
    }, streams: [{ kind: "okru", videoId: "4" }] },
    "r24-usenet-only": { event: { idEvent: "r24-usenet-only", strHomeTeam: "A", strAwayTeam: "B" }, streams: [{ kind: "nzb" }] },
  },
  "rugby-league": {},
});

test("match cards reuse crests and logos TheSportsDB gave other games", () => {
  const bundles = cardBundles();
  const index = buildBadgeIndex(bundles);
  assert.equal(findTeamBadge(index, "Toulon"), "https://r2.thesportsdb.com/rct.png");
  assert.equal(findTeamBadge(index, "Ireland Women"), "https://r2.thesportsdb.com/ire.png");
  assert.equal(findTeamBadge(index, "Wales"), "");

  const u20 = cardInputsFor(bundles["rugby-union"]["r24-ireland-scotland-u20-2026-03-15"].event, "rugby-union", index);
  assert.equal(u20.homeBadgeUrl, "https://r2.thesportsdb.com/ire.png");
  assert.equal(u20.awayBadgeUrl, "https://r2.thesportsdb.com/sco.png");
  assert.equal(u20.leagueBadgeUrl, "", "no TheSportsDB logo for the U20s: the name is printed instead");
  assert.equal(u20.competition, "U20 Championship");

  const top14 = cardInputsFor(bundles["rugby-union"]["r24-toulon-bordeaux-begles-2026-04-01"].event, "rugby-union", index);
  assert.equal(top14.leagueBadgeUrl, "https://r2.thesportsdb.com/t14.png");
  assert.equal(top14.awayBadgeUrl, "https://r2.thesportsdb.com/ubb.png");

  // Only games shown in the catalogs (OK.ru stream) and lacking a thumbnail get a card
  assert.deepEqual(gamesNeedingCards(bundles).map((g) => g.id).sort(), [
    "2800002", "r24-ireland-scotland-u20-2026-03-15", "r24-toulon-bordeaux-begles-2026-04-01",
  ]);

  const svg = buildRugbyCardSvg({ ...u20, homeBadgeDataUri: "data:image/png;base64,AAAA" });
  assert.match(svg, /href="data:image\/png;base64,AAAA"/);
  assert.match(svg, />SCOTLAND U20</);
  assert.match(svg, />SCO</, "initials ignore the U20 suffix");
  assert.match(svg, />U20 CHAMPIONSHIP</);
});

test("rugby games point at the PNG match card; the Worker serves it from KV, or SVG until it exists", async () => {
  assert.equal(
    archivePosterEndpointUrl("https://a.dev", "/tok", "rugby-union", "r24-x"),
    "https://a.dev/tok/poster/archive/rugby-union/r24-x.png",
  );
  assert.match(archivePosterEndpointUrl("https://a.dev", "", "ufc", "1"), /\.svg$/);

  const store = new Map([["archive:rugby-union", JSON.stringify(cardBundles()["rugby-union"])]]);
  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
  store.set(posterKvKey("rugby-union", "2800002"), pngBytes.buffer);
  const kv = {
    get: async (key, type) => {
      const val = store.get(key);
      if (val === undefined) return null;
      if (type === "json") return JSON.parse(val);
      return val;
    },
    put: async (key, value) => store.set(key, value),
  };
  const env = { ADDON_TOKEN: "tok", SPORTSDB_CACHE: kv };
  const deps = { cacheStorage: null, fetchImpl: async () => new Response("nope", { status: 404 }) };

  const png = await handleFetch(new Request("https://a.dev/tok/poster/archive/rugby-union/2800002.png"), env, {}, deps);
  assert.equal(png.status, 200);
  assert.equal(png.headers.get("content-type"), "image/png");
  assert.deepEqual(new Uint8Array(await png.arrayBuffer()), pngBytes);

  const pending = await handleFetch(
    new Request("https://a.dev/tok/poster/archive/rugby-union/r24-toulon-bordeaux-begles-2026-04-01.png"), env, {}, deps,
  );
  assert.equal(pending.status, 200);
  assert.match(pending.headers.get("content-type"), /image\/svg\+xml/);
  assert.match(pending.headers.get("cache-control"), /max-age=600/);
  assert.match(await pending.text(), />TOP 14</);

  const missing = await handleFetch(new Request("https://a.dev/tok/poster/archive/rugby-union/nope.png"), env, {}, deps);
  assert.equal(missing.status, 404);
});

test("Waratahs and Hong Kong crests are known even before TheSportsDB matches one of their games", () => {
  const empty = { teams: new Map(), leagues: new Map() };
  assert.match(findTeamBadge(empty, "Waratahs Women"), /yx31xh1555683522\.png$/);
  assert.match(findTeamBadge(empty, "Hong Kong China"), /9zynsz1719407896\.png$/);
});
