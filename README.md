# Sports Replay+ (SportsDB) — 12-Month Multi-Sport Hub for Nuvio TV

A free-tier **Cloudflare Worker** addon for **Nuvio TV** that combines:
- **12-Month Replay Catalogs** powered by **TheSportsDB** (Rugby Union, Rugby League, UFC, NBA, NFL, Cricket, and Condensed/Highlights)
- **TorBox Integration** (`api.torbox.app` + `search-api.torbox.app`) for **My TorBox Sports Library** and on-demand replay streaming (works on **TorBox Standard** via torrents + auto-enables **Usenet** on **TorBox Pro** for deep 3–12 month replay retention)
- **Sports Replay Companion Enrichment** for `<30-day` Sports Replay catalogs and team series (streams on `sports-replay:*` and `team.*` remain untouched on Sports Replay)

## Catalogs Included (v2.0.0)

- **12-Month Archive Rows (TheSportsDB + TorBox):**
  - `Rugby Union (12m)` — Premiership Rugby, Top 14, URC, Champions Cup, Super Rugby, Six Nations, The Rugby Championship, Rugby World Cup
  - `Rugby League (12m)` — NRL, Super League
  - `UFC (12m)` — All numbered PPVs & Fight Nights
  - `NBA (12m)`
  - `NFL (12m)`
  - `Cricket (12m)` — Big Bash League, IPL
  - `Condensed & Highlights` — Condensed replays from My TorBox + matches with official YouTube highlights
  - `My TorBox Sports Library` — Your live TorBox cloud downloads enriched with TheSportsDB artwork
- **Recent (<30d) Sports Replay Companion Rows:**
  - `Rugby (Recent)` + dedicated competition rows, `Basketball (Recent)`, `American Football (Recent)`, `UFC / MMA (Recent)`, and `Rugby Teams` / `Basketball Teams` / `Football Teams`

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

## Local Testing & Manual KV Sync

```sh
# Unit tests (zero network calls)
npm test

# Sync 12-month archive & recent cache directly into Cloudflare KV from CLI
node scripts/sync-kv.mjs archive
node scripts/sync-kv.mjs all
```
