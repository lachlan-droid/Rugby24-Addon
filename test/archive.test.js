import test from "node:test";
import assert from "node:assert/strict";
import { seasonsForLast12Months } from "../src/sportsdb/leagues.js";
import { isWithinLast12Months, syncArchiveCatalogs } from "../src/sportsdb/archive.js";
import { SportsDbClient } from "../src/sportsdb/client.js";
import { KvBundleStore } from "../src/cache/store.js";

test("computes correct calendar and split season strings for rolling 12 months", () => {
  assert.deepEqual(
    seasonsForLast12Months("calendar", new Date("2026-12-09T00:00:00Z")),
    ["2026", "2025"],
  );
  assert.deepEqual(
    seasonsForLast12Months("split", new Date("2026-12-09T00:00:00Z")),
    ["2026-2027", "2025-2026"],
  );
  assert.deepEqual(
    seasonsForLast12Months("split", new Date("2026-03-15T00:00:00Z")),
    ["2025-2026", "2024-2025"],
  );
});

test("filters strictly to completed events within rolling 365 days", () => {
  const nowMs = Date.parse("2026-12-09T12:00:00Z");
  assert.equal(isWithinLast12Months("2026-12-06", nowMs), true);
  assert.equal(isWithinLast12Months("2026-01-24", nowMs), true);
  assert.equal(isWithinLast12Months("2025-11-01", nowMs), false); // >365 days ago
  assert.equal(isWithinLast12Months("2027-02-06", nowMs), false); // future fixture
});

test("syncArchiveCatalogs stores UFC & Rugby League events, harvests team badges, and throttles repeat runs", async () => {
  const kvMap = new Map();
  let puts = 0;
  const kv = {
    get: async (k, type) => (kvMap.has(k) ? (type === "json" ? JSON.parse(kvMap.get(k)) : kvMap.get(k)) : null),
    put: async (k, v) => {
      puts += 1;
      kvMap.set(k, v);
    },
  };

  const client = new SportsDbClient({
    apiKey: "test-patreon-key",
    maxSubrequests: 20,
    fetchImpl: async (url) => {
      if (url.includes("id=4443&s=2026")) {
        return new Response(JSON.stringify({
          events: [
            {
              idEvent: "2389036",
              strEvent: "UFC 324 Gaethje vs Pimblett",
              strSport: "Fighting",
              strLeague: "UFC",
              dateEvent: "2026-01-24",
              strThumb: "https://r2.thesportsdb.com/images/media/event/thumb/ufc324.jpg",
              strVideo: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            },
            {
              idEvent: "9999999",
              strEvent: "UFC Future Card",
              strSport: "Fighting",
              strLeague: "UFC",
              dateEvent: "2027-05-01",
            },
          ],
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.includes("id=4416&s=2026")) {
        return new Response(JSON.stringify({
          events: [
            {
              idEvent: "2400100",
              strEvent: "Penrith Panthers vs Melbourne Storm",
              strSport: "Rugby",
              strLeague: "Australian National Rugby League",
              dateEvent: "2026-10-04",
              strHomeTeam: "Penrith Panthers",
              strAwayTeam: "Melbourne Storm",
              idHomeTeam: "140001",
              strHomeTeamBadge: "https://r2.thesportsdb.com/images/media/team/badge/penrith.png",
              strThumb: "https://r2.thesportsdb.com/images/media/event/thumb/nrlgf.jpg",
            },
          ],
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify({ events: [] }), { status: 200 });
    },
  });

  const store = new KvBundleStore(kv);
  const nowMs = Date.parse("2026-12-09T12:00:00Z");
  const stats = await syncArchiveCatalogs({
    sportsDbClient: client,
    store,
    nowMs,
    archiveKeys: ["ufc", "rugby-league"],
  });

  assert.equal(stats.eventsStored, 2); // future UFC event excluded!
  const ufcBundle = await store.getArchiveBundle("ufc");
  assert.equal(ufcBundle["2389036"].event.strVideo, "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  assert.equal(ufcBundle["9999999"], undefined);

  // Repeat run within 6h should do 0 SportsDB calls and 0 KV writes
  const putsBefore = puts;
  const second = await syncArchiveCatalogs({
    sportsDbClient: client,
    store: new KvBundleStore(kv),
    nowMs: nowMs + 60 * 60 * 1000,
    archiveKeys: ["ufc", "rugby-league"],
  });
  assert.equal(second.leagueSeasonsFetched, 0);
  assert.equal(puts, putsBefore);
});
