// News, RSS/Atom Feed & Web-to-Markdown RAG — Remote MCP Server
// Streamable HTTP (JSON-RPC 2.0). Aggregates two live Cloudflare Workers through service bindings:
//   NEWS_FEED_API    -> news-feed-intel-api         (GET /v1/feed/parse, POST /v1/feed/aggregate, GET /v1/feed/discover, GET /v1/article/extract)
//   LLM_MARKDOWN_API -> llm-markdown-extractor-api  (GET /v1/extract, GET /v1/chunk)

export const SERVICE_NAME = "news-rag-mcp";
export const SERVICE_VERSION = "1.0.0";
export const REGISTRY_NAME = "dev.workers.minjae-nova.news-rag-mcp/news-rag";
export const PUBLIC_BASE = "https://news-rag-mcp.minjae-nova.workers.dev";
export const GITHUB_URL = "https://github.com/matkang/news-rag-mcp";
export const RAPIDAPI_PROVIDER_URL = "https://rapidapi.com/user/minjaenova";
export const RAPIDAPI_MARKDOWN_URL = "https://rapidapi.com/minjaenova/api/url-to-llm-markdown-and-rag-extractor";

export const RAPIDAPI = {
  news_feed: {
    listing: "News Feed Intel API",
    product: "Global News, RSS/Atom Feed Parser & Article Content Intelligence API",
    service: "news-feed-intel-api",
    public_url: "https://news-feed-intel-api.minjae-nova.workers.dev",
  },
  llm_markdown: {
    listing: "RapidAPI #8",
    product: "URL to LLM Markdown and RAG Extractor",
    service: "llm-markdown-extractor-api",
    public_url: "https://llm-markdown-extractor-api.minjae-nova.workers.dev",
    rapidapi_url: RAPIDAPI_MARKDOWN_URL,
  },
};

// Public key proof record for Official MCP Registry HTTP authentication (public key only).
export const MCP_REGISTRY_AUTH_RECORD = "v=MCPv1; k=ed25519; p=8d/RRhzCNnBCcQCTHkc9OGlrx4t2WPIIEPxlRbUJRYM=\n";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, Mcp-Session-Id, Mcp-Protocol-Version, Accept",
  "Access-Control-Expose-Headers": "Mcp-Session-Id",
  "Access-Control-Max-Age": "86400",
};

function upgradeLinks() {
  return {
    message:
      "This MCP server is for interactive news, feed and RAG research. For high-volume or production REST access, use the RapidAPI listings.",
    provider_profile: RAPIDAPI_PROVIDER_URL,
    url_to_llm_markdown_and_rag_extractor: RAPIDAPI_MARKDOWN_URL,
    apis: [
      { listing: RAPIDAPI.news_feed.listing, product: RAPIDAPI.news_feed.product, provider_profile: RAPIDAPI_PROVIDER_URL },
      {
        listing: RAPIDAPI.llm_markdown.listing,
        product: RAPIDAPI.llm_markdown.product,
        rapidapi_url: RAPIDAPI_MARKDOWN_URL,
        provider_profile: RAPIDAPI_PROVIDER_URL,
      },
    ],
  };
}

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...CORS_HEADERS, ...extraHeaders },
  });
}

function rpcError(id, code, message, status = 200) {
  return jsonResponse({ jsonrpc: "2.0", id: id ?? null, error: { code, message } }, status);
}

class ToolError extends Error {
  constructor(message) {
    super(message);
    this.name = "ToolError";
  }
}

const urlSchema = (desc) => ({ type: "string", format: "uri", description: desc });

export const MCP_TOOLS = [
  {
    name: "parse_rss_feed",
    description:
      "Parse any RSS 2.0, Atom 1.0, RDF/RSS 1.0 or JSON Feed URL into normalized articles (title, url, author, published_at, summary, categories, image) with optional sentiment, keyword filter and chronological sort.",
    inputSchema: {
      type: "object",
      properties: {
        url: urlSchema("Feed URL (http/https)."),
        limit: { type: "integer", minimum: 1, maximum: 200, default: 20, description: "Maximum items to return (1-200, default 20)." },
        include_sentiment: { type: "boolean", default: true, description: "Attach sentiment score/label to each item (default true)." },
        include_content: { type: "boolean", default: false, description: "Include full content_text when the feed provides it (default false)." },
        keyword: { type: "string", description: "Case-insensitive filter on title, summary, content, author and categories." },
        sort: { type: "string", enum: ["newest", "oldest"], description: "Optional chronological sort." },
      },
      required: ["url"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: "aggregate_news_feeds",
    description:
      "Merge, deduplicate and sort up to 10 RSS/Atom/RDF/JSON feeds chronologically, with optional keyword filtering. Per-feed status is returned so one failed feed does not hide the others.",
    inputSchema: {
      type: "object",
      properties: {
        urls: {
          type: "array",
          minItems: 1,
          maxItems: 10,
          items: { type: "string", format: "uri" },
          description: "Feed URLs to merge (1-10).",
        },
        limit: { type: "integer", minimum: 1, maximum: 500, default: 50, description: "Maximum merged items (1-500, default 50)." },
        dedupe: { type: "boolean", default: true, description: "Remove duplicate articles across feeds (default true)." },
        sort: { type: "string", enum: ["newest", "oldest"], default: "newest", description: "Chronological sort (default newest)." },
        keyword: { type: "string", description: "Case-insensitive keyword filter applied to merged items." },
        include_sentiment: { type: "boolean", default: false, description: "Attach sentiment to merged items (default false)." },
      },
      required: ["urls"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: "discover_site_feeds",
    description:
      "Auto-discover RSS, Atom and JSON Feed URLs from any website by reading link rel=alternate declarations and probing common feed paths.",
    inputSchema: {
      type: "object",
      properties: {
        url: urlSchema("Website URL."),
        verify: { type: "boolean", default: true, description: "Verify candidates by fetching and parsing them (default true)." },
      },
      required: ["url"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: "extract_article_intelligence",
    description:
      "Extract clean article text, Markdown, author, published date, keywords, named entities, language and sentiment from any public news or blog URL.",
    inputSchema: {
      type: "object",
      properties: {
        url: urlSchema("Public article URL."),
        include_links: { type: "boolean", default: true, description: "Keep hyperlinks in Markdown (default true)." },
        include_images: { type: "boolean", default: false, description: "Include images in Markdown (default false)." },
        keyword_limit: { type: "integer", minimum: 1, maximum: 30, default: 10, description: "Number of top keywords (1-30, default 10)." },
      },
      required: ["url"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: "url_to_rag_markdown",
    description:
      "Convert any public web page into clean LLM-ready Markdown and heading-aware RAG chunks, with title, author, language, word count and token estimates. Production REST: " +
      RAPIDAPI_MARKDOWN_URL,
    inputSchema: {
      type: "object",
      properties: {
        url: urlSchema("Public web page URL."),
        include_links: { type: "boolean", default: true, description: "Keep hyperlinks in the Markdown (default true)." },
        include_images: { type: "boolean", default: true, description: "Keep images in the Markdown (default true)." },
        max_chars: { type: "integer", minimum: 100, maximum: 3000000, description: "Truncate Markdown to roughly this many characters." },
        selector_hint: { type: "string", maxLength: 200, description: "CSS selector to force the content container, e.g. article." },
        include_chunks: { type: "boolean", default: true, description: "Also return RAG chunks (default true)." },
        max_tokens: { type: "integer", minimum: 32, maximum: 8192, default: 512, description: "Maximum estimated tokens per chunk (default 512)." },
        overlap_tokens: { type: "integer", minimum: 0, maximum: 4096, default: 64, description: "Overlap tokens between chunks (default 64)." },
        include_heading_prefix: { type: "boolean", default: false, description: "Also return text_with_context prefixed with the heading path." },
      },
      required: ["url"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: "research_topic_from_feeds",
    description:
      "One-shot research: aggregate up to 10 feeds, optionally filter by keyword, then extract full article intelligence and/or RAG Markdown for the top 1-3 matching articles in parallel. Partial backend failures are reported without dropping successful sections. Upgrade: " +
      RAPIDAPI_PROVIDER_URL +
      " and " +
      RAPIDAPI_MARKDOWN_URL,
    inputSchema: {
      type: "object",
      properties: {
        urls: {
          type: "array",
          minItems: 1,
          maxItems: 10,
          items: { type: "string", format: "uri" },
          description: "Feed URLs to research (1-10). A single url is also accepted.",
        },
        url: urlSchema("Single feed URL, alternative to urls."),
        keyword: { type: "string", description: "Optional case-insensitive topic filter." },
        limit: { type: "integer", minimum: 1, maximum: 500, default: 30, description: "Maximum merged feed items to consider (default 30)." },
        top_n: { type: "integer", minimum: 1, maximum: 3, default: 2, description: "How many top matching articles to extract in full (1-3, default 2)." },
        sort: { type: "string", enum: ["newest", "oldest"], default: "newest" },
        dedupe: { type: "boolean", default: true },
        include_sentiment: { type: "boolean", default: true },
        detail: {
          type: "string",
          enum: ["article", "rag", "both"],
          default: "both",
          description: "article = news article intelligence, rag = LLM Markdown + chunks, both = parallel (default).",
        },
        max_tokens: { type: "integer", minimum: 32, maximum: 8192, default: 512 },
        overlap_tokens: { type: "integer", minimum: 0, maximum: 4096, default: 64 },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
];

function asObject(args) {
  if (args == null) return {};
  if (typeof args !== "object" || Array.isArray(args)) throw new ToolError("Invalid arguments: expected an object.");
  return args;
}

function pick(args, keys) {
  for (const k of keys) {
    if (args[k] != null && args[k] !== "") return args[k];
  }
  return undefined;
}

function optString(args, keys, label, maxLen = 300) {
  const v = pick(args, keys);
  if (v === undefined) return undefined;
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  if (typeof v !== "string") throw new ToolError("Invalid arguments: '" + label + "' must be a string.");
  const s = v.trim();
  if (!s) return undefined;
  if (s.length > maxLen) throw new ToolError("Invalid arguments: '" + label + "' is too long (max " + maxLen + " characters).");
  return s;
}

function reqString(args, keys, label, maxLen = 2048) {
  const s = optString(args, keys, label, maxLen);
  if (s === undefined) throw new ToolError("Invalid arguments: '" + label + "' is required and must be a non-empty string.");
  return s;
}

function toNumber(v, label) {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isFinite(n)) throw new ToolError("Invalid arguments: '" + label + "' must be a finite number.");
  return n;
}

function optInt(args, keys, label, min, max) {
  const v = pick(args, keys);
  if (v === undefined) return undefined;
  const n = toNumber(v, label);
  if (!Number.isInteger(n)) throw new ToolError("Invalid arguments: '" + label + "' must be an integer.");
  if (min !== undefined && n < min) throw new ToolError("Invalid arguments: '" + label + "' must be >= " + min + ".");
  if (max !== undefined && n > max) throw new ToolError("Invalid arguments: '" + label + "' must be <= " + max + ".");
  return n;
}

function optBool(args, keys, fallback) {
  const v = pick(args, keys);
  if (v === undefined) return fallback;
  if (typeof v === "boolean") return v;
  if (typeof v === "string") {
    const s = v.trim().toLowerCase();
    if (s === "true" || s === "1") return true;
    if (s === "false" || s === "0") return false;
  }
  throw new ToolError("Invalid arguments: '" + keys[0] + "' must be a boolean.");
}

function optEnum(args, keys, label, allowed) {
  const v = optString(args, keys, label, 40);
  if (v === undefined) return undefined;
  const s = v.toLowerCase();
  if (!allowed.includes(s)) throw new ToolError("Invalid arguments: '" + label + "' must be one of " + allowed.join(", ") + ".");
  return s;
}

const BLOCKED_SUFFIXES = [".local", ".internal", ".localhost", ".localdomain", ".lan", ".home", ".corp", ".intranet", ".arpa", ".onion", ".test", ".invalid"];
const BLOCKED_HOSTS = new Set([
  "localhost",
  "metadata",
  "metadata.google.internal",
  "instance-data",
  "kubernetes",
  "kubernetes.default",
  "kubernetes.default.svc",
]);

function ipv4Parts(host) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  if (parts.some((n) => n > 255)) return null;
  return parts;
}

function isPrivateIpv4(parts) {
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 192 && b === 0 && parts[2] === 0) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateIpv6(host) {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (!h.includes(":")) return false;
  if (h === "::" || h === "::1") return true;
  if (h.startsWith("fc") || h.startsWith("fd")) return true;
  if (h.startsWith("fe8") || h.startsWith("fe9") || h.startsWith("fea") || h.startsWith("feb")) return true;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(h);
  if (mapped) {
    const parts = ipv4Parts(mapped[1]);
    return parts ? isPrivateIpv4(parts) : true;
  }
  return false;
}

export function normalizePublicUrl(raw, label = "url") {
  if (typeof raw !== "string" || !raw.trim()) throw new ToolError("Invalid arguments: '" + label + "' is required and must be a non-empty string.");
  let s = raw.trim();
  if (s.length > 2048) throw new ToolError("Invalid arguments: '" + label + "' is too long (max 2048 characters).");
  if (!/^https?:\/\//i.test(s)) {
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(s)) {
      throw new ToolError("Invalid arguments: '" + label + "' must be an http or https URL.");
    }
    s = "https://" + s;
  }
  let u;
  try {
    u = new URL(s);
  } catch {
    throw new ToolError("Invalid arguments: '" + label + "' is not a valid URL.");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    throw new ToolError("Invalid arguments: '" + label + "' must be an http or https URL.");
  }
  if (u.username || u.password) {
    throw new ToolError("SSRF_BLOCKED: URLs containing credentials are not allowed.");
  }
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (!host) throw new ToolError("Invalid arguments: '" + label + "' is missing a hostname.");
  if (/^(?:0x[0-9a-f]+|\d+)$/i.test(host)) {
    throw new ToolError("SSRF_BLOCKED: Non-canonical numeric IP addresses are blocked.");
  }
  const v4 = ipv4Parts(host);
  if (v4 && isPrivateIpv4(v4)) {
    throw new ToolError("SSRF_BLOCKED: Private, loopback, link-local, CGNAT or metadata IP addresses are blocked.");
  }
  if (isPrivateIpv6(host)) {
    throw new ToolError("SSRF_BLOCKED: Private, loopback, link-local or unique-local IPv6 addresses are blocked.");
  }
  const bare = host.replace(/^\[|\]$/g, "");
  if (BLOCKED_HOSTS.has(bare) || bare === "localhost" || bare.endsWith(".localhost")) {
    throw new ToolError("SSRF_BLOCKED: Local or internal hostnames are blocked.");
  }
  for (const suffix of BLOCKED_SUFFIXES) {
    if (bare.endsWith(suffix)) throw new ToolError("SSRF_BLOCKED: Hostnames under " + suffix + " are blocked.");
  }
  if (!bare.includes(".") && !bare.includes(":")) {
    throw new ToolError("SSRF_BLOCKED: Single-label hostnames are blocked; use a public domain such as example.com.");
  }
  return u.toString();
}

function parseUrlList(args) {
  let raw = pick(args, ["urls", "feeds", "feed_urls", "feedUrls"]);
  const single = pick(args, ["url", "feed_url", "feedUrl"]);
  if (raw === undefined && single !== undefined) raw = [single];
  if (typeof raw === "string") raw = raw.split(/[\s,]+/).filter(Boolean);
  if (!Array.isArray(raw)) throw new ToolError("Invalid arguments: 'urls' is required and must be an array of 1-10 feed URLs.");
  if (raw.length < 1) throw new ToolError("Invalid arguments: 'urls' must contain at least 1 feed URL.");
  if (raw.length > 10) throw new ToolError("Invalid arguments: 'urls' supports at most 10 feed URLs.");
  return raw.map((item, i) => {
    if (typeof item !== "string") throw new ToolError("Invalid arguments: 'urls[" + i + "]' must be a string.");
    return normalizePublicUrl(item, "urls[" + i + "]");
  });
}

function qs(params) {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "") sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? "?" + s : "";
}

const UPSTREAMS = {
  NEWS_FEED_API: { host: "news-feed-intel-api", label: "News feed intelligence API" },
  LLM_MARKDOWN_API: { host: "llm-markdown-extractor-api", label: "LLM Markdown extractor API" },
};

function upstreamDetail(body, status) {
  if (!body || typeof body !== "object") return "HTTP " + status;
  if (body.error && typeof body.error === "object") return body.error.message || body.error.code || "HTTP " + status;
  if (typeof body.error === "string") return body.message || body.error;
  if (typeof body.message === "string") return body.message;
  return "HTTP " + status;
}

async function callUpstream(env, binding, path, jsonBody) {
  const meta = UPSTREAMS[binding];
  const svc = env && env[binding];
  if (!svc || typeof svc.fetch !== "function") {
    throw new ToolError(meta.label + " is not bound. Expected service binding " + binding + ".");
  }
  let response;
  try {
    const init = {
      method: jsonBody ? "POST" : "GET",
      headers: { Accept: "application/json", "User-Agent": "news-rag-mcp/1.0" },
    };
    if (jsonBody) {
      init.headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(jsonBody);
    }
    response = await svc.fetch(new Request("https://" + meta.host + path, init));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new ToolError(meta.label + " request failed: " + msg);
  }
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!response.ok || (body && body.success === false)) {
    throw new ToolError(meta.label + " request failed: " + upstreamDetail(body, response.status));
  }
  if (!body || typeof body !== "object") throw new ToolError(meta.label + " returned an empty or invalid response.");
  return body;
}

function omit(obj, keys) {
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) if (!keys.includes(k)) out[k] = v;
  return out;
}

function errMsg(reason) {
  if (reason instanceof Error) return reason.message;
  return String(reason);
}

async function parseRssFeed(env, args) {
  const url = normalizePublicUrl(reqString(args, ["url", "feed_url", "feedUrl"], "url", 2048), "url");
  const limit = optInt(args, ["limit"], "limit", 1, 200);
  const includeSentiment = optBool(args, ["include_sentiment", "includeSentiment"], undefined);
  const includeContent = optBool(args, ["include_content", "includeContent"], undefined);
  const keyword = optString(args, ["keyword", "q", "query"], "keyword", 200);
  const sort = optEnum(args, ["sort"], "sort", ["newest", "oldest"]);
  const data = await callUpstream(
    env,
    "NEWS_FEED_API",
    "/v1/feed/parse" + qs({ url, limit, include_sentiment: includeSentiment, include_content: includeContent, keyword, sort })
  );
  return { tool: "parse_rss_feed", ...omit(data, ["success", "processing_ms"]), upgrade: upgradeLinks() };
}

async function aggregateNewsFeeds(env, args) {
  const urls = parseUrlList(args);
  const body = { urls };
  const limit = optInt(args, ["limit"], "limit", 1, 500);
  if (limit !== undefined) body.limit = limit;
  const dedupe = optBool(args, ["dedupe"], undefined);
  if (dedupe !== undefined) body.dedupe = dedupe;
  const sort = optEnum(args, ["sort"], "sort", ["newest", "oldest"]);
  if (sort !== undefined) body.sort = sort;
  const keyword = optString(args, ["keyword", "q", "query"], "keyword", 200);
  if (keyword !== undefined) body.keyword = keyword;
  const includeSentiment = optBool(args, ["include_sentiment", "includeSentiment"], undefined);
  if (includeSentiment !== undefined) body.include_sentiment = includeSentiment;
  const data = await callUpstream(env, "NEWS_FEED_API", "/v1/feed/aggregate", body);
  return { tool: "aggregate_news_feeds", ...omit(data, ["success", "processing_ms"]), upgrade: upgradeLinks() };
}

async function discoverSiteFeeds(env, args) {
  const url = normalizePublicUrl(reqString(args, ["url", "site", "website"], "url", 2048), "url");
  const verify = optBool(args, ["verify"], undefined);
  const data = await callUpstream(env, "NEWS_FEED_API", "/v1/feed/discover" + qs({ url, verify }));
  return { tool: "discover_site_feeds", ...omit(data, ["success", "processing_ms"]), upgrade: upgradeLinks() };
}

async function extractArticle(env, args) {
  const url = normalizePublicUrl(reqString(args, ["url", "article_url", "articleUrl"], "url", 2048), "url");
  const includeLinks = optBool(args, ["include_links", "includeLinks"], undefined);
  const includeImages = optBool(args, ["include_images", "includeImages"], undefined);
  const keywordLimit = optInt(args, ["keyword_limit", "keywordLimit"], "keyword_limit", 1, 30);
  const data = await callUpstream(
    env,
    "NEWS_FEED_API",
    "/v1/article/extract" + qs({ url, include_links: includeLinks, include_images: includeImages, keyword_limit: keywordLimit })
  );
  return { tool: "extract_article_intelligence", ...omit(data, ["success", "processing_ms"]), upgrade: upgradeLinks() };
}

async function fetchMarkdown(env, p) {
  const data = await callUpstream(
    env,
    "LLM_MARKDOWN_API",
    "/v1/extract" +
      qs({
        url: p.url,
        include_links: p.includeLinks,
        include_images: p.includeImages,
        max_chars: p.maxChars,
        selector_hint: p.selectorHint,
      })
  );
  return omit(data, ["success", "processing_ms", "meta"]);
}

async function fetchChunks(env, p) {
  const data = await callUpstream(
    env,
    "LLM_MARKDOWN_API",
    "/v1/chunk" +
      qs({
        url: p.url,
        max_tokens: p.maxTokens,
        overlap_tokens: p.overlapTokens,
        include_heading_prefix: p.includeHeadingPrefix,
      })
  );
  return omit(data, ["success", "processing_ms", "meta"]);
}

async function urlToRagMarkdown(env, args) {
  const url = normalizePublicUrl(reqString(args, ["url"], "url", 2048), "url");
  const includeLinks = optBool(args, ["include_links", "includeLinks"], undefined);
  const includeImages = optBool(args, ["include_images", "includeImages"], undefined);
  const maxChars = optInt(args, ["max_chars", "maxChars"], "max_chars", 100, 3000000);
  const selectorHint = optString(args, ["selector_hint", "selectorHint"], "selector_hint", 200);
  const includeChunks = optBool(args, ["include_chunks", "includeChunks"], true);
  const maxTokens = optInt(args, ["max_tokens", "maxTokens"], "max_tokens", 32, 8192);
  const overlapTokens = optInt(args, ["overlap_tokens", "overlapTokens"], "overlap_tokens", 0, 4096);
  const includeHeadingPrefix = optBool(args, ["include_heading_prefix", "includeHeadingPrefix"], undefined);
  if (maxTokens !== undefined && overlapTokens !== undefined && overlapTokens > Math.floor(maxTokens / 2)) {
    throw new ToolError("Invalid arguments: 'overlap_tokens' must be at most half of max_tokens.");
  }

  const extractP = { url, includeLinks, includeImages, maxChars, selectorHint };
  const chunkP = { url, maxTokens, overlapTokens, includeHeadingPrefix };

  if (!includeChunks) {
    const markdown = await fetchMarkdown(env, extractP);
    return { tool: "url_to_rag_markdown", status: "complete", url, markdown, chunks: null, upgrade: upgradeLinks() };
  }

  const [mdRes, chRes] = await Promise.allSettled([fetchMarkdown(env, extractP), fetchChunks(env, chunkP)]);
  const markdown = mdRes.status === "fulfilled" ? mdRes.value : null;
  const chunks = chRes.status === "fulfilled" ? chRes.value : null;
  if (!markdown && !chunks) {
    throw new ToolError(
      "LLM Markdown extractor failed: " + errMsg(mdRes.reason) + "; chunks: " + errMsg(chRes.reason)
    );
  }
  const unavailable = [];
  if (!markdown) unavailable.push({ section: "markdown", error: errMsg(mdRes.reason) });
  if (!chunks) unavailable.push({ section: "chunks", error: errMsg(chRes.reason) });
  return {
    tool: "url_to_rag_markdown",
    status: unavailable.length ? "partial" : "complete",
    url,
    markdown,
    chunks,
    unavailable_sections: unavailable,
    upgrade: upgradeLinks(),
  };
}

function articleUrlOf(item) {
  if (!item || typeof item !== "object") return null;
  const candidate = item.url || item.link || item.id;
  if (typeof candidate !== "string" || !candidate.trim()) return null;
  try {
    return normalizePublicUrl(candidate, "article_url");
  } catch {
    return null;
  }
}

async function researchTopic(env, args) {
  const urls = parseUrlList(args);
  const keyword = optString(args, ["keyword", "q", "query", "topic"], "keyword", 200);
  const limit = optInt(args, ["limit"], "limit", 1, 500) ?? 30;
  const topN = optInt(args, ["top_n", "topN", "top"], "top_n", 1, 3) ?? 2;
  const sort = optEnum(args, ["sort"], "sort", ["newest", "oldest"]) ?? "newest";
  const dedupe = optBool(args, ["dedupe"], true);
  const includeSentiment = optBool(args, ["include_sentiment", "includeSentiment"], true);
  const detail = optEnum(args, ["detail", "mode"], "detail", ["article", "rag", "both"]) ?? "both";
  const maxTokens = optInt(args, ["max_tokens", "maxTokens"], "max_tokens", 32, 8192);
  const overlapTokens = optInt(args, ["overlap_tokens", "overlapTokens"], "overlap_tokens", 0, 4096);

  const aggBody = { urls, limit, dedupe, sort, include_sentiment: includeSentiment };
  if (keyword) aggBody.keyword = keyword;

  let aggregated;
  try {
    aggregated = await callUpstream(env, "NEWS_FEED_API", "/v1/feed/aggregate", aggBody);
  } catch (err) {
    throw new ToolError("Feed aggregation failed: " + errMsg(err));
  }

  const items = Array.isArray(aggregated.items) ? aggregated.items : [];
  const selected = [];
  for (const item of items) {
    const articleUrl = articleUrlOf(item);
    if (!articleUrl) continue;
    if (selected.some((s) => s.article_url === articleUrl)) continue;
    selected.push({ item, article_url: articleUrl });
    if (selected.length >= topN) break;
  }

  const wantArticle = detail === "article" || detail === "both";
  const wantRag = detail === "rag" || detail === "both";

  const articles = await Promise.all(
    selected.map(async (sel) => {
      const jobs = [];
      if (wantArticle) {
        jobs.push(
          callUpstream(env, "NEWS_FEED_API", "/v1/article/extract" + qs({ url: sel.article_url })).then((data) => ({
            kind: "article",
            data: omit(data, ["success", "processing_ms"]),
          }))
        );
      }
      if (wantRag) {
        jobs.push(
          fetchMarkdown(env, { url: sel.article_url }).then((data) => ({ kind: "markdown", data }))
        );
        jobs.push(
          fetchChunks(env, { url: sel.article_url, maxTokens, overlapTokens }).then((data) => ({ kind: "chunks", data }))
        );
      }
      const settled = await Promise.allSettled(jobs);
      const out = {
        title: sel.item.title ?? null,
        url: sel.article_url,
        published_at: sel.item.published_at ?? null,
        source_feed: sel.item.source_feed ?? null,
        feed_summary: sel.item.summary ?? null,
        sentiment: sel.item.sentiment ?? null,
        article_intelligence: null,
        rag_markdown: null,
        rag_chunks: null,
        errors: [],
      };
      for (const s of settled) {
        if (s.status === "fulfilled") {
          if (s.value.kind === "article") out.article_intelligence = s.value.data;
          if (s.value.kind === "markdown") out.rag_markdown = s.value.data;
          if (s.value.kind === "chunks") out.rag_chunks = s.value.data;
        } else {
          out.errors.push(errMsg(s.reason));
        }
      }
      const gotSomething = out.article_intelligence || out.rag_markdown || out.rag_chunks;
      out.status = !gotSomething ? "unavailable" : out.errors.length ? "partial" : "complete";
      return out;
    })
  );

  const feedsFailed = Number(aggregated.feeds_failed || 0);
  const articleProblems = articles.filter((a) => a.status !== "complete").length;
  const status = feedsFailed > 0 || articleProblems > 0 || selected.length === 0 ? "partial" : "complete";

  return {
    tool: "research_topic_from_feeds",
    status,
    keyword: keyword ?? null,
    top_n: topN,
    detail,
    feeds: omit(aggregated, ["success", "processing_ms", "items"]),
    matched_items: items.slice(0, Math.max(topN, 5)).map((it) => ({
      title: it.title ?? null,
      url: it.url ?? null,
      published_at: it.published_at ?? null,
      source_feed: it.source_feed ?? null,
      summary: it.summary ?? null,
    })),
    extracted_count: articles.length,
    articles,
    note:
      selected.length === 0
        ? "No matching article URLs were available to extract. The aggregated feed result is still included."
        : undefined,
    upgrade: upgradeLinks(),
  };
}

export async function handleToolCall(env, name, rawArgs) {
  const args = asObject(rawArgs);
  if (!MCP_TOOLS.some((t) => t.name === name)) throw new ToolError("Unknown tool: " + (name || "(missing name)"));
  if (name === "parse_rss_feed") return parseRssFeed(env, args);
  if (name === "aggregate_news_feeds") return aggregateNewsFeeds(env, args);
  if (name === "discover_site_feeds") return discoverSiteFeeds(env, args);
  if (name === "extract_article_intelligence") return extractArticle(env, args);
  if (name === "url_to_rag_markdown") return urlToRagMarkdown(env, args);
  if (name === "research_topic_from_feeds") return researchTopic(env, args);
  throw new ToolError("Unknown tool: " + name);
}

function landingBody() {
  return {
    name: "News, RSS/Atom Feed & Web-to-Markdown RAG MCP",
    registry_name: REGISTRY_NAME,
    version: SERVICE_VERSION,
    transport: "streamable-http",
    protocol: "JSON-RPC 2.0",
    description:
      "Remote MCP server for Cursor, Claude Desktop, Windsurf, and Cline. Parse RSS, Atom, RDF and JSON feeds, aggregate and deduplicate up to 10 feeds, discover site feeds, extract article intelligence, and convert public pages into LLM-ready Markdown and RAG chunks.",
    endpoints: {
      mcp: PUBLIC_BASE + "/mcp",
      health: PUBLIC_BASE + "/health",
      server_card: PUBLIC_BASE + "/.well-known/mcp/server-card.json",
      registry_auth: PUBLIC_BASE + "/.well-known/mcp-registry-auth",
    },
    methods: ["initialize", "notifications/initialized", "ping", "tools/list", "tools/call"],
    tools: MCP_TOOLS.map((t) => ({ name: t.name, description: t.description })),
    production_apis: {
      provider_profile: RAPIDAPI_PROVIDER_URL,
      url_to_llm_markdown_and_rag_extractor: RAPIDAPI_MARKDOWN_URL,
    },
    repository: GITHUB_URL,
    client_config: {
      cursor: { mcpServers: { "news-rag": { url: PUBLIC_BASE + "/mcp" } } },
      note: "Point any Streamable HTTP MCP client at " + PUBLIC_BASE + "/mcp",
    },
  };
}

function serverCard() {
  return {
    name: REGISTRY_NAME,
    title: "News, RSS/Atom & RAG Markdown",
    description:
      "News and RAG tools for AI agents: parse RSS/Atom/JSON feeds, aggregate feeds, discover site feeds, extract article intelligence, and convert pages to LLM Markdown and RAG chunks.",
    version: SERVICE_VERSION,
    websiteUrl: RAPIDAPI_PROVIDER_URL,
    repository: { url: GITHUB_URL, source: "github" },
    remotes: [{ type: "streamable-http", url: PUBLIC_BASE + "/mcp" }],
    tools: MCP_TOOLS.map((t) => t.name),
  };
}

async function upstreamHealth(env, binding) {
  const svc = env && env[binding];
  if (!svc || typeof svc.fetch !== "function") return "unbound";
  try {
    const res = await svc.fetch(new Request("https://" + UPSTREAMS[binding].host + "/health", { method: "GET" }));
    return res.ok ? "ok" : "error";
  } catch {
    return "error";
  }
}

async function handleOneRpc(body, env) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { status: 400, payload: { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request" } } };
  }
  const id = body.id ?? null;
  const method = typeof body.method === "string" ? body.method : "";

  if (method.startsWith("notifications/")) return { status: 202, payload: null };

  if (body.jsonrpc && body.jsonrpc !== "2.0") {
    return { status: 200, payload: { jsonrpc: "2.0", id, error: { code: -32600, message: "Invalid Request: jsonrpc must be 2.0" } } };
  }

  if (method === "initialize") {
    const clientProto = body.params && typeof body.params.protocolVersion === "string" ? body.params.protocolVersion : "2025-03-26";
    return {
      status: 200,
      payload: {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: clientProto,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: SERVICE_NAME, version: SERVICE_VERSION, title: "News, RSS/Atom & RAG Markdown" },
          instructions:
            "Use parse_rss_feed, aggregate_news_feeds, discover_site_feeds, extract_article_intelligence, or url_to_rag_markdown for one check, or research_topic_from_feeds to aggregate feeds and extract the top matching articles. Production REST usage: " +
            RAPIDAPI_PROVIDER_URL +
            " and " +
            RAPIDAPI_MARKDOWN_URL,
        },
      },
    };
  }

  if (method === "ping") return { status: 200, payload: { jsonrpc: "2.0", id, result: {} } };
  if (method === "tools/list") return { status: 200, payload: { jsonrpc: "2.0", id, result: { tools: MCP_TOOLS } } };

  if (method === "tools/call") {
    const params = body.params && typeof body.params === "object" ? body.params : {};
    const toolName = typeof params.name === "string" ? params.name : "";
    try {
      const output = await handleToolCall(env, toolName, params.arguments);
      return {
        status: 200,
        payload: {
          jsonrpc: "2.0",
          id,
          result: { content: [{ type: "text", text: JSON.stringify(output, null, 2) }], structuredContent: output, isError: false },
        },
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { status: 200, payload: { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: msg }], isError: true } } };
    }
  }

  return { status: 200, payload: { jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found: " + method } } };
}

async function handleMcpRequest(request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return rpcError(null, -32700, "Parse error: invalid JSON", 400);
  }

  if (Array.isArray(body)) {
    if (body.length === 0) return rpcError(null, -32600, "Invalid Request", 400);
    const responses = [];
    let sawNotificationOnly = true;
    for (const item of body) {
      const one = await handleOneRpc(item, env);
      if (one.payload != null) {
        sawNotificationOnly = false;
        responses.push(one.payload);
      }
    }
    if (sawNotificationOnly) return new Response(null, { status: 202, headers: CORS_HEADERS });
    return jsonResponse(responses);
  }

  const one = await handleOneRpc(body, env);
  if (one.payload == null) return new Response(null, { status: 202, headers: CORS_HEADERS });
  return jsonResponse(one.payload, one.status);
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });

    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, "") || "/";

    if (pathname === "/.well-known/mcp-registry-auth") {
      return new Response(MCP_REGISTRY_AUTH_RECORD, {
        status: 200,
        headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", ...CORS_HEADERS },
      });
    }

    if (pathname === "/.well-known/mcp/server-card.json" || pathname === "/.well-known/mcp.json") return jsonResponse(serverCard());

    if (pathname === "/health") {
      const [news, md] = await Promise.all([upstreamHealth(env, "NEWS_FEED_API"), upstreamHealth(env, "LLM_MARKDOWN_API")]);
      const allOk = [news, md].every((s) => s === "ok");
      return jsonResponse({
        status: allOk ? "ok" : "degraded",
        service: SERVICE_NAME,
        version: SERVICE_VERSION,
        transport: "streamable-http",
        registry_name: REGISTRY_NAME,
        tools: MCP_TOOLS.map((t) => t.name),
        upstreams: { news_feed_intel_api: news, llm_markdown_extractor_api: md },
      });
    }

    if (pathname === "/mcp") {
      if (request.method === "POST") return handleMcpRequest(request, env);
      return jsonResponse(
        {
          service: SERVICE_NAME,
          transport: "streamable-http",
          message: "Send JSON-RPC 2.0 POST requests to /mcp (methods: initialize, tools/list, tools/call, ping).",
        },
        405,
        { Allow: "POST, OPTIONS" }
      );
    }

    if (pathname === "/") return jsonResponse(landingBody());
    return jsonResponse({ error: "Not found", path: pathname }, 404);
  },
};
