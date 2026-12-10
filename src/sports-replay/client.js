const DEFAULT_USER_AGENT = "SportsReplaySportsDBAddon/1.0 (+https://github.com/lachlan-droid/Rugby24-Addon)";

export function sportsReplayBaseUrl(manifestUrl) {
  const cleaned = String(manifestUrl || "").trim();
  if (!cleaned) throw new Error("SPORTS_REPLAY_MANIFEST secret is not configured");
  const withoutQuery = cleaned.split("?")[0];
  return withoutQuery.replace(/\/manifest\.json$/i, "").replace(/\/+$/, "");
}

export class SportsReplayClient {
  constructor({
    manifestUrl,
    fetchImpl = fetch,
    cacheStorage = typeof caches !== "undefined" ? caches.default : null,
    edgeCacheTtlSeconds = 300,
  } = {}) {
    this.baseUrl = sportsReplayBaseUrl(manifestUrl);
    this.fetchImpl = (...args) => fetchImpl(...args);
    this.cacheStorage = cacheStorage;
    this.edgeCacheTtlSeconds = edgeCacheTtlSeconds;
  }

  async fetchJsonCached(relativePath, ttlSeconds = this.edgeCacheTtlSeconds) {
    const targetUrl = `${this.baseUrl}/${relativePath.replace(/^\/+/, "")}`;
    const cacheKey = new Request(targetUrl, { method: "GET" });

    if (this.cacheStorage && ttlSeconds > 0) {
      try {
        const cached = await this.cacheStorage.match(cacheKey);
        if (cached) return await cached.json();
      } catch {
        // Ignore edge cache read errors in non-Worker environments
      }
    }

    const res = await this.fetchImpl(targetUrl, {
      headers: { "User-Agent": DEFAULT_USER_AGENT, Accept: "application/json" },
    });
    if (!res.ok) {
      throw new Error(`Sports Replay returned HTTP ${res.status} for ${relativePath}`);
    }
    const text = await res.text();
    const data = JSON.parse(text);

    if (this.cacheStorage && ttlSeconds > 0) {
      try {
        const toCache = new Response(text, {
          status: 200,
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": `public, max-age=${ttlSeconds}`,
          },
        });
        await this.cacheStorage.put(cacheKey, toCache);
      } catch {
        // Ignore edge cache write errors
      }
    }

    return data;
  }

  async getMovieCatalog(catalogId) {
    const data = await this.fetchJsonCached(`catalog/movie/${encodeURIComponent(catalogId)}.json`);
    return Array.isArray(data?.metas) ? data.metas : [];
  }

  async getSeriesCatalog(catalogId) {
    const data = await this.fetchJsonCached(`catalog/series/${encodeURIComponent(catalogId)}.json`);
    return Array.isArray(data?.metas) ? data.metas : [];
  }

  async getMovieMeta(itemId) {
    try {
      const data = await this.fetchJsonCached(`meta/movie/${encodeURIComponent(itemId)}.json`);
      return data?.meta || null;
    } catch {
      return null;
    }
  }

  async getSeriesMeta(seriesId) {
    try {
      const data = await this.fetchJsonCached(`meta/series/${encodeURIComponent(seriesId)}.json`);
      return data?.meta || null;
    } catch {
      return null;
    }
  }
}
