import test from "node:test";
import assert from "node:assert/strict";
import { TorBoxClient, parseNabXml, pickBestVideoFile } from "../src/torbox/client.js";
import {
  buildSearchQueries,
  buildStreamsForEvent,
  classifyRelease,
  decodePlayToken,
  encodePlayToken,
  extractYoutubeId,
  isLikelySportsDownload,
} from "../src/torbox/matcher.js";

test("isLikelySportsDownload keeps sports replays and filters out TV shows/movies", () => {
  assert.equal(isLikelySportsDownload("The.Sopranos.S01.1080p.BDRemux.TeamHD"), false);
  assert.equal(isLikelySportsDownload("The Traitors UK S04E05 1080p WEB-DL"), false);
  assert.equal(isLikelySportsDownload("UFC.325.Volkanovski.vs.Lopes.2.1080p.mkv"), true);
  assert.equal(isLikelySportsDownload("NRL.2026.Penrith.vs.Storm.1080p.mkv"), true);
  assert.equal(isLikelySportsDownload("NFL.2026.Bills.at.Patriots.Game.in.40.Condensed.mp4"), true);
});

test("parses Torznab & Newznab RSS XML cleanly and picks best non-sample video file", () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
  <rss><channel>
    <item>
      <title>UFC.325.Volkanovski.vs.Lopes.2.1080p.WEB.h264</title>
      <link>magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567</link>
      <torznab:attr name="size" value="4294967296"/>
      <torznab:attr name="seeders" value="42"/>
      <torznab:attr name="infohash" value="0123456789abcdef0123456789abcdef01234567"/>
    </item>
  </channel></rss>`;

  const parsed = parseNabXml(xml, { kind: "torznab", sourceName: "TorBox Torrents" });
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].infoHash, "0123456789abcdef0123456789abcdef01234567");
  assert.equal(parsed[0].seeders, 42);
  assert.equal(parsed[0].size, 4294967296);

  const picked = pickBestVideoFile([
    { id: 1, short_name: "sample.mkv", size: 50_000_000 },
    { id: 2, short_name: "readme.txt", size: 1000 },
    { id: 3, short_name: "UFC.325.Main.Card.1080p.mkv", size: 4_000_000_000 },
  ]);
  assert.equal(picked.id, 3);
});

test("classifies Full Match vs Condensed vs Highlights, quality, fps, and broadcaster", () => {
  const condensed = classifyRelease("NFL.2026.12.06.Bills.at.Patriots.Game.in.40.Condensed.1080p.60fps.NFL.Network.mp4");
  assert.equal(condensed.replayType, "condensed");
  assert.equal(condensed.quality, "1080p");
  assert.equal(condensed.fps, "60fps");
  assert.equal(condensed.broadcaster, "NFL Network");

  const full = classifyRelease("NRL.2026.Grand.Final.Panthers.vs.Storm.1080p.50fps.Fox.League.mkv");
  assert.equal(full.replayType, "full");
  assert.equal(full.quality, "1080p");
  assert.equal(full.fps, "50fps");
  assert.equal(full.broadcaster, "Fox League");
});

test("builds tailored multi-sport search queries and ranks My TorBox > Cached > Usenet > Uncached > YouTube", () => {
  const ufcEvent = {
    idEvent: "2389037",
    strEvent: "UFC 325 Volkanovski vs Lopes 2",
    strLeague: "UFC",
    dateEvent: "2026-01-31",
    strVideo: "https://www.youtube.com/watch?v=abcdefghijk",
  };
  assert.equal(buildSearchQueries(ufcEvent, "mma")[0], "UFC 325");
  assert.equal(extractYoutubeId(ufcEvent.strVideo), "abcdefghijk");

  const streams = buildStreamsForEvent({
    event: ufcEvent,
    sportKey: "mma",
    origin: "https://addon.workers.dev",
    basePath: "/tok",
    myDownloads: [
      {
        id: 77,
        download_type: "torrent",
        name: "UFC.325.Volkanovski.vs.Lopes.2.1080p.mkv",
        files: [{ id: 1, short_name: "UFC.325.Volkanovski.vs.Lopes.2.1080p.mkv", size: 3_500_000_000 }],
      },
    ],
    searchResults: [
      {
        kind: "torrent",
        sourceName: "TorBox Torrents",
        title: "UFC 325 Volkanovski vs Lopes 2 720p",
        downloadUrl: "magnet:?xt=urn:btih:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        infoHash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        size: 1_500_000_000,
        seeders: 5,
        cached: false,
      },
      {
        kind: "usenet",
        sourceName: "TorBox Usenet",
        title: "UFC 325 Volkanovski vs Lopes 2 1080p",
        downloadUrl: "https://search-api.torbox.app/nzb/123",
        infoHash: "",
        size: 4_000_000_000,
        cached: true,
      },
    ],
  });

  assert.equal(streams.length, 4);
  assert.match(streams[0].name, /My TorBox/);
  assert.match(streams[1].name, /TorBox Usenet/);
  assert.match(streams[2].name, /TorBox Torrent/);
  assert.equal(streams[3].ytId, "abcdefghijk");
  // Ensure TORBOX_API_KEY is never in generated URLs
  for (const s of streams) {
    assert.doesNotMatch(s.url || "", /token=/);
  }

  const encoded = encodePlayToken({ k: "usenet", u: "https://example.test/1.nzb" });
  assert.deepEqual(decodePlayToken(encoded), { k: "usenet", u: "https://example.test/1.nzb" });
});

test("TorBoxClient detects Standard vs Pro plan and resolves requestdl server-side", async () => {
  const seen = [];
  const client = new TorBoxClient({
    apiKey: "tb-secret-key",
    fetchImpl: async (url, opts) => {
      seen.push({ url, auth: opts?.headers?.Authorization });
      if (url.includes("user/me")) {
        return new Response(JSON.stringify({ success: true, data: { plan: 2, is_subscribed: true } }), { status: 200 });
      }
      if (url.includes("torrents/requestdl")) {
        assert.match(url, /token=tb-secret-key/);
        assert.match(url, /user_ip=1\.2\.3\.4/);
        return new Response(JSON.stringify({ success: true, data: "https://cdn.torbox.app/temp/video.mkv" }), { status: 200 });
      }
      return new Response(JSON.stringify({ success: false }), { status: 404 });
    },
  });

  const info = await client.getUserInfo();
  assert.equal(info.planName, "Pro");
  assert.equal(info.usenetEnabled, true);

  const cdn = await client.requestDownloadUrl("torrents", 77, 1, "1.2.3.4");
  assert.equal(cdn, "https://cdn.torbox.app/temp/video.mkv");
});
