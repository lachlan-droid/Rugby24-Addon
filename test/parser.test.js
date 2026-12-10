import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyRugbyCompetition,
  displayCompetitionName,
  resolveTeamSearchCandidates,
  stripLeadingRank,
} from "../src/sportsdb/aliases.js";
import {
  cleanEpisodeOverview,
  parseMatchItem,
  parseTeamSeriesItem,
  shiftIsoDate,
} from "../src/sportsdb/parser.js";

test("parses Rugby Home v Away titles and strips SEO noise", () => {
  const parsed = parseMatchItem(
    {
      id: "sports-replay:abc",
      name: "Sale Sharks v Exeter Chiefs Gallagher Premiership Download Live Union League",
      releaseInfo: "2026-12-06",
    },
    "rugby",
  );
  assert.equal(parsed.homeTeam, "Sale Sharks");
  assert.equal(parsed.awayTeam, "Exeter Chiefs");
  assert.equal(parsed.isAwayAtHome, false);
  assert.equal(parsed.isRugbyLeague, false);
  assert.equal(parsed.date, "2026-12-06");
  assert.equal(parsed.competitionHint, "Premiership Rugby");
});

test("detects Rugby League World Cup titles and resolves Rugby League national team suffixes", () => {
  const parsed = parseMatchItem(
    {
      id: "sports-replay:rlwc",
      name: "Australia v New Zealand FINAL League World Cup Download Live Union League",
      releaseInfo: "2026-11-15",
    },
    "rugby",
  );
  assert.equal(parsed.homeTeam, "Australia");
  assert.equal(parsed.awayTeam, "New Zealand");
  assert.equal(parsed.isRugbyLeague, true);
  assert.equal(parsed.competitionHint, "Rugby League");
  assert.equal(
    resolveTeamSearchCandidates("Australia", "rugby", { isRugbyLeague: true })[0],
    "Australia Rugby League",
  );
  assert.equal(
    resolveTeamSearchCandidates("France", "rugby", { isRugbyLeague: false })[0],
    "France Rugby",
  );
});

test("flips NBA/NFL Away at Home ordering for TheSportsDB search while preserving @ display", () => {
  const nba = parseMatchItem(
    { name: "Boston Celtics at Atlanta Hawks", releaseInfo: "2026-12-08" },
    "basketball",
  );
  assert.equal(nba.homeTeam, "Atlanta Hawks");
  assert.equal(nba.awayTeam, "Boston Celtics");
  assert.equal(nba.isAwayAtHome, true);
  assert.equal(nba.displayMatchup, "Boston Celtics @ Atlanta Hawks");
  assert.equal(nba.competitionHint, "NBA");

  const nfl = parseMatchItem(
    { name: "Dallas Cowboys at Seattle Seahawks", releaseInfo: "2026-12-07" },
    "football",
  );
  assert.equal(nfl.homeTeam, "Seattle Seahawks");
  assert.equal(nfl.awayTeam, "Dallas Cowboys");
  assert.equal(nfl.competitionHint, "NFL");
});

test("strips AP poll rankings from college basketball & football matchups and team series", () => {
  assert.equal(stripLeadingRank("1 Houston Cougars"), "Houston Cougars");
  assert.equal(stripLeadingRank("#12 Duke Blue Devils"), "Duke Blue Devils");

  const ncaab = parseMatchItem(
    { name: "Alabama Crimson Tide vs 1 Houston Cougars", releaseInfo: "2026-12-08" },
    "basketball",
  );
  assert.equal(ncaab.homeTeam, "Alabama Crimson Tide");
  assert.equal(ncaab.awayTeam, "Houston Cougars");
  assert.equal(ncaab.competitionHint, "NCAA Men's Basketball");

  const team = parseTeamSeriesItem({ id: "team.football.1-georgia-bulldogs", name: "1 Georgia Bulldogs" }, "football");
  assert.equal(team.cleanName, "Georgia Bulldogs");
  assert.equal(team.normalizedKey, "georgia bulldogs");
});

test("parses UFC / MMA cards cleanly without MotoGP mislabeling", () => {
  const mma = parseMatchItem(
    {
      name: "UFC Fight Night Prochazka vs Stirling",
      releaseInfo: "2026-11-21",
      genre: ["UFC/MMA", "MotoGP"],
    },
    "mma",
  );
  assert.equal(mma.isMmaEvent, true);
  assert.equal(mma.competitionHint, "UFC");
  assert.equal(displayCompetitionName("mma", "", mma.rawTitle, ["UFC/MMA", "MotoGP"]), "UFC");
});

test("resolves French Top 14 and Premiership club aliases", () => {
  assert.equal(resolveTeamSearchCandidates("Clermont Auvergne", "rugby")[0], "ASM Clermont Auvergne");
  assert.equal(resolveTeamSearchCandidates("Toulon", "rugby")[0], "RC Toulonnais");
  assert.equal(resolveTeamSearchCandidates("Bath", "rugby")[0], "Bath Rugby");
  assert.equal(classifyRugbyCompetition("English Prem Rugby", ""), "Premiership Rugby");
  assert.equal(classifyRugbyCompetition("French Top 14", ""), "Top 14");
});

test("strips torrent spam from episode overviews and shifts ISO dates accurately", () => {
  const clean = cleanEpisodeOverview(
    "Bath Rugby v Bristol Bears 04.12.2026\r\nRugby Torrent Free Download Live Stream Video Super Rugby",
    { league: "English Prem Rugby", venue: "The Rec", round: "6", date: "2026-12-04" },
  );
  assert.equal(clean, "English Prem Rugby (Round 6) • Venue: The Rec • Date: 2026-12-04");
  assert.equal(shiftIsoDate("2026-12-01", -1), "2026-11-30");
  assert.equal(shiftIsoDate("2026-12-31", 1), "2027-01-01");
});
