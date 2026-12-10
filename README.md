# Sports Replay+ (SportsDB) — 12-Month Multi-Sport Hub for Nuvio TV

A free-tier **Cloudflare Worker** addon for **Nuvio TV** that combines:
- **12-Month Replay Catalogs** powered by **TheSportsDB** (Rugby Union, Rugby League, UFC, NBA, NFL, Cricket, and Condensed/Highlights)
- **TorBox Integration** (`api.torbox.app` + `search-api.torbox.app`) for **My TorBox Sports Library** and on-demand replay streaming (works on **TorBox Standard** via torrents + auto-enables **Usenet** on **TorBox Pro** for deep 3–12 month replay retention)
- **Sports Replay Companion Enrichment** for `<30-day` Sports Replay catalogs and team series (streams on `sports-replay:*` and `team.*` remain untouched on Sports Replay)

## Instant Rugby Streams via Rugby24.net + OK.ru (v2.2.0)

Rugby Union and Rugby League / NRL matches play instantly from **Rugby24.net** replays hosted on **OK.ru**. You don't wait for a TorBox Usenet download:

1. `scripts/backfill-rugby24.mjs` reads `rugby24.net/sitemap-publ.xml`. It keeps full-match replays from the last N days, extracts each page's `ok.ru/videoembed/<id>` and links it to the TheSportsDB event already in KV (±2 days, both teams). That keeps the 16:9 `strThumb`, the league crest and the real `dateEvent`. Matches with no SportsDB event get an `r24-*` entry with a generated poster.
2. `/stream/movie/sportsdb:<id>.json` returns **1 best link** per match. An OK.ru entry always wins, and TorBox is skipped entirely for those matches. If TheSportsDB has official YouTube highlights, that entry is added too.
3. `GET|HEAD /play/okru/<videoId>` resolves the signed `okcdn.ru` MP4 (1080p `full` preferred, `?q=hd` to force 720p) and caches it for 10 minutes. It forwards the player's `Range` header with the same User-Agent and streams the `206 Partial Content` body straight through. If a signature is stale (403/410), it re-resolves once.

## Catalogs Included (v2.2.0)

- **12-Month Archive Rows (TheSportsDB + Rugby24/OK.ru + TorBox):**
  - `Rugby Union (12m)`: genre picker lists every league present, including Super Rugby, Premiership Rugby, Top 14, URC, Champions Cup, Challenge Cup, Six Nations, Nations Championship, The Rugby Championship, Internationals, Rugby World Cup and Women's Rugby
  - `Rugby League (12m)`: NRL, State of Origin, NRLW, Super League, Challenge Cup, Internationals
  - `UFC (12m)`
- **Recent (<30d) Sports Replay Companion Rows:** `Rugby (Recent)` + competition rows, `UFC / MMA (Recent)`, `Rugby Teams`

NBA, NFL, Cricket, Condensed & Highlights and My TorBox Sports Library rows are no longer listed.

---

## Cloudflare Worker Secrets

Set these securely via `npx wrangler secret put <NAME>` (never commit keys to git):

```sh
# Required for <30d Sports Replay companion enrichment
npx wrangler secret put SPORTS_REPLAY_MANIFEST

# Required for My TorBox Library + 12-month TorBox Search / Usenet streaming
npx wrangler secret put TORBOX_API_KEY

# Recommended: $3/mo TheSportsDB Patreon key (unlocks full 3,000-event 12m schedules & zero 429s)
npx wrangler secret put SPORTSDB_API_KEY

# Optional (recommended): private URL token prefix
npx wrangler secret put ADDON_TOKEN

# Optional: extra Newznab/Torznab indexers as JSON array
# Example: [{"name":"NZBGeek","url":"https://api.nzbgeek.info/api","apiKey":"...","kind":"newznab"}]
npx wrangler secret put CUSTOM_INDEXERS_JSON
```

### Deploy
```sh
npm test
npm run deploy
```

### Useful Endpoints
- `https://<worker>.workers.dev/<ADDON_TOKEN>/manifest.json` — Install URL for Nuvio TV
- `https://<worker>.workers.dev/<ADDON_TOKEN>/health` — Cache counts, TorBox plan detection (`Standard` vs `Pro` / Usenet), and 12m archive stats
- `https://<worker>.workers.dev/<ADDON_TOKEN>/sync` — On-demand sync (recent Sports Replay + archive)
- `https://<worker>.workers.dev/<ADDON_TOKEN>/sync-archive` — On-demand 12m archive sync

---

## Nuvio TV Setup

1. Install (or remove & re-add after upgrading to `v2.0.0` so Nuvio TV picks up the new `stream` resource and 12m rows):
   ```text
   https://<worker>.workers.dev/<ADDON_TOKEN>/manifest.json
   ```
2. Keep **Sports Replay | Powered By LowDefPirate** installed below **Sports Replay+ (SportsDB)** for `<30-day` streams.
3. In **Settings → Home Layout**, hide the raw Sports Replay rows and pin the 12-month & competition rows you watch most.

---

## Local Testing, 12-Month Backfill & Rolling 365-Day Sync

```sh
# Unit tests (zero network calls)
npm test

# Backfill playable 12-month replays from NZBFinder into Cloudflare KV (league by league or all)
# Automatically strips API keys from stored URLs and prunes matches older than 365 days.
npm run backfill -- ufc --days=365
npm run backfill -- rugby-league,rugby-union --days=365
npm run backfill -- all --days=365

# Fast incremental sync (adds only new matches from the last 7 days and prunes >365 days)
npm run backfill -- all --days=7

# Rugby24.net -> OK.ru instant streams for Rugby Union + NRL (12-month backfill, then incremental)
npm run backfill:rugby24 -- --days=365
npm run backfill:rugby24 -- --days=7 --enrich=10   # --max-pages=N, --include-highlights, --delay-ms=400

# Sync TheSportsDB schedules & recent Sports Replay cache into Cloudflare KV
npm run sync:kv -- all
```

### Automated Rugby24 Sync (on your Mac)
Rugby24.net blocks data-centre IPs (including GitHub Actions), so the Rugby24 sync runs on a Mac through `launchd`. It needs `.dev.vars` with `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`:

```sh
./scripts/mac-sync.sh install    # every 30 minutes + daily 5:30am local time
./scripts/mac-sync.sh status     # recent log lines
./scripts/mac-sync.sh uninstall
```

Runs missed while the Mac is asleep are skipped; the next run catches up because each sync looks back 3 days and the daily run looks back 7.

### Automated Ongoing Sync (GitHub Actions)
[`.github/workflows/sync-nzbfinder.yml`](.github/workflows/sync-nzbfinder.yml) runs every 6 hours to ingest newly aired matches from NZBFinder and Rugby24.net (OK.ru), and prune anything older than 365 days. To enable it on GitHub, add these repository secrets under **Settings → Secrets and variables → Actions**:
- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`
- `NEWZNAB_API_KEY`
- `SPORTSDB_API_KEY` *(optional)*

