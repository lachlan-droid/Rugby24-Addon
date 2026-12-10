import test from "node:test";
import assert from "node:assert/strict";
import { SportsDbClient } from "../src/sportsdb/client.js";
import { parseMatchItem, parseTeamSeriesItem } from "../src/sportsdb/parser.js";

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("queries date-filtered searchevents.php and returns full structured metadata", async () => {
  const seenUrls = [];
  const client = new SportsDbClient({
    apiKey: "123",
    fetchImpl: async (url) => {
      seenUrls.push(url);
      if (url.includes("searchevents.php") && url.includes("d=2026-12-06")) {
        return jsonRes({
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
              strThumb: "https://r2.thesportsdb.com/images/media/event/thumb/mzk74i1758787459.jpg",
              strLeagueBadge: "https://r2.thesportsdb.com/images/media/league/badge/prem.png",
              strHomeTeamBadge: "https://r2.thesportsdb.com/images/media/team/badge/sale.png",
              strAwayTeamBadge: "https://r2.thesportsdb.com/images/media/team/badge/exeter.png",
            },
          ],
        });
      }
      return jsonRes({ event: null });
    },
  });

  const parsed = parseMatchItem(
    { name: "Sale Sharks v Exeter Chiefs Gallagher Premiership Download", releaseInfo: "2026-12-06" },
    "rugby",
  );
  const event = await client.lookupMatchEvent(parsed);

  assert.equal(seenUrls.length, 1);
  assert.match(seenUrls[0], /searchevents\.php\?e=Sale_Sharks_vs_Exeter_Chiefs&d=2026-12-06/);
  assert.equal(event.idEvent, "2553411");
  assert.equal(event.strLeague, "English Prem Rugby");
  assert.equal(event.strVenue, "CorpAcq Stadium");
  assert.equal(event.intRound, "6");
  assert.equal(event.strLeagueBadge, "https://r2.thesportsdb.com/images/media/league/badge/prem.png");
});

test("handles ±1 day date skew from upload lag", async () => {
  const client = new SportsDbClient({
    apiKey: "123",
    enableWebsiteFallback: false,
    fetchImpl: async (url) => {
      if (url.includes("d=2026-12-05")) {
        return jsonRes({
          event: [
            {
              idEvent: "999",
              strEvent: "Bath Rugby vs Bristol Bears",
              strSport: "Rugby",
              strLeague: "English Prem Rugby",
              dateEvent: "2026-12-05",
              strHomeTeam: "Bath Rugby",
              strAwayTeam: "Bristol Bears",
              strThumb: "https://r2.thesportsdb.com/images/media/event/thumb/bath.jpg",
            },
          ],
        });
      }
      return jsonRes({ event: null });
    },
  });

  const parsed = parseMatchItem({ name: "Bath v Bristol Bears", releaseInfo: "2026-12-06" }, "rugby");
  const event = await client.lookupMatchEvent(parsed);
  assert.equal(event?.idEvent, "999");
  assert.equal(event?.dateEvent, "2026-12-05");
});

test("website search fallback follows through to lookupevent.php to preserve full metadata", async () => {
  const client = new SportsDbClient({
    apiKey: "123",
    fetchImpl: async (url) => {
      if (url.includes("search.php")) {
        return new Response(
          `<a href="/event/2550434-asm-clermont-auvergne-vs-rc-toulonnais">Match</a> (2026-11-29)`,
          { status: 200, headers: { "Content-Type": "text/html" } },
        );
      }
      if (url.includes("lookupevent.php?id=2550434")) {
        return jsonRes({
          events: [
            {
              idEvent: "2550434",
              strEvent: "ASM Clermont Auvergne vs RC Toulonnais",
              strSport: "Rugby",
              strLeague: "French Top 14",
              dateEvent: "2026-11-29",
              strHomeTeam: "ASM Clermont Auvergne",
              strAwayTeam: "RC Toulonnais",
              strVenue: "Stade Marcel-Michelin",
              strThumb: "https://r2.thesportsdb.com/images/media/event/thumb/top14.jpg",
            },
          ],
        });
      }
      return jsonRes({ event: null, events: null });
    },
  });

  const parsed = parseMatchItem({ name: "Clermont Auvergne v Toulon", releaseInfo: "2026-11-29" }, "rugby");
  const event = await client.lookupMatchEvent(parsed);
  assert.equal(event?.idEvent, "2550434");
  assert.equal(event?.strLeague, "French Top 14");
  assert.equal(event?.strVenue, "Stade Marcel-Michelin");
});

test("stops cleanly on HTTP 429 rate limit", async () => {
  let calls = 0;
  const client = new SportsDbClient({
    apiKey: "123",
    fetchImpl: async () => {
      calls += 1;
      return new Response("Too Many Requests", { status: 429 });
    },
  });

  const parsed = parseMatchItem({ name: "Bath v Bristol Bears", releaseInfo: "2026-12-04" }, "rugby");
  const res = await client.lookupMatchEvent(parsed);
  assert.equal(res, null);
  assert.equal(client.rateLimited, true);
  assert.equal(calls, 1);
  assert.equal(client.hasBudget(1), false);
});

test("enriches team series using lookupteam.php on free tier via knownTeamId", async () => {
  const client = new SportsDbClient({
    apiKey: "123",
    fetchImpl: async (url) => {
      assert.match(url, /lookupteam\.php\?id=134055/);
      return jsonRes({
        teams: [
          {
            idTeam: "134055",
            strTeam: "Bath Rugby",
            strSport: "Rugby",
            strLeague: "English Prem Rugby",
            strStadium: "The Recreation Ground",
            strBadge: "https://r2.thesportsdb.com/images/media/team/badge/bath.png",
            strFanart1: "https://r2.thesportsdb.com/images/media/team/fanart/bath.jpg",
          },
        ],
      });
    },
  });

  const parsedTeam = parseTeamSeriesItem({ id: "team.rugby.bath-rugby", name: "Bath Rugby" }, "rugby");
  const team = await client.lookupTeam(parsedTeam, { knownTeamId: "134055" });
  assert.equal(team?.strTeam, "Bath Rugby");
  assert.equal(team?.strStadium, "The Recreation Ground");
  assert.equal(team?.strFanart1, "https://r2.thesportsdb.com/images/media/team/fanart/bath.jpg");
});

test("waitOn429Ms retries after a rate limit instead of giving up", async () => {
  const { SportsDbClient } = await import("../src/sportsdb/client.js");
  let calls = 0;
  const client = new SportsDbClient({
    maxSubrequests: 5,
    waitOn429Ms: 1,
    fetchImpl: async (url) => {
      calls += 1;
      assert.doesNotMatch(String(url), /__retry/);
      return calls === 1
        ? new Response("slow down", { status: 429 })
        : new Response(JSON.stringify({ events: [{ idEvent: "1", strEvent: "A vs B" }] }), { status: 200 });
    },
  });
  const events = await client.fetchPastLeagueEvents("4414");
  assert.equal(events.length, 1);
  assert.equal(client.rateLimited, false);
  assert.equal(calls, 2);
});
