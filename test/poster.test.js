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
