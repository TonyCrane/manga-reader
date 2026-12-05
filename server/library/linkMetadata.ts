import dns from "node:dns/promises";
import net from "node:net";
import sharp from "sharp";
import { db } from "./database";
import { requestViaProxy, resolveProxyForUrl } from "../shared/proxyFetch";

export interface ParsedLinkMetadata {
  url: string;
  title: string;
  icon: string | null;
  parsed: boolean;
}

const maxHtmlBytes = 256 * 1024;
const maxIconBytes = 256 * 1024;
const maxIcoDataBytes = 24 * 1024;
const maxRedirects = 5;
const fetchTimeoutMs = 10000;
const iconTimeoutMs = 6000;

const browserUserAgent =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const blockedHostnames = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "metadata.google.internal",
  "metadata",
]);

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (
    parts.length !== 4 ||
    parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)
  ) {
    return true;
  }
  const [a, b] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

function isPrivateIpv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower === "::" || lower === "::1") {
    return true;
  }
  if (lower.startsWith("::ffff:")) {
    const mapped = lower.slice("::ffff:".length);
    if (net.isIPv4(mapped)) {
      return isPrivateIpv4(mapped);
    }
  }
  return (
    lower.startsWith("fc") ||
    lower.startsWith("fd") ||
    lower.startsWith("fe8") ||
    lower.startsWith("fe9") ||
    lower.startsWith("fea") ||
    lower.startsWith("feb") ||
    lower.startsWith("ff")
  );
}

function isPrivateIp(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) {
    return isPrivateIpv4(ip);
  }
  if (version === 6) {
    return isPrivateIpv6(ip);
  }
  return true;
}

export function normalizeExternalUrl(raw: string): URL {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error("请输入链接地址");
  }
  const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new Error("请输入有效的网页链接");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("仅支持 http 或 https 链接");
  }
  if (!parsed.hostname || parsed.username || parsed.password) {
    throw new Error("请输入有效的网页链接");
  }
  return parsed;
}

function isFakeIpRange(ip: string): boolean {
  if (net.isIP(ip) !== 4) {
    return false;
  }
  const parts = ip.split(".").map(Number);
  return parts[0] === 198 && (parts[1] === 18 || parts[1] === 19);
}

async function assertPublicUrl(url: URL, proxied: boolean): Promise<void> {
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    !host ||
    blockedHostnames.has(host) ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    throw new Error("不允许访问内网或本地地址");
  }
  if (net.isIP(host)) {
    if (isPrivateIp(host)) {
      throw new Error("不允许访问内网或本地地址");
    }
    return;
  }
  let addresses: { address: string }[];
  try {
    addresses = await dns.lookup(host, { all: true });
  } catch (error) {
    // When routing through an outbound proxy, the proxy may resolve DNS remotely.
    if (proxied) {
      return;
    }
    throw error;
  }
  if (!addresses.length) {
    if (proxied) {
      return;
    }
    throw new Error("无法解析该域名");
  }
  for (const entry of addresses) {
    if (proxied && isFakeIpRange(entry.address)) {
      continue;
    }
    if (isPrivateIp(entry.address)) {
      throw new Error("不允许访问内网或本地地址");
    }
  }
}

async function fetchPublic(
  initialUrl: URL,
  accept: string,
  timeoutMs: number,
  maxBytes: number,
): Promise<{ finalUrl: URL; contentType: string; buffer: Buffer } | null> {
  let current = initialUrl;
  const headers = {
    "User-Agent": browserUserAgent,
    Accept: accept,
    "Accept-Language": "zh-CN,zh;q=0.9,ja;q=0.8,en;q=0.7",
  };
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const proxy = resolveProxyForUrl(current);
    await assertPublicUrl(current, Boolean(proxy));

    if (proxy) {
      const response = await requestViaProxy(current, proxy, {
        headers,
        timeoutMs,
        maxBytes,
      });
      if (!response) {
        return null;
      }
      if (
        response.status >= 300 &&
        response.status < 400 &&
        response.location
      ) {
        const next = new URL(response.location, current);
        if (next.protocol !== "http:" && next.protocol !== "https:") {
          return null;
        }
        current = next;
        continue;
      }
      return {
        finalUrl: current,
        contentType: response.contentType,
        buffer: response.buffer,
      };
    }

    const response = await fetch(current, {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
      headers,
    });
    if (
      response.status >= 300 &&
      response.status < 400 &&
      response.headers.get("location")
    ) {
      await response.body?.cancel();
      const next = new URL(response.headers.get("location")!, current);
      if (next.protocol !== "http:" && next.protocol !== "https:") {
        return null;
      }
      current = next;
      continue;
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      return null;
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        if (!value) {
          continue;
        }
        const remaining = maxBytes - total;
        if (remaining <= 0) {
          await reader.cancel();
          break;
        }
        chunks.push(
          value.byteLength > remaining ? value.subarray(0, remaining) : value,
        );
        total += Math.min(value.byteLength, remaining);
      }
    } finally {
      reader.releaseLock();
    }
    return {
      finalUrl: current,
      contentType: response.headers.get("content-type") || "",
      buffer: Buffer.concat(chunks),
    };
  }
  return null;
}

const namedEntities: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  mdash: "—",
  ndash: "–",
  middot: "·",
  copy: "©",
};

function decodeHtmlEntities(text: string): string {
  return text.replace(
    /&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi,
    (match, entity: string) => {
      const lower = entity.toLowerCase();
      if (lower.startsWith("#x")) {
        const code = Number.parseInt(lower.slice(2), 16);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : match;
      }
      if (lower.startsWith("#")) {
        const code = Number.parseInt(lower.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : match;
      }
      return namedEntities[lower] ?? match;
    },
  );
}

function cleanText(raw: string): string {
  return decodeHtmlEntities(raw).replace(/\s+/g, " ").trim();
}

function parseAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const pattern =
    /([a-zA-Z0-9:_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(tag))) {
    const key = match[1].toLowerCase();
    attrs[key] = match[2] ?? match[3] ?? match[4] ?? "";
  }
  return attrs;
}

const junkTitles = [
  /^just a moment/i,
  /^attention required/i,
  /^access denied/i,
  /^403 forbidden/i,
  /^404 not found/i,
  /^checking your browser/i,
  /^verify you are human/i,
  /^loading/i,
];

function isUsableTitle(title: string): boolean {
  const cleaned = title.trim();
  if (!cleaned || cleaned.length < 2) {
    return false;
  }
  return !junkTitles.some((pattern) => pattern.test(cleaned));
}

function extractHtmlMetadata(html: string, baseUrl: URL) {
  let ogTitle = "";
  let twitterTitle = "";
  let pageTitle = "";

  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (titleMatch) {
    pageTitle = cleanText(titleMatch[1]);
  }

  const metaRegex = /<meta\b[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = metaRegex.exec(html))) {
    const attrs = parseAttributes(match[0]);
    const content = attrs.content ? cleanText(attrs.content) : "";
    if (!content) {
      continue;
    }
    const prop = (attrs.property || attrs.name || "").toLowerCase();
    if (prop === "og:title" && !ogTitle) {
      ogTitle = content;
    } else if (prop === "twitter:title" && !twitterTitle) {
      twitterTitle = content;
    }
  }

  const iconCandidates: { url: URL; priority: number }[] = [];
  const linkRegex = /<link\b[^>]*>/gi;
  while ((match = linkRegex.exec(html))) {
    const attrs = parseAttributes(match[0]);
    const rel = (attrs.rel || "").toLowerCase();
    const href = attrs.href?.trim();
    if (!href || !rel) {
      continue;
    }
    const tokens = rel.split(/\s+/);
    let priority = 0;
    if (tokens.includes("icon")) {
      priority = attrs.type === "image/svg+xml" ? 5 : 4;
    } else if (tokens.includes("apple-touch-icon")) {
      priority = 3;
    } else if (tokens.includes("shortcut")) {
      priority = 2;
    }
    if (!priority) {
      continue;
    }
    try {
      const resolved = new URL(href, baseUrl);
      if (resolved.protocol === "http:" || resolved.protocol === "https:") {
        iconCandidates.push({ url: resolved, priority });
      }
    } catch {
      // Ignore malformed icon URLs.
    }
  }
  iconCandidates.sort((a, b) => b.priority - a.priority);
  try {
    iconCandidates.push({
      url: new URL("/favicon.ico", baseUrl.origin),
      priority: 1,
    });
  } catch {
    // Ignore.
  }

  const title =
    [ogTitle, twitterTitle, pageTitle].find((value) => isUsableTitle(value)) ||
    "";

  const seen = new Set<string>();
  const icons = iconCandidates
    .map((item) => item.url)
    .filter((url) => {
      const key = url.href;
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    })
    .slice(0, 4);

  return { title, icons };
}

function isIcoBuffer(buffer: Buffer): boolean {
  return (
    buffer.length >= 4 &&
    buffer[0] === 0x00 &&
    buffer[1] === 0x00 &&
    buffer[2] === 0x01 &&
    buffer[3] === 0x00
  );
}

async function fetchIconDataUri(candidates: URL[]): Promise<string | null> {
  for (const candidate of candidates) {
    try {
      const fetched = await fetchPublic(
        candidate,
        "image/avif,image/webp,image/png,image/svg+xml,image/x-icon,image/*;q=0.8",
        iconTimeoutMs,
        maxIconBytes,
      );
      if (!fetched || !fetched.buffer.length) {
        continue;
      }
      const type = fetched.contentType.toLowerCase();
      if (type.includes("text/html") || type.includes("application/json")) {
        continue;
      }
      if (isIcoBuffer(fetched.buffer)) {
        if (fetched.buffer.length <= maxIcoDataBytes) {
          return `data:image/x-icon;base64,${fetched.buffer.toString("base64")}`;
        }
        continue;
      }
      const normalized = await sharp(fetched.buffer, { density: 144 })
        .resize(32, 32, {
          fit: "contain",
          background: { r: 0, g: 0, b: 0, alpha: 0 },
        })
        .webp({ quality: 86 })
        .toBuffer();
      if (normalized.length <= maxIcoDataBytes) {
        return `data:image/webp;base64,${normalized.toString("base64")}`;
      }
    } catch {
      // Try next candidate.
    }
  }
  return null;
}

export function fallbackTitleForUrl(url: URL): string {
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const segments = url.pathname
    .split("/")
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    })
    .filter(Boolean);

  if (host === "pixiv.net" || host.endsWith(".pixiv.net")) {
    if (segments[0] === "users" && segments[1]) {
      return `Pixiv · ${segments[1]}`;
    }
    return "Pixiv";
  }
  if (host === "x.com" || host === "twitter.com") {
    if (
      segments[0] &&
      !["home", "explore", "search", "i"].includes(segments[0])
    ) {
      return `X (@${segments[0].replace(/^@/, "")})`;
    }
    return "X";
  }
  if (host.endsWith(".fanbox.cc")) {
    const creator = host.slice(0, -".fanbox.cc".length);
    return creator ? `FANBOX · ${creator}` : "FANBOX";
  }
  if (host === "fanbox.cc") {
    const creator = segments[0]?.replace(/^@/, "");
    return creator ? `FANBOX · ${creator}` : "FANBOX";
  }
  if (host === "skeb.jp") {
    const creator = segments[0]?.replace(/^@/, "");
    return creator ? `Skeb (@${creator})` : "Skeb";
  }
  if (host === "fantia.jp") {
    return "Fantia";
  }
  if (host.endsWith(".booth.pm")) {
    const shop = host.slice(0, -".booth.pm".length);
    return shop ? `BOOTH · ${shop}` : "BOOTH";
  }
  if (host === "booth.pm") {
    return "BOOTH";
  }
  if (host.endsWith("dlsite.com")) {
    return host.startsWith("ci-en.") ? "Ci-en" : "DLsite";
  }
  if (host.endsWith("melonbooks.co.jp")) {
    return "Melonbooks";
  }
  if (host.endsWith("toranoana.jp")) {
    return "Toranoana";
  }
  if (host === "patreon.com") {
    return segments[0] ? `Patreon · ${segments[0]}` : "Patreon";
  }
  if (host === "bilibili.com" || host.endsWith(".bilibili.com")) {
    return "Bilibili";
  }
  if (host === "weibo.com") {
    return "微博";
  }
  if (host === "youtube.com" || host === "youtu.be") {
    return segments[0]?.startsWith("@")
      ? `YouTube (${segments[0]})`
      : "YouTube";
  }
  if (host === "instagram.com") {
    return segments[0] ? `Instagram (@${segments[0]})` : "Instagram";
  }
  if (host === "github.com") {
    return segments[0] ? `GitHub · ${segments[0]}` : "GitHub";
  }
  if (host === "bgm.tv" || host === "bangumi.tv") {
    return "Bangumi 番组计划";
  }
  if (host === "myanimelist.net") {
    return "MyAnimeList";
  }
  if (host === "anilist.co") {
    return "AniList";
  }
  if (host.endsWith(".wikipedia.org")) {
    return "Wikipedia";
  }
  return host;
}

const selectLinkIconStatement = db.prepare(`
  SELECT icon
  FROM link_icons
  WHERE domain = ?
`);

const upsertLinkIconStatement = db.prepare(`
  INSERT INTO link_icons (domain, icon, updated)
  VALUES (?, ?, CURRENT_TIMESTAMP)
  ON CONFLICT(domain) DO UPDATE SET
    icon = excluded.icon,
    updated = CURRENT_TIMESTAMP
`);

const insertLinkIconIfMissingStatement = db.prepare(`
  INSERT OR IGNORE INTO link_icons (domain, icon, updated)
  VALUES (?, ?, CURRENT_TIMESTAMP)
`);

export function linkIconDomain(url: URL): string {
  return url.hostname.toLowerCase().replace(/^www\./, "");
}

export function getCachedLinkIcon(url: URL): string | null {
  const row = selectLinkIconStatement.get(linkIconDomain(url)) as
    { icon: string } | undefined;
  return row?.icon || null;
}

export function cacheLinkIcon(url: URL, icon: string, overwrite = true) {
  if (!icon) {
    return;
  }
  const domain = linkIconDomain(url);
  if (overwrite) {
    upsertLinkIconStatement.run(domain, icon);
  } else {
    insertLinkIconIfMissingStatement.run(domain, icon);
  }
}

export async function parseLinkMetadata(
  rawUrl: string,
  options: { refreshIcon?: boolean } = {},
): Promise<ParsedLinkMetadata> {
  const url = normalizeExternalUrl(rawUrl);
  await assertPublicUrl(url, Boolean(resolveProxyForUrl(url)));
  const cachedIcon = getCachedLinkIcon(url);
  const shouldFetchIcon = Boolean(options.refreshIcon) || !cachedIcon;
  let title = "";
  let icon: string | null = shouldFetchIcon ? null : cachedIcon;
  let parsed = false;

  try {
    const fetched = await fetchPublic(
      url,
      "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
      fetchTimeoutMs,
      maxHtmlBytes,
    );
    if (fetched) {
      const html = fetched.buffer.toString("utf8");
      const meta = extractHtmlMetadata(html, fetched.finalUrl);
      if (meta.title) {
        title = meta.title.slice(0, 200);
        parsed = true;
      }
      if (shouldFetchIcon) {
        icon = await fetchIconDataUri(meta.icons);
        if (icon) {
          parsed = true;
        }
      }
    }
  } catch {
    // Fall back to friendly site name below.
  }

  if (shouldFetchIcon && !icon) {
    try {
      const host = encodeURIComponent(url.hostname.toLowerCase());
      icon = await fetchIconDataUri([
        new URL("/favicon.ico", url.origin),
        new URL(`https://www.google.com/s2/favicons?domain=${host}&sz=64`),
        new URL(`https://icons.duckduckgo.com/ip3/${host}.ico`),
      ]);
    } catch {
      // Ignore fallback favicon failure.
    }
  }

  if (shouldFetchIcon && icon) {
    cacheLinkIcon(url, icon, true);
  } else if (!icon && cachedIcon) {
    icon = cachedIcon;
  }

  return {
    url: url.href,
    title: title || fallbackTitleForUrl(url),
    icon,
    parsed,
  };
}
