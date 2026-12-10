const TORBOX_API_BASE = "https://api.torbox.app/v1/api";
const TORBOX_SEARCH_BASE = "https://search-api.torbox.app";
const DEFAULT_USER_AGENT = "SportsReplaySportsDBAddon/2.0 (+https://github.com/lachlan-droid/Rugby24-Addon)";

const VIDEO_EXT_RE = /\.(?:mkv|mp4|m4v|ts|mov|avi|webm)$/i;
const SAMPLE_RE = /\bsample\b/i;

function decodeXmlEntities(value = "") {
  return String(value || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .trim();
}

export function extractInfoHashFromMagnet(magnet = "") {
  const match = String(magnet || "").match(/btih:([a-f0-9]{40}|[a-z2-7]{32})/i);
  return match ? match[1].toLowerCase() : "";
}

/**
 * Lightweight RSS XML parser for Torznab & Newznab search responses (zero dependencies).
 */
export function parseNabXml(xml = "", { kind = "torznab", sourceName = "TorBox Search" } = {}) {
  const items = [];
  const itemRe = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  for (const match of String(xml || "").matchAll(itemRe)) {
    const block = match[1];
    const tag = (name) => {
      const m = block.match(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)<\\/${name}>`, "i"));
      return m ? decodeXmlEntities(m[1]) : "";
    };

    const title = tag("title");
    if (!title) continue;
    const link = tag("link");
    const guid = tag("guid");
    const pubDate = tag("pubDate");
    const enclosureMatch = block.match(/<enclosure\b[^>]*>/i)?.[0] || "";
    const encUrl = decodeXmlEntities(enclosureMatch.match(/\burl=["']([^"']+)["']/i)?.[1] || "");
    const encLen = Number(enclosureMatch.match(/\blength=["'](\d+)["']/i)?.[1] || 0);

    const attrs = {};
    const attrRe = /<(?:torznab|newznab):attr\b[^>]*\bname=["']([^"']+)["'][^>]*\bvalue=["']([^"']*)["'][^>]*\/?>/gi;
    for (const a of block.matchAll(attrRe)) {
      attrs[a[1].toLowerCase()] = decodeXmlEntities(a[2]);
    }

    const size = Number(attrs.size || tag("size") || encLen || 0);
    const seeders = Number(attrs.seeders || 0);
    const magnetUrl = attrs.magneturl || (link.startsWith("magnet:") ? link : encUrl.startsWith("magnet:") ? encUrl : "");
    const infoHash = (attrs.infohash || extractInfoHashFromMagnet(magnetUrl) || "").toLowerCase();
    const downloadUrl = kind === "newznab"
      ? (encUrl || link)
      : (magnetUrl || (infoHash ? `magnet:?xt=urn:btih:${infoHash}&dn=${encodeURIComponent(title)}` : (encUrl || link)));

    if (!downloadUrl && !infoHash) continue;

    items.push({
      kind: kind === "newznab" ? "usenet" : "torrent",
      sourceName,
      title,
      downloadUrl,
      infoHash,
      guid,
      size: Number.isFinite(size) ? size : 0,
      seeders: Number.isFinite(seeders) ? seeders : 0,
      pubDate,
      cached: false,
    });
  }
  return items;
}

export function pickBestVideoFile(files = []) {
  const list = Array.isArray(files) ? files : [];
  const videos = list.filter((f) => {
    const name = String(f?.short_name || f?.name || "");
    return VIDEO_EXT_RE.test(name) && !SAMPLE_RE.test(name);
  });
  const pool = videos.length ? videos : list;
  if (!pool.length) return null;
  return [...pool].sort((a, b) => Number(b?.size || 0) - Number(a?.size || 0))[0];
}

export function normalizeDownloadKind(raw = "") {
  const k = String(raw || "").toLowerCase();
  if (k === "usenet") return "usenet";
  if (k === "webdl" || k === "web") return "webdl";
  return "torrents";
}

export function parseCustomIndexers(rawJson = "") {
  if (!rawJson) return [];
  try {
    const parsed = JSON.parse(rawJson);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item.url === "string" && item.url.startsWith("http"))
      .map((item) => ({
        name: String(item.name || "Custom Indexer"),
        url: item.url.replace(/\/+$/, ""),
        apiKey: String(item.apiKey || ""),
        kind: item.kind === "torznab" ? "torznab" : "newznab",
      }));
  } catch {
    return [];
  }
}

export function attachIndexerApiKey(rawUrl = "", customIndexers = [], fallbackApiKey = "") {
  if (!rawUrl) return "";
  try {
    const u = new URL(rawUrl);
    if (u.searchParams.has("apikey")) return u.href;
    const host = u.hostname.toLowerCase();
    const matched = (Array.isArray(customIndexers) ? customIndexers : []).find((idx) => {
      try {
        return new URL(idx.url).hostname.toLowerCase() === host && idx.apiKey;
      } catch {
        return false;
      }
    });
    const key = matched?.apiKey || String(fallbackApiKey || "").trim();
    if (key) u.searchParams.set("apikey", key);
    return u.href;
  } catch {
    return String(rawUrl || "");
  }
}

export class TorBoxClient {
  constructor({
    apiKey,
    fetchImpl = fetch,
    apiBase = TORBOX_API_BASE,
    searchBase = TORBOX_SEARCH_BASE,
    customIndexers = [],
    pollDelayMs = 1000,
  } = {}) {
    this.apiKey = String(apiKey || "").trim();
    this.fetchImpl = (...args) => fetchImpl(...args);
    this.apiBase = apiBase.replace(/\/+$/, "");
    this.searchBase = searchBase.replace(/\/+$/, "");
    this.customIndexers = Array.isArray(customIndexers) ? customIndexers : [];
    this.pollDelayMs = Math.max(Number(pollDelayMs || 0), 0);
  }

  get isConfigured() {
    return Boolean(this.apiKey);
  }

  async apiJson(path, { method = "GET", params = null, body = null } = {}) {
    if (!this.isConfigured) return null;
    const url = new URL(`${this.apiBase}/${path.replace(/^\/+/, "")}`);
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
      }
    }
    const headers = {
      Authorization: `Bearer ${this.apiKey}`,
      Accept: "application/json",
      "User-Agent": DEFAULT_USER_AGENT,
    };
    const res = await this.fetchImpl(url.href, { method, headers, body });
    if (!res.ok) return null;
    const json = await res.json().catch(() => null);
    if (!json || json.success === false) return null;
    return json.data ?? null;
  }

  async getUserInfo() {
    const data = await this.apiJson("user/me", { params: { settings: "false" } });
    if (!data) return null;
    const planNum = Number(data.plan ?? 0);
    // TorBox plan codes: 0 = Free, 1 = Essential, 2 = Pro, 3 = Standard
    const planName = planNum === 2 ? "Pro" : planNum === 3 ? "Standard" : planNum === 1 ? "Essential" : "Free";
    return {
      plan: planNum,
      planName,
      isSubscribed: Boolean(data.is_subscribed),
      usenetEnabled: planNum === 2,
    };
  }

  async listMyDownloads({ limit = 250 } = {}) {
    const data = await this.apiJson("downloads/mylist", {
      params: { files: "true", limit },
    });
    if (Array.isArray(data)) return data;

    // Fallback: query torrents + usenet + webdl lists separately if unified endpoint unavailable
    const [torrents, usenet, webdl] = await Promise.all([
      this.apiJson("torrents/mylist", { params: { limit } }),
      this.apiJson("usenet/mylist", { params: { limit } }),
      this.apiJson("webdl/mylist", { params: { limit } }),
    ]);
    const combined = [];
    for (const t of Array.isArray(torrents) ? torrents : []) combined.push({ ...t, download_type: "torrent" });
    for (const u of Array.isArray(usenet) ? usenet : []) combined.push({ ...u, download_type: "usenet" });
    for (const w of Array.isArray(webdl) ? webdl : []) combined.push({ ...w, download_type: "webdl" });
    return combined;
  }

  async searchMyDownloads(query, { limit = 25 } = {}) {
    if (!query) return [];
    const data = await this.apiJson("downloads/search", {
      params: { query, files: "true", limit },
    });
    return Array.isArray(data) ? data : [];
  }

  async checkCachedTorrents(hashes = []) {
    const clean = [...new Set(hashes.map((h) => String(h || "").toLowerCase()).filter(Boolean))].slice(0, 100);
    if (!clean.length) return new Set();
    const data = await this.apiJson("torrents/checkcached", {
      params: { hash: clean.join(","), format: "list" },
    });
    const cachedSet = new Set();
    if (Array.isArray(data)) {
      for (const entry of data) {
        if (entry?.hash) cachedSet.add(String(entry.hash).toLowerCase());
      }
    } else if (data && typeof data === "object") {
      for (const key of Object.keys(data)) cachedSet.add(key.toLowerCase());
    }
    return cachedSet;
  }

  async checkCachedUsenet(hashes = []) {
    const clean = [...new Set(hashes.map((h) => String(h || "").toLowerCase()).filter(Boolean))].slice(0, 100);
    if (!clean.length) return new Set();
    const data = await this.apiJson("usenet/checkcached", {
      params: { hash: clean.join(","), format: "list" },
    });
    const cachedSet = new Set();
    if (Array.isArray(data)) {
      for (const entry of data) {
        if (entry?.hash) cachedSet.add(String(entry.hash).toLowerCase());
      }
    } else if (data && typeof data === "object") {
      for (const key of Object.keys(data)) cachedSet.add(key.toLowerCase());
    }
    return cachedSet;
  }

  async searchNabEndpoint({ baseUrl, apiKey, query, kind, sourceName }) {
    if (!baseUrl || !query) return [];
    const url = new URL(baseUrl);
    url.searchParams.set("t", "search");
    url.searchParams.set("q", query);
    if (apiKey) url.searchParams.set("apikey", apiKey);

    try {
      const res = await this.fetchImpl(url.href, {
        headers: {
          Accept: "application/rss+xml, application/xml, text/xml, application/json",
          "User-Agent": DEFAULT_USER_AGENT,
        },
      });
      if (!res.ok) return [];
      const text = await res.text();
      return parseNabXml(text, { kind, sourceName });
    } catch {
      return [];
    }
  }

  async searchReplays(queries = [], { includeUsenet = false, enableTorBoxSearch = false } = {}) {
    if (!this.isConfigured || !queries.length) return [];

    const endpoints = [];
    if (enableTorBoxSearch) {
      endpoints.push({
        baseUrl: `${this.searchBase}/torznab/api`,
        apiKey: this.apiKey,
        kind: "torznab",
        sourceName: "TorBox Torrents",
      });
      if (includeUsenet) {
        endpoints.push({
          baseUrl: `${this.searchBase}/newznab/api`,
          apiKey: this.apiKey,
          kind: "newznab",
          sourceName: "TorBox Usenet",
        });
      }
    }
    for (const custom of this.customIndexers) {
      if (custom.kind === "newznab" && !includeUsenet) continue;
      endpoints.push({
        baseUrl: custom.url,
        apiKey: custom.apiKey,
        kind: custom.kind,
        sourceName: custom.name,
      });
    }
    if (!endpoints.length) return [];

    const primaryQueries = queries.slice(0, 2);
    const promises = [];
    for (const q of primaryQueries) {
      for (const ep of endpoints) {
        promises.push(this.searchNabEndpoint({ ...ep, query: q }));
      }
    }
    const batches = await Promise.all(promises);
    const merged = batches.flat();

    // Deduplicate by infoHash or normalized title
    const seen = new Set();
    const deduped = [];
    for (const item of merged) {
      const key = item.infoHash || `${item.kind}:${item.title.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      deduped.push(item);
    }

    // Batch check TorBox instant cache status
    const torrentHashes = deduped.filter((i) => i.kind === "torrent" && i.infoHash).map((i) => i.infoHash);
    const usenetHashes = deduped.filter((i) => i.kind === "usenet" && i.infoHash).map((i) => i.infoHash);
    const [cachedTorrents, cachedUsenet] = await Promise.all([
      this.checkCachedTorrents(torrentHashes),
      includeUsenet ? this.checkCachedUsenet(usenetHashes) : Promise.resolve(new Set()),
    ]);

    return deduped.map((item) => ({
      ...item,
      cached: item.kind === "torrent"
        ? cachedTorrents.has(item.infoHash)
        : cachedUsenet.has(item.infoHash),
    }));
  }

  /**
   * Requests a temporary 3-hour TorBox CDN URL server-side so TORBOX_API_KEY never leaves the Worker.
   */
  async requestDownloadUrl(kind, downloadId, fileId, userIp = "") {
    if (!this.isConfigured || !downloadId) return "";
    const normalized = normalizeDownloadKind(kind);
    const idParam = normalized === "usenet"
      ? "usenet_id"
      : normalized === "webdl"
        ? "web_id"
        : "torrent_id";

    const url = new URL(`${this.apiBase}/${normalized}/requestdl`);
    url.searchParams.set("token", this.apiKey);
    url.searchParams.set(idParam, String(downloadId));
    if (fileId !== undefined && fileId !== null && fileId !== "") {
      url.searchParams.set("file_id", String(fileId));
    }
    if (userIp) url.searchParams.set("user_ip", userIp);

    const res = await this.fetchImpl(url.href, {
      headers: { Accept: "application/json", "User-Agent": DEFAULT_USER_AGENT },
    });
    if (!res.ok) return "";
    const json = await res.json().catch(() => null);
    if (!json?.success || typeof json.data !== "string") return "";
    return json.data;
  }

  async waitForReadyDownload(endpoint, id, { attempts = 3 } = {}) {
    for (let i = 0; i < attempts; i += 1) {
      const details = await this.apiJson(endpoint, {
        params: { id, bypass_cache: "true" },
      });
      const item = Array.isArray(details) ? details[0] : details;
      const videoFile = pickBestVideoFile(item?.files);
      if (videoFile && (item?.download_finished || item?.download_present)) {
        return { item, videoFile };
      }
      if (i + 1 < attempts && this.pollDelayMs > 0) {
        await new Promise((r) => setTimeout(r, this.pollDelayMs));
      }
    }
    return { item: null, videoFile: null };
  }

  async addAndResolveTorrent(magnet, userIp = "") {
    if (!this.isConfigured || !magnet) return { status: "error", message: "Missing magnet" };
    const form = new FormData();
    form.set("magnet", magnet);
    form.set("seed", "1");

    const created = await this.apiJson("torrents/createtorrent", { method: "POST", body: form });
    const torrentId = created?.torrent_id;
    if (!torrentId) return { status: "error", message: "Could not add torrent to TorBox" };

    const { videoFile } = await this.waitForReadyDownload("torrents/mylist", torrentId, { attempts: 2 });
    if (!videoFile) {
      return { status: "queued", torrentId, message: "Added to TorBox queue — retry in a moment once cached." };
    }
    const cdnUrl = await this.requestDownloadUrl("torrents", torrentId, videoFile.id, userIp);
    return cdnUrl ? { status: "ready", url: cdnUrl } : { status: "queued", torrentId };
  }

  async addAndResolveUsenet(nzbUrl, userIp = "") {
    if (!this.isConfigured || !nzbUrl) return { status: "error", message: "Missing NZB URL" };
    const form = new FormData();
    form.set("link", nzbUrl);

    const created = await this.apiJson("usenet/createusenetdownload", { method: "POST", body: form });
    const usenetId = created?.usenetdownload_id || created?.usenet_id;
    if (!usenetId) return { status: "error", message: "Could not add Usenet download to TorBox" };

    const { videoFile } = await this.waitForReadyDownload("usenet/mylist", usenetId, { attempts: 3 });
    if (!videoFile) {
      return { status: "queued", usenetId, message: "Downloading via TorBox Usenet — click play again in ~20 seconds." };
    }
    const cdnUrl = await this.requestDownloadUrl("usenet", usenetId, videoFile.id, userIp);
    return cdnUrl ? { status: "ready", url: cdnUrl } : { status: "queued", usenetId };
  }
}
