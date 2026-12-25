# News, RSS/Atom Feed & Web-to-Markdown RAG MCP Server

Remote [Model Context Protocol](https://modelcontextprotocol.io) server for AI agents that need live news, RSS/Atom/RDF/JSON feeds, article intelligence, and LLM-ready Markdown with RAG chunks.

- **Live MCP endpoint:** https://news-rag-mcp.minjae-nova.workers.dev/mcp
- **Health:** https://news-rag-mcp.minjae-nova.workers.dev/health
- **Official MCP Registry:** `dev.workers.minjae-nova.news-rag-mcp/news-rag`
- **Transport:** Streamable HTTP, JSON-RPC 2.0

The Worker calls two backend Workers through Cloudflare service bindings:

| Binding | Service | Used for |
| --- | --- | --- |
| `NEWS_FEED_API` | `news-feed-intel-api` | `GET /v1/feed/parse`, `POST /v1/feed/aggregate`, `GET /v1/feed/discover`, `GET /v1/article/extract` |
| `LLM_MARKDOWN_API` | `llm-markdown-extractor-api` | `GET /v1/extract`, `GET /v1/chunk` |

## Tools

| Tool | What it does |
| --- | --- |
| `parse_rss_feed` | Parse RSS 2.0, Atom 1.0, RDF or JSON Feed into normalized articles, with optional sentiment, keyword filter and sort. |
| `aggregate_news_feeds` | Merge and deduplicate up to 10 feeds chronologically, with optional keyword filtering. |
| `discover_site_feeds` | Auto-discover RSS, Atom and JSON Feed URLs from a website. |
| `extract_article_intelligence` | Extract article text, Markdown, author, keywords, entities, language and sentiment from a news or blog URL. |
| `url_to_rag_markdown` | Convert a public web page into clean LLM-ready Markdown and heading-aware RAG chunks. |
| `research_topic_from_feeds` | One-shot research: aggregate feeds, optionally filter by keyword, then extract article intelligence and RAG Markdown for the top 1–3 matches in parallel. Partial failures are returned without dropping successful sections. |

Private, loopback, link-local, metadata and credentialed URLs are rejected before any upstream call.

## Client setup

### Cursor

```json
{
  "mcpServers": {
    "news-rag": {
      "url": "https://news-rag-mcp.minjae-nova.workers.dev/mcp"
    }
  }
}
```

### Claude Desktop

Claude Desktop can reach a remote Streamable HTTP server through `mcp-remote`:

```json
{
  "mcpServers": {
    "news-rag": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://news-rag-mcp.minjae-nova.workers.dev/mcp"]
    }
  }
}
```

### Windsurf

```json
{
  "mcpServers": {
    "news-rag": {
      "serverUrl": "https://news-rag-mcp.minjae-nova.workers.dev/mcp"
    }
  }
}
```

### Cline

```json
{
  "mcpServers": {
    "news-rag": {
      "url": "https://news-rag-mcp.minjae-nova.workers.dev/mcp",
      "type": "streamableHttp"
    }
  }
}
```

## Example

```bash
curl -sS https://news-rag-mcp.minjae-nova.workers.dev/mcp \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"parse_rss_feed","arguments":{"url":"https://hnrss.org/frontpage","limit":5,"sort":"newest"}}}'
```

```bash
curl -sS https://news-rag-mcp.minjae-nova.workers.dev/mcp \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"research_topic_from_feeds","arguments":{"urls":["https://hnrss.org/frontpage","https://blog.cloudflare.com/rss/"],"top_n":2}}}'
```

## Production APIs on RapidAPI

| API | Where |
| --- | --- |
| Provider profile | [rapidapi.com/user/minjaenova](https://rapidapi.com/user/minjaenova) |
| URL to LLM Markdown and RAG Extractor (RapidAPI #8) | [rapidapi.com/minjaenova/api/url-to-llm-markdown-and-rag-extractor](https://rapidapi.com/minjaenova/api/url-to-llm-markdown-and-rag-extractor) |

This MCP server is for interactive agent research. Use the RapidAPI listings for high-volume or production REST access.

## Protocol

JSON-RPC 2.0 over Streamable HTTP on `POST /mcp`.

Supported methods: `initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call`.

Other endpoints:

- `GET /health` (reports both backend bindings)
- `GET /` landing JSON
- `GET /.well-known/mcp/server-card.json`
- `GET /.well-known/mcp-registry-auth`

## Development

```bash
npm test
```

## License

MIT
