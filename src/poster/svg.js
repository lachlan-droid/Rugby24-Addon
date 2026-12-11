import { SPORTS_CONFIG } from "../sportsdb/aliases.js";

function escapeXml(value = "") {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function teamInitials(name = "") {
  const words = String(name || "")
    .replace(/[^A-Za-z0-9 ]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return "VS";
  if (words.length === 1) return words[0].slice(0, 3).toUpperCase();
  return words.slice(0, 3).map((w) => w[0]).join("").toUpperCase();
}

function truncateText(value = "", maxLen = 28) {
  const str = String(value || "").trim();
  if (str.length <= maxLen) return str;
  return `${str.slice(0, maxLen - 1).trim()}…`;
}

export async function fetchBadgeDataUri(badgeUrl, fetchImpl = fetch, size = "small") {
  if (!badgeUrl || !/^https?:\/\//i.test(badgeUrl)) return "";
  // Append /small for TheSportsDB r2 images (250px, ~10-15KB) to keep SVG lightweight and fast.
  const optimizedUrl = /r2\.thesportsdb\.com\/images\/media\//i.test(badgeUrl) && !/\/(?:small|medium|tiny)$/i.test(badgeUrl)
    ? `${badgeUrl}/${size}`
    : badgeUrl;
  try {
    const res = await fetchImpl(optimizedUrl);
    if (!res.ok) return "";
    const contentType = (res.headers.get("content-type") || "image/png").split(";")[0].trim();
    if (!contentType.startsWith("image/")) return "";
    const buf = await res.arrayBuffer();
    if (!buf.byteLength || buf.byteLength > 600_000) return "";
    return `data:${contentType};base64,${arrayBufferToBase64(buf)}`;
  } catch {
    return "";
  }
}

function renderShieldFallback(cx, cy, label, accent) {
  const initials = escapeXml(teamInitials(label));
  return `
    <g transform="translate(${cx - 95}, ${cy - 95})">
      <rect x="0" y="0" width="190" height="190" rx="36" fill="#1e293b" stroke="${accent}" stroke-width="4" stroke-opacity="0.7" />
      <text x="95" y="114" text-anchor="middle" fill="#f8fafc" font-family="system-ui, -apple-system, Segoe UI, Roboto, sans-serif" font-size="64" font-weight="800" letter-spacing="2">${initials}</text>
    </g>
  `;
}

function renderBadgeOrShield(cx, cy, dataUri, teamName, accent) {
  if (dataUri) {
    return `
      <g>
        <circle cx="${cx}" cy="${cy}" r="112" fill="#0f172a" fill-opacity="0.55" stroke="${accent}" stroke-opacity="0.35" stroke-width="3" />
        <image x="${cx - 95}" y="${cy - 95}" width="190" height="190" preserveAspectRatio="xMidYMid meet" href="${dataUri}" />
      </g>
    `;
  }
  return renderShieldFallback(cx, cy, teamName, accent);
}

/**
 * Generates a crisp 1280x720 (16:9) TV-friendly SVG match card with embedded base64 team badges.
 */
export function buildMatchPosterSvg({
  sportKey = "rugby",
  competition = "",
  homeTeam = "",
  awayTeam = "",
  title = "",
  date = "",
  round = "",
  venue = "",
  homeBadgeDataUri = "",
  awayBadgeDataUri = "",
  leagueBadgeDataUri = "",
} = {}) {
  const accent = SPORTS_CONFIG[sportKey]?.accentColor || "#10b981";
  const sportLabel = SPORTS_CONFIG[sportKey]?.sportLabel || "Sports";
  const pillText = escapeXml(truncateText(competition || sportLabel, 44).toUpperCase());
  const footerParts = [date, round ? (/^\d+$/.test(String(round)) ? `Round ${round}` : String(round)) : "", truncateText(venue, 32)].filter(Boolean);
  const footerText = escapeXml(footerParts.join("  •  ") || sportLabel);

  const isSingleHeadline = !homeTeam || !awayTeam;
  const centerContent = isSingleHeadline
    ? `
      ${leagueBadgeDataUri ? `<image x="545" y="180" width="190" height="190" preserveAspectRatio="xMidYMid meet" href="${leagueBadgeDataUri}" />` : ""}
      <text x="640" y="${leagueBadgeDataUri ? 445 : 375}" text-anchor="middle" fill="#f8fafc" font-family="system-ui, -apple-system, Segoe UI, Roboto, sans-serif" font-size="56" font-weight="800">${escapeXml(truncateText(title || competition || sportLabel, 34))}</text>
    `
    : `
      ${renderBadgeOrShield(340, 320, homeBadgeDataUri, homeTeam, accent)}
      ${renderBadgeOrShield(940, 320, awayBadgeDataUri, awayTeam, accent)}

      <g transform="translate(640, 320)">
        <circle cx="0" cy="0" r="46" fill="#0f172a" stroke="${accent}" stroke-width="4" />
        <text x="0" y="13" text-anchor="middle" fill="${accent}" font-family="system-ui, -apple-system, Segoe UI, Roboto, sans-serif" font-size="34" font-weight="900" letter-spacing="2">VS</text>
      </g>

      <text x="340" y="492" text-anchor="middle" fill="#f8fafc" font-family="system-ui, -apple-system, Segoe UI, Roboto, sans-serif" font-size="34" font-weight="800">${escapeXml(truncateText(homeTeam, 22))}</text>
      <text x="940" y="492" text-anchor="middle" fill="#f8fafc" font-family="system-ui, -apple-system, Segoe UI, Roboto, sans-serif" font-size="34" font-weight="800">${escapeXml(truncateText(awayTeam, 22))}</text>
    `;

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0b1120" />
      <stop offset="50%" stop-color="#111827" />
      <stop offset="100%" stop-color="#090d16" />
    </linearGradient>
    <radialGradient id="glowLeft" cx="26%" cy="45%" r="36%">
      <stop offset="0%" stop-color="${accent}" stop-opacity="0.22" />
      <stop offset="100%" stop-color="${accent}" stop-opacity="0" />
    </radialGradient>
    <radialGradient id="glowRight" cx="74%" cy="45%" r="36%">
      <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.16" />
      <stop offset="100%" stop-color="#38bdf8" stop-opacity="0" />
    </radialGradient>
  </defs>

  <rect width="1280" height="720" fill="url(#bg)" />
  <rect width="1280" height="720" fill="url(#glowLeft)" />
  <rect width="1280" height="720" fill="url(#glowRight)" />
  <rect x="0" y="0" width="1280" height="10" fill="${accent}" />

  <g transform="translate(640, 92)">
    <rect x="-340" y="-32" width="680" height="60" rx="30" fill="#1e293b" fill-opacity="0.88" stroke="${accent}" stroke-opacity="0.55" stroke-width="2" />
    <text x="0" y="9" text-anchor="middle" fill="#e2e8f0" font-family="system-ui, -apple-system, Segoe UI, Roboto, sans-serif" font-size="26" font-weight="700" letter-spacing="2.5">${pillText}</text>
  </g>

  ${centerContent}

  <line x1="160" y1="576" x2="1120" y2="576" stroke="#334155" stroke-width="2" stroke-opacity="0.8" />
  <text x="640" y="636" text-anchor="middle" fill="#94a3b8" font-family="system-ui, -apple-system, Segoe UI, Roboto, sans-serif" font-size="28" font-weight="600" letter-spacing="1">${footerText}</text>
</svg>`;
}

const GOLD = "#d4af5a";
const CARD_FONT = "Oswald, sans-serif";

function cardTeamSide(cx, cy, dataUri, teamName) {
  if (dataUri) {
    return `<image x="${cx - 150}" y="${cy - 150}" width="300" height="300" preserveAspectRatio="xMidYMid meet" href="${dataUri}" />`;
  }
  const initials = escapeXml(teamInitials(String(teamName || "").replace(/\b(?:women'?s?|u-?\s?(?:18|19|20|21|23)s?)\b/gi, " ")));
  return `
    <circle cx="${cx}" cy="${cy}" r="128" fill="#111111" stroke="${GOLD}" stroke-width="5" />
    <text x="${cx}" y="${cy + 34}" text-anchor="middle" fill="#f5f5f5" font-family="${CARD_FONT}" font-size="100" font-weight="600" letter-spacing="3">${initials}</text>
    <text x="${cx}" y="${cy + 205}" text-anchor="middle" fill="#f5f5f5" font-family="${CARD_FONT}" font-size="40" font-weight="600" letter-spacing="1">${escapeXml(truncateText(teamName, 24).toUpperCase())}</text>`;
}

function cardCompetition(cx, cy, dataUri, competition) {
  if (dataUri) {
    return `
    <rect x="${cx - 110}" y="${cy - 72}" width="220" height="144" fill="#000000" />
    <image x="${cx - 100}" y="${cy - 66}" width="200" height="132" preserveAspectRatio="xMidYMid meet" href="${dataUri}" />`;
  }
  const label = escapeXml(truncateText(competition, 26).toUpperCase());
  if (!label) return "";
  const width = Math.min(560, Math.max(180, label.length * 22 + 60));
  return `
    <rect x="${cx - width / 2}" y="${cy - 34}" width="${width}" height="68" fill="#000000" />
    <text x="${cx}" y="${cy + 14}" text-anchor="middle" fill="${GOLD}" font-family="${CARD_FONT}" font-size="40" font-weight="600" letter-spacing="3">${label}</text>`;
}

/**
 * 1280x720 match card in the style of TheSportsDB thumbnails: black card, gold top rule and
 * centre line, rugby-ball emblem, team badges either side and the competition logo below.
 * Used for games TheSportsDB has no thumbnail for.
 */
export function buildRugbyCardSvg({
  competition = "",
  homeTeam = "",
  awayTeam = "",
  homeBadgeDataUri = "",
  awayBadgeDataUri = "",
  leagueBadgeDataUri = "",
} = {}) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
  <defs>
    <linearGradient id="rule" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="${GOLD}" stop-opacity="0.15" />
      <stop offset="0.5" stop-color="#f1d58c" />
      <stop offset="1" stop-color="${GOLD}" stop-opacity="0.15" />
    </linearGradient>
    <linearGradient id="spine" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${GOLD}" />
      <stop offset="1" stop-color="${GOLD}" stop-opacity="0.35" />
    </linearGradient>
  </defs>
  <rect width="1280" height="720" fill="#000000" />
  <rect x="0" y="0" width="1280" height="6" fill="url(#rule)" />
  <rect x="638.5" y="6" width="3" height="714" fill="url(#spine)" />

  ${cardTeamSide(320, 330, homeBadgeDataUri, homeTeam)}
  ${cardTeamSide(960, 330, awayBadgeDataUri, awayTeam)}

  <g transform="translate(640 330)">
    <circle r="64" fill="#000000" stroke="${GOLD}" stroke-width="4" />
    <circle r="54" fill="none" stroke="${GOLD}" stroke-opacity="0.35" stroke-width="2" />
    <g transform="rotate(-35)" stroke="#e8e8e8" fill="none" stroke-linecap="round">
      <ellipse rx="36" ry="21" stroke-width="4" />
      <line x1="-14" y1="0" x2="14" y2="0" stroke-width="3" />
      <line x1="-8" y1="-5" x2="-8" y2="5" stroke-width="3" />
      <line x1="0" y1="-5" x2="0" y2="5" stroke-width="3" />
      <line x1="8" y1="-5" x2="8" y2="5" stroke-width="3" />
    </g>
  </g>

  ${cardCompetition(640, 590, leagueBadgeDataUri, competition)}
</svg>`;
}
