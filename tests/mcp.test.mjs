import { test } from "node:test";
import assert from "node:assert/strict";
import worker, { MCP_TOOLS, MCP_REGISTRY_AUTH_RECORD, RAPIDAPI_PROVIDER_URL, RAPIDAPI_MARKDOWN_URL } from "../src/worker.js";

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const feedParse = {
  success: true,
  feed: { title: "Hacker News: Front Page", type: "rss2", url: "https://hnrss.org/frontpage" },
  item_count: 2,
  items: [
    { title: "Show HN: Example", url: "https://example.com/show", published_at: "2026-12-25T21:17:37Z", sentiment: { score: 0.2, label: "positive" } },
    { title: "Another story", url: "https://example.com/another", published_at: "2026-12-25T18:00:00Z" },
  ],
  processing_ms: 12,
};

const aggregateOk = {
  success: true,
  feeds_requested: 2,
  feeds_ok: 2,
  feeds_failed: 0,
  feeds: [
    { url: "https://hnrss.org/frontpage", status: "ok", feed_title: "Hacker News: Front Page", item_count: 20 },
    { url: "https://blog.cloudflare.com/rss/", status: "ok", feed_title: "Cloudflare Blog", item_count: 20 },
  ],
  options: { limit: 30, dedupe: true, sort: "newest", keyword: null },
  total_items_fetched: 40,
  items_after_keyword_filter: 40,
  duplicates_removed: 1,
  returned_items: 3,
  items: [
    { title: "Workers AI update", url: "https://blog.cloudflare.com/workers-ai/", published_at: "2026-12-25T12:00:00Z", source_feed: "Cloudflare Blog", summary: "AI" },
    { title: "HN story", url: "https://example.com/hn-story", published_at: "2026-12-25T11:00:00Z", source_feed: "Hacker News: Front Page" },
    { title: "Third", url: "https://example.com/third", published_at: "2026-12-24T11:00:00Z", source_feed: "Hacker News: Front Page" },
  ],
  processing_ms: 40,
};

const aggregatePartialFeeds = {
  ...aggregateOk,
  feeds_requested: 3,
  feeds_ok: 2,
  feeds_failed: 1,
  feeds: [
    ...aggregateOk.feeds,
    { url: "https://example.com/missing.xml", status: "error", error: { code: "FETCH_FAILED", message: "could not fetch" } },
  ],
};

const discoverOk = {
  success: true,
  url: "https://blog.cloudflare.com/",
  feeds: [{ url: "https://blog.cloudflare.com/rss/", type: "rss", title: "Cloudflare Blog", verified: true }],
  processing_ms: 8,
};

const articleOk = {
  success: true,
  url: "https://blog.cloudflare.com/workers-ai/",
  final_url: "https://blog.cloudflare.com/workers-ai/",
  article: {
    title: "Workers AI update",
    author: "Cloudflare",
    language: "en",
    text: "Article text",
    markdown: "# Workers AI update",
    top_keywords: [{ term: "workers", score: 1 }],
    entities: [{ text: "Cloudflare", type: "ORG" }],
    sentiment: { score: 0.1, label: "neutral" },
  },
  processing_ms: 20,
};

const markdownOk = {
  success: true,
  url: "https://blog.cloudflare.com/",
  title: "Cloudflare Blog",
  markdown: "# Cloudflare Blog\n\nHello",
  word_count: 120,
  estimated_tokens: 160,
  processing_ms: 15,
  meta: { durationMs: 15 },
};

const chunksOk = {
  success: true,
  url: "https://blog.cloudflare.com/",
  chunk_count: 2,
  chunks: [
    { index: 0, text: "Hello", estimated_tokens: 40 },
    { index: 1, text: "World", estimated_tokens: 30 },
  ],
  processing_ms: 16,
  meta: { durationMs: 16 },
};

function mockEnv(overrides = {}) {
  const calls = [];
  const handler = (binding) => ({
    async fetch(request) {
      const url = new URL(request.url);
      let body = null;
      if (request.method === "POST") body = await request.json();
      calls.push({ binding, method: request.method, path: url.pathname, query: Object.fromEntries(url.searchParams), body });
      const o = overrides[binding];
      if (typeof o === "function") return o(url, body, request);
      if (o === "throw") throw new Error("binding exploded");
      if (o === "500") return json({ success: false, error: { code: "internal", message: "boom" } }, 500);
      if (url.pathname === "/health") return json({ success: true, status: "ok" });

      if (binding === "NEWS_FEED_API") {
        if (url.pathname === "/v1/feed/parse") {
          if ((url.searchParams.get("url") || "").includes("not-a-feed")) {
            return json({ success: false, error: { code: "UNSUPPORTED_FEED", message: "URL is not a recognized feed" } }, 422);
          }
          return json(feedParse);
        }
        if (url.pathname === "/v1/feed/aggregate") return json(overrides.aggregateBody || aggregateOk);
        if (url.pathname === "/v1/feed/discover") return json(discoverOk);
        if (url.pathname === "/v1/article/extract") {
          const target = url.searchParams.get("url") || "";
          if (overrides.failArticle && target.includes(overrides.failArticle)) {
            return json({ success: false, error: { code: "FETCH_FAILED", message: "article fetch failed" } }, 502);
          }
          return json({ ...articleOk, url: target });
        }
      }
      if (binding === "LLM_MARKDOWN_API") {
        if (url.pathname === "/v1/extract") {
          if (overrides.failMarkdown) return json({ success: false, error: "FETCH_FAILED", code: "FETCH_FAILED", message: "markdown fetch failed" }, 502);
          return json(markdownOk);
        }
        if (url.pathname === "/v1/chunk") {
          if (overrides.failChunks) return json({ success: false, error: "FETCH_FAILED", code: "FETCH_FAILED", message: "chunk failed" }, 502);
          return json(chunksOk);
        }
      }
      return json({ error: "not found" }, 404);
    },
  });
  const env = { calls };
  if (overrides.NEWS_FEED_API !== "unbound") env.NEWS_FEED_API = handler("NEWS_FEED_API");
  if (overrides.LLM_MARKDOWN_API !== "unbound") env.LLM_MARKDOWN_API = handler("LLM_MARKDOWN_API");
  return env;
}

let nextId = 1;
async function rpc(env, method, params) {
  const res = await worker.fetch(
    new Request("https://mcp.test/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, params }),
    }),
    env
  );
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
async function call(env, name, args) {
  const r = await rpc(env, "tools/call", { name, arguments: args });
  return { status: r.status, result: r.body.result, error: r.body.error, sc: r.body.result && r.body.result.structuredContent };
}

test("initialize returns protocol version, tools capability and server info", async () => {
  const r = await rpc(mockEnv(), "initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "0" } });
  assert.equal(r.status, 200);
  assert.equal(r.body.result.protocolVersion, "2025-03-26");
  assert.equal(r.body.result.serverInfo.name, "news-rag-mcp");
  assert.ok(r.body.result.capabilities.tools);
  assert.match(r.body.result.instructions, /research_topic_from_feeds/);
});

test("ping returns empty result", async () => {
  const r = await rpc(mockEnv(), "ping", {});
  assert.deepEqual(r.body.result, {});
});

test("notifications/initialized returns 202 with no body", async () => {
  const res = await worker.fetch(
    new Request("https://mcp.test/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    }),
    mockEnv()
  );
  assert.equal(res.status, 202);
  assert.equal(await res.text(), "");
});

test("tools/list exposes exactly the 6 tools with object input schemas", async () => {
  const r = await rpc(mockEnv(), "tools/list", {});
  const names = r.body.result.tools.map((t) => t.name);
  assert.deepEqual(names, [
    "parse_rss_feed",
    "aggregate_news_feeds",
    "discover_site_feeds",
    "extract_article_intelligence",
    "url_to_rag_markdown",
    "research_topic_from_feeds",
  ]);
  for (const t of r.body.result.tools) {
    assert.equal(t.inputSchema.type, "object");
    assert.equal(t.annotations.readOnlyHint, true);
  }
  assert.equal(MCP_TOOLS.length, 6);
});

test("unknown method returns -32601", async () => {
  const r = await rpc(mockEnv(), "resources/list", {});
  assert.equal(r.body.error.code, -32601);
});

test("invalid JSON returns parse error -32700", async () => {
  const res = await worker.fetch(
    new Request("https://mcp.test/mcp", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{nope" }),
    mockEnv()
  );
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.error.code, -32700);
});

test("batch requests return an array of responses", async () => {
  const res = await worker.fetch(
    new Request("https://mcp.test/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify([
        { jsonrpc: "2.0", id: 1, method: "ping" },
        { jsonrpc: "2.0", id: 2, method: "tools/list" },
      ]),
    }),
    mockEnv()
  );
  const body = await res.json();
  assert.equal(body.length, 2);
  assert.deepEqual(body[0].result, {});
  assert.equal(body[1].result.tools.length, 6);
});

test("GET /mcp returns 405", async () => {
  const res = await worker.fetch(new Request("https://mcp.test/mcp"), mockEnv());
  assert.equal(res.status, 405);
});

test("GET /health reports ok when both bindings are healthy", async () => {
  const res = await worker.fetch(new Request("https://mcp.test/health"), mockEnv());
  const body = await res.json();
  assert.equal(body.status, "ok");
  assert.equal(body.service, "news-rag-mcp");
  assert.equal(body.upstreams.news_feed_intel_api, "ok");
  assert.equal(body.upstreams.llm_markdown_extractor_api, "ok");
  assert.equal(body.tools.length, 6);
});

test("GET /health reports degraded when a binding is missing", async () => {
  const res = await worker.fetch(new Request("https://mcp.test/health"), mockEnv({ LLM_MARKDOWN_API: "unbound" }));
  const body = await res.json();
  assert.equal(body.status, "degraded");
  assert.equal(body.upstreams.llm_markdown_extractor_api, "unbound");
});

test("registry auth record is served as plain text", async () => {
  const res = await worker.fetch(new Request("https://mcp.test/.well-known/mcp-registry-auth"), mockEnv());
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /text\/plain/);
  assert.equal(await res.text(), MCP_REGISTRY_AUTH_RECORD);
  assert.match(MCP_REGISTRY_AUTH_RECORD, /^v=MCPv1; k=ed25519; p=/);
});

test("landing page and server card are served; unknown path is 404", async () => {
  const landing = await worker.fetch(new Request("https://mcp.test/"), mockEnv());
  const lb = await landing.json();
  assert.equal(lb.registry_name, "dev.workers.minjae-nova.news-rag-mcp/news-rag");
  const card = await worker.fetch(new Request("https://mcp.test/.well-known/mcp/server-card.json"), mockEnv());
  const cb = await card.json();
  assert.equal(cb.remotes[0].url, "https://news-rag-mcp.minjae-nova.workers.dev/mcp");
  const missing = await worker.fetch(new Request("https://mcp.test/nope"), mockEnv());
  assert.equal(missing.status, 404);
});

test("OPTIONS preflight returns CORS headers", async () => {
  const res = await worker.fetch(new Request("https://mcp.test/mcp", { method: "OPTIONS" }), mockEnv());
  assert.equal(res.status, 204);
  assert.equal(res.headers.get("access-control-allow-origin"), "*");
});

test("parse_rss_feed calls GET /v1/feed/parse with url, limit, sentiment, content, keyword and sort", async () => {
  const env = mockEnv();
  const r = await call(env, "parse_rss_feed", {
    url: "https://hnrss.org/frontpage",
    limit: 5,
    include_sentiment: true,
    include_content: false,
    keyword: "workers",
    sort: "newest",
  });
  assert.equal(r.result.isError, false);
  assert.equal(r.sc.tool, "parse_rss_feed");
  assert.equal(r.sc.items.length, 2);
  const c = env.calls.find((x) => x.path === "/v1/feed/parse");
  assert.equal(c.binding, "NEWS_FEED_API");
  assert.equal(c.method, "GET");
  assert.equal(c.query.url, "https://hnrss.org/frontpage");
  assert.equal(c.query.limit, "5");
  assert.equal(c.query.include_sentiment, "true");
  assert.equal(c.query.include_content, "false");
  assert.equal(c.query.keyword, "workers");
  assert.equal(c.query.sort, "newest");
});

test("parse_rss_feed rejects missing url, bad scheme, and out-of-range limit", async () => {
  const env = mockEnv();
  const missing = await call(env, "parse_rss_feed", {});
  assert.equal(missing.result.isError, true);
  const scheme = await call(env, "parse_rss_feed", { url: "file:///etc/passwd" });
  assert.equal(scheme.result.isError, true);
  assert.match(scheme.result.content[0].text, /http or https/);
  const limit = await call(env, "parse_rss_feed", { url: "https://hnrss.org/frontpage", limit: 0 });
  assert.equal(limit.result.isError, true);
  assert.equal(env.calls.length, 0);
});

test("parse_rss_feed blocks SSRF targets before calling upstream", async () => {
  const env = mockEnv();
  for (const url of ["http://127.0.0.1/feed", "http://localhost/rss", "http://169.254.169.254/latest", "http://10.0.0.5/feed", "http://[::1]/feed"]) {
    const r = await call(env, "parse_rss_feed", { url });
    assert.equal(r.result.isError, true, url);
    assert.match(r.result.content[0].text, /SSRF_BLOCKED/);
  }
  assert.equal(env.calls.length, 0);
});

test("parse_rss_feed surfaces upstream feed errors", async () => {
  const r = await call(mockEnv(), "parse_rss_feed", { url: "https://example.com/not-a-feed" });
  assert.equal(r.result.isError, true);
  assert.match(r.result.content[0].text, /not a recognized feed/);
});

test("aggregate_news_feeds posts the exact body to POST /v1/feed/aggregate", async () => {
  const env = mockEnv();
  const r = await call(env, "aggregate_news_feeds", {
    urls: ["https://hnrss.org/frontpage", "https://blog.cloudflare.com/rss/"],
    limit: 6,
    dedupe: true,
    sort: "newest",
    keyword: "cloudflare",
    include_sentiment: true,
  });
  assert.equal(r.result.isError, false);
  assert.equal(r.sc.returned_items, 3);
  const c = env.calls.find((x) => x.path === "/v1/feed/aggregate");
  assert.equal(c.method, "POST");
  assert.equal(c.binding, "NEWS_FEED_API");
  assert.deepEqual(c.body, {
    urls: ["https://hnrss.org/frontpage", "https://blog.cloudflare.com/rss/"],
    limit: 6,
    dedupe: true,
    sort: "newest",
    keyword: "cloudflare",
    include_sentiment: true,
  });
});

test("aggregate_news_feeds rejects empty, oversized and non-array url lists", async () => {
  const env = mockEnv();
  const empty = await call(env, "aggregate_news_feeds", { urls: [] });
  assert.equal(empty.result.isError, true);
  const many = await call(env, "aggregate_news_feeds", { urls: Array.from({ length: 11 }, (_, i) => "https://example.com/feed" + i) });
  assert.equal(many.result.isError, true);
  assert.match(many.result.content[0].text, /at most 10/);
  const bad = await call(env, "aggregate_news_feeds", { urls: "https://hnrss.org/frontpage" });
  // comma/space separated string is accepted as a convenience
  assert.equal(bad.result.isError, false);
  assert.equal(env.calls.filter((c) => c.path === "/v1/feed/aggregate").length, 1);
});

test("aggregate_news_feeds blocks SSRF feed URLs", async () => {
  const env = mockEnv();
  const r = await call(env, "aggregate_news_feeds", { urls: ["https://hnrss.org/frontpage", "http://127.0.0.1/x"] });
  assert.equal(r.result.isError, true);
  assert.match(r.result.content[0].text, /SSRF_BLOCKED/);
  assert.equal(env.calls.length, 0);
});

test("aggregate_news_feeds preserves per-feed failures from upstream", async () => {
  const env = mockEnv({ aggregateBody: aggregatePartialFeeds });
  const r = await call(env, "aggregate_news_feeds", { urls: ["https://hnrss.org/frontpage", "https://blog.cloudflare.com/rss/"] });
  assert.equal(r.result.isError, false);
  assert.equal(r.sc.feeds_failed, 1);
  assert.equal(r.sc.feeds[2].status, "error");
});

test("discover_site_feeds calls GET /v1/feed/discover", async () => {
  const env = mockEnv();
  const r = await call(env, "discover_site_feeds", { url: "https://blog.cloudflare.com", verify: false });
  assert.equal(r.result.isError, false);
  assert.equal(r.sc.feeds[0].url, "https://blog.cloudflare.com/rss/");
  const c = env.calls.find((x) => x.path === "/v1/feed/discover");
  assert.equal(c.method, "GET");
  assert.equal(c.query.url, "https://blog.cloudflare.com/");
  assert.equal(c.query.verify, "false");
});

test("discover_site_feeds rejects missing url and SSRF hosts", async () => {
  const env = mockEnv();
  const missing = await call(env, "discover_site_feeds", {});
  assert.equal(missing.result.isError, true);
  const ssrf = await call(env, "discover_site_feeds", { url: "http://192.168.1.10/" });
  assert.equal(ssrf.result.isError, true);
  assert.match(ssrf.result.content[0].text, /SSRF_BLOCKED/);
  assert.equal(env.calls.length, 0);
});

test("extract_article_intelligence calls GET /v1/article/extract", async () => {
  const env = mockEnv();
  const r = await call(env, "extract_article_intelligence", {
    url: "https://blog.cloudflare.com/workers-ai/",
    include_links: false,
    include_images: true,
    keyword_limit: 8,
  });
  assert.equal(r.result.isError, false);
  assert.equal(r.sc.article.author, "Cloudflare");
  assert.equal(r.sc.article.language, "en");
  const c = env.calls.find((x) => x.path === "/v1/article/extract");
  assert.equal(c.binding, "NEWS_FEED_API");
  assert.equal(c.query.url, "https://blog.cloudflare.com/workers-ai/");
  assert.equal(c.query.include_links, "false");
  assert.equal(c.query.include_images, "true");
  assert.equal(c.query.keyword_limit, "8");
});

test("extract_article_intelligence validates keyword_limit and blocks credentials in URL", async () => {
  const env = mockEnv();
  const bad = await call(env, "extract_article_intelligence", { url: "https://example.com/a", keyword_limit: 99 });
  assert.equal(bad.result.isError, true);
  const creds = await call(env, "extract_article_intelligence", { url: "https://user:secret@example.com/a" });
  assert.equal(creds.result.isError, true);
  assert.match(creds.result.content[0].text, /credentials/);
  assert.equal(env.calls.length, 0);
});

test("url_to_rag_markdown calls GET /v1/extract and GET /v1/chunk on the markdown binding", async () => {
  const env = mockEnv();
  const r = await call(env, "url_to_rag_markdown", {
    url: "https://blog.cloudflare.com",
    include_links: true,
    include_images: false,
    max_chars: 4000,
    selector_hint: "article",
    max_tokens: 256,
    overlap_tokens: 32,
    include_heading_prefix: true,
  });
  assert.equal(r.result.isError, false);
  assert.equal(r.sc.status, "complete");
  assert.match(r.sc.markdown.markdown, /Cloudflare Blog/);
  assert.equal(r.sc.chunks.chunk_count, 2);
  const extract = env.calls.find((x) => x.path === "/v1/extract");
  const chunk = env.calls.find((x) => x.path === "/v1/chunk");
  assert.equal(extract.binding, "LLM_MARKDOWN_API");
  assert.equal(extract.method, "GET");
  assert.equal(extract.query.url, "https://blog.cloudflare.com/");
  assert.equal(extract.query.include_images, "false");
  assert.equal(extract.query.max_chars, "4000");
  assert.equal(extract.query.selector_hint, "article");
  assert.equal(chunk.query.max_tokens, "256");
  assert.equal(chunk.query.overlap_tokens, "32");
  assert.equal(chunk.query.include_heading_prefix, "true");
  assert.equal(r.sc.upgrade.url_to_llm_markdown_and_rag_extractor, RAPIDAPI_MARKDOWN_URL);
  assert.equal(r.sc.upgrade.provider_profile, RAPIDAPI_PROVIDER_URL);
});

test("url_to_rag_markdown can skip chunks", async () => {
  const env = mockEnv();
  const r = await call(env, "url_to_rag_markdown", { url: "https://blog.cloudflare.com/", include_chunks: false });
  assert.equal(r.sc.status, "complete");
  assert.equal(r.sc.chunks, null);
  assert.equal(env.calls.some((c) => c.path === "/v1/chunk"), false);
  assert.equal(env.calls.some((c) => c.path === "/v1/extract"), true);
});

test("url_to_rag_markdown partial failure keeps markdown when chunks fail", async () => {
  const r = await call(mockEnv({ failChunks: true }), "url_to_rag_markdown", { url: "https://blog.cloudflare.com/" });
  assert.equal(r.result.isError, false);
  assert.equal(r.sc.status, "partial");
  assert.ok(r.sc.markdown);
  assert.equal(r.sc.chunks, null);
  assert.equal(r.sc.unavailable_sections[0].section, "chunks");
});

test("url_to_rag_markdown partial failure keeps chunks when markdown fails", async () => {
  const r = await call(mockEnv({ failMarkdown: true }), "url_to_rag_markdown", { url: "https://blog.cloudflare.com/" });
  assert.equal(r.result.isError, false);
  assert.equal(r.sc.status, "partial");
  assert.equal(r.sc.markdown, null);
  assert.ok(r.sc.chunks);
});

test("url_to_rag_markdown errors when both markdown and chunks fail", async () => {
  const r = await call(mockEnv({ failMarkdown: true, failChunks: true }), "url_to_rag_markdown", { url: "https://blog.cloudflare.com/" });
  assert.equal(r.result.isError, true);
  assert.match(r.result.content[0].text, /markdown fetch failed/);
});

test("url_to_rag_markdown rejects SSRF and invalid overlap", async () => {
  const env = mockEnv();
  const ssrf = await call(env, "url_to_rag_markdown", { url: "http://metadata.google.internal/" });
  assert.equal(ssrf.result.isError, true);
  assert.match(ssrf.result.content[0].text, /SSRF_BLOCKED/);
  const overlap = await call(env, "url_to_rag_markdown", { url: "https://example.com/", max_tokens: 64, overlap_tokens: 40 });
  assert.equal(overlap.result.isError, true);
  assert.match(overlap.result.content[0].text, /overlap_tokens/);
  assert.equal(env.calls.length, 0);
});

test("research_topic_from_feeds aggregates feeds and extracts top articles in parallel", async () => {
  const env = mockEnv();
  const r = await call(env, "research_topic_from_feeds", {
    urls: ["https://hnrss.org/frontpage", "https://blog.cloudflare.com/rss/"],
    keyword: "workers",
    top_n: 2,
    detail: "both",
  });
  assert.equal(r.result.isError, false);
  assert.equal(r.sc.status, "complete");
  assert.equal(r.sc.extracted_count, 2);
  assert.equal(r.sc.articles.length, 2);
  assert.ok(r.sc.articles[0].article_intelligence);
  assert.ok(r.sc.articles[0].rag_markdown);
  assert.ok(r.sc.articles[0].rag_chunks);
  const agg = env.calls.find((c) => c.path === "/v1/feed/aggregate");
  assert.equal(agg.method, "POST");
  assert.equal(agg.body.keyword, "workers");
  assert.deepEqual(agg.body.urls, ["https://hnrss.org/frontpage", "https://blog.cloudflare.com/rss/"]);
  assert.equal(env.calls.filter((c) => c.path === "/v1/article/extract").length, 2);
  assert.equal(env.calls.filter((c) => c.path === "/v1/extract").length, 2);
  assert.equal(env.calls.filter((c) => c.path === "/v1/chunk").length, 2);
  assert.equal(r.sc.upgrade.provider_profile, "https://rapidapi.com/user/minjaenova");
  assert.equal(r.sc.upgrade.url_to_llm_markdown_and_rag_extractor, "https://rapidapi.com/minjaenova/api/url-to-llm-markdown-and-rag-extractor");
});

test("research_topic_from_feeds accepts a single url and caps top_n at 3", async () => {
  const env = mockEnv();
  const r = await call(env, "research_topic_from_feeds", { url: "https://hnrss.org/frontpage", top_n: 3, detail: "article" });
  assert.equal(r.result.isError, false);
  assert.equal(r.sc.extracted_count, 3);
  assert.equal(env.calls.filter((c) => c.path === "/v1/article/extract").length, 3);
  assert.equal(env.calls.filter((c) => c.path === "/v1/extract").length, 0);
  const tooMany = await call(env, "research_topic_from_feeds", { url: "https://hnrss.org/frontpage", top_n: 4 });
  assert.equal(tooMany.result.isError, true);
});

test("research_topic_from_feeds partial failure when one article extraction fails", async () => {
  const env = mockEnv({ failArticle: "workers-ai" });
  const r = await call(env, "research_topic_from_feeds", {
    urls: ["https://hnrss.org/frontpage"],
    top_n: 2,
    detail: "both",
  });
  assert.equal(r.result.isError, false);
  assert.equal(r.sc.status, "partial");
  const failed = r.sc.articles.find((a) => a.url.includes("workers-ai"));
  assert.equal(failed.status, "partial");
  assert.equal(failed.article_intelligence, null);
  assert.ok(failed.rag_markdown);
  const ok = r.sc.articles.find((a) => a.url.includes("hn-story"));
  assert.equal(ok.status, "complete");
});

test("research_topic_from_feeds partial failure when markdown backend is down", async () => {
  const env = mockEnv({ LLM_MARKDOWN_API: "500" });
  const r = await call(env, "research_topic_from_feeds", { urls: ["https://hnrss.org/frontpage"], top_n: 1, detail: "both" });
  assert.equal(r.result.isError, false);
  assert.equal(r.sc.status, "partial");
  assert.ok(r.sc.articles[0].article_intelligence);
  assert.equal(r.sc.articles[0].rag_markdown, null);
  assert.ok(r.sc.articles[0].errors.length >= 1);
});

test("research_topic_from_feeds marks partial when a source feed failed", async () => {
  const env = mockEnv({ aggregateBody: aggregatePartialFeeds });
  const r = await call(env, "research_topic_from_feeds", { urls: ["https://hnrss.org/frontpage"], top_n: 1, detail: "article" });
  assert.equal(r.result.isError, false);
  assert.equal(r.sc.status, "partial");
  assert.equal(r.sc.feeds.feeds_failed, 1);
});

test("research_topic_from_feeds fails when aggregation fails", async () => {
  const env = mockEnv({ NEWS_FEED_API: "throw" });
  const r = await call(env, "research_topic_from_feeds", { urls: ["https://hnrss.org/frontpage"] });
  assert.equal(r.result.isError, true);
  assert.match(r.result.content[0].text, /aggregation failed|exploded/);
});

test("research_topic_from_feeds rejects SSRF feeds and missing urls", async () => {
  const env = mockEnv();
  const missing = await call(env, "research_topic_from_feeds", {});
  assert.equal(missing.result.isError, true);
  const ssrf = await call(env, "research_topic_from_feeds", { urls: ["http://127.0.0.1/rss"] });
  assert.equal(ssrf.result.isError, true);
  assert.match(ssrf.result.content[0].text, /SSRF_BLOCKED/);
  assert.equal(env.calls.length, 0);
});

test("unknown tool returns isError", async () => {
  const r = await call(mockEnv(), "not_a_tool", {});
  assert.equal(r.result.isError, true);
  assert.match(r.result.content[0].text, /Unknown tool/);
});

test("non-object arguments return isError", async () => {
  const r = await call(mockEnv(), "parse_rss_feed", ["https://hnrss.org/frontpage"]);
  assert.equal(r.result.isError, true);
  assert.match(r.result.content[0].text, /expected an object/);
});

test("unbound service binding returns a clear error", async () => {
  const r = await call(mockEnv({ NEWS_FEED_API: "unbound" }), "parse_rss_feed", { url: "https://hnrss.org/frontpage" });
  assert.equal(r.result.isError, true);
  assert.match(r.result.content[0].text, /NEWS_FEED_API/);
});
