# Sports Replay+ (SportsDB) — Nuvio TV Companion Addon

A free-tier **Cloudflare Worker** companion addon for **Nuvio TV** that enriches **Sports Replay | Powered By LowDefPirate** with real-time **TheSportsDB** artwork, team badges, competition rows, and clean match metadata — while keeping **Sports Replay + TorBox** untouched for stream playback.

## What It Provides

- **Clean Nuvio TV catalogs & search (`movie` + `series`):**
  - **Rugby** (`All Rugby` + dedicated competition rows: Premiership Rugby, Top 14, URC, Champions Cup, Challenge Cup, Six Nations, Nations Championship, Super Rugby, Rugby Internationals, Rugby League)
  - **Basketball** (NBA, NCAA Men's Basketball, EuroLeague, WNBA)
  - **American Football** (NFL, NCAA Football)
  - **UFC / MMA**
  - **Team Series** (`Rugby Teams`, `Basketball Teams`, `Football Teams`) with square team badge cards and enriched episode lists that preserve exact Sports Replay episode IDs
- **Full TheSportsDB metadata cached in Cloudflare Workers KV:**
  - Stores full event & team metadata across 7 bundled KV keys (staying far below Cloudflare's 1,000 writes/day free tier)
  - Background Cron Trigger runs every 20 minutes to pre-enrich new games and teams
  - On-demand fallback enriches brand-new items immediately if opened before the next cron tick
- **Zero blank cards:** Uses TheSportsDB 16:9 `strThumb` artwork when available, and dynamically generates a crisp 1280×720 SVG match card with embedded team crests when an event thumbnail isn't uploaded yet
- **Nuvio TV–native metadata:** Populates `posterShape` (`landscape` for matches, `square` for teams), `landscapePoster`, `background`, `logo` (competition crest), `genres`, `releaseInfo`, `behaviorHints.defaultVideoId`, and tuned `Cache-Control` headers

---

## 5-Minute Cloudflare Workers Setup (Free Tier)

### 1. Install dependencies & log in to Cloudflare
```sh
npm install
npx wrangler login
```

### 2. Create the KV cache namespace
```sh
npx wrangler kv namespace create SPORTSDB_CACHE
```
Copy the returned `id` and replace `REPLACE_WITH_YOUR_KV_NAMESPACE_ID` in `wrangler.toml`.

### 3. Set your private Worker secrets
Never commit your personal Sports Replay URL to git. Store it as a Worker secret:

```sh
# Required: paste your personal manifest URL from Sports Replay (/configure)
npx wrangler secret put SPORTS_REPLAY_MANIFEST

# Optional (recommended): private path token so your Worker URL isn't guessable
npx wrangler secret put ADDON_TOKEN

# Optional: your personal/Patreon TheSportsDB API key (defaults to free key "123")
npx wrangler secret put SPORTSDB_API_KEY
```

### 4. Deploy!
```sh
npm run deploy
```

Wrangler prints your Worker URL (e.g., `https://sports-replay-sportsdb-addon.<your-subdomain>.workers.dev`).

Check cache status anytime at:
```text
https://sports-replay-sportsdb-addon.<your-subdomain>.workers.dev/<ADDON_TOKEN>/health
```
*(Omit `<ADDON_TOKEN>/` if you did not set `ADDON_TOKEN`.)*

---

## Install & Configure in Nuvio TV

1. Keep your existing **Sports Replay | Powered By LowDefPirate** addon installed (it continues to provide all TorBox streams).
2. In Nuvio TV, go to **Settings → Addons → Add Addon** and install:
   ```text
   https://sports-replay-sportsdb-addon.<your-subdomain>.workers.dev/<ADDON_TOKEN>/manifest.json
   ```
3. **Order matters:** Move **Sports Replay+ (SportsDB)** **above** **Sports Replay** in Nuvio's addon list so Nuvio uses this addon's metadata for all `sports-replay:` and `team.` items.
4. *(Recommended)* In **Settings → Home Layout**, hide the raw Sports Replay home rows and keep only the enriched **Sports Replay+ (SportsDB)** rows you care about (e.g., `Rugby`, `Premiership Rugby`, `Top 14`, `Basketball`, `Rugby Teams`).

---

## Local Development & Testing

```sh
# Run unit tests (zero network calls)
npm test

# Optional: configure local secrets in .dev.vars (gitignored)
cp .dev.vars.example .dev.vars

# Live dry-run check against Sports Replay + TheSportsDB (rugby, basketball, football, mma)
npm run test:live -- rugby 10
npm run test:live -- basketball 5

# Run the Worker locally with Wrangler
npm run dev
```

## Optional Automated Deploys via GitHub Actions

To auto-deploy whenever you push to `main`:
1. Make sure your real KV namespace `id` is set in `wrangler.toml`.
2. Add `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` to your GitHub repository's **Settings → Secrets and variables → Actions**.
