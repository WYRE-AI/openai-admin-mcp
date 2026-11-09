# openai-admin-mcp

A read-only Model Context Protocol server for the OpenAI Admin API, designed for MSPs that need seat, key, certificate, audit, and spend visibility.

## Scope

The server exposes 30 read-only tools under the `openai_admin_` namespace. It calls the fixed OpenAI Admin API base URL:

```text
https://api.openai.com/v1
```

It never accepts a base URL, sends an organization header, or performs writes.

## Tools

The tools cover:

- Organization users, invites, projects, service accounts, and project access.
- Redacted project and organization API key metadata.
- Project rate limits and OpenAI Admin API key metadata.
- Audit logs and mTLS certificates.
- Completions, embeddings, moderations, images, audio, vector-store, code-interpreter, file-search, and web-search usage.
- Daily OpenAI costs.

Key-listing tools return only metadata and hints. They never return secret values.

## Configuration

```bash
cp .env.example .env
```

| Variable | Description |
| --- | --- |
| `OPENAI_ADMIN_ADMIN_KEY` | OpenAI Admin API key. Required for stdio and for `AUTH_MODE=env`. |
| `OPENAI_ADMIN_AUTH_MODE` | `env` or `gateway`. Defaults to `env`. |
| `OPENAI_ADMIN_TOOL_TIERS` | Comma-separated tiers. This server only defines `read`, which is also the default. |
| `OPENAI_ADMIN_HTTP_HOST` | HTTP bind host. Defaults to `127.0.0.1`. |
| `OPENAI_ADMIN_HTTP_PORT` | HTTP bind port. Defaults to `8080`. |
| `OPENAI_ADMIN_S2S_SECRET` | Gateway service-to-service secret. Required for gateway HTTP startup. |
| `OPENAI_ADMIN_ALLOW_INSECURE_DEV` | Set to `1` only for local HTTP development without an S2S secret. |
| `OPENAI_ADMIN_REQUEST_TIMEOUT_MS` | Request timeout. Defaults to `30000`. |
| `OPENAI_ADMIN_MAX_RESPONSE_CHARS` | Tool response character limit. Defaults to `60000`. |
| `OPENAI_ADMIN_MAX_UPSTREAM_BYTES` | Upstream response byte limit. Defaults to `16777216`. |
| `LOG_LEVEL` | `debug`, `info`, `warn`, or `error`. |

## Authentication

### stdio

Set `OPENAI_ADMIN_ADMIN_KEY`.

### Gateway

Set `AUTH_MODE=gateway`. The gateway sends:

- `X-OpenAI-Admin-Key`: the OpenAI Admin API key.
- `X-Gateway-S2S`: HMAC-SHA256 signed proof.
- `X-Conduit-Tool-Tiers`: optional narrowing header.

The process never reads `OPENAI_ADMIN_ADMIN_KEY` in gateway mode.

## Security

- All tools are read tier and marked read-only.
- The fixed OpenAI base URL is used.
- Redirects use `manual` and are treated as errors.
- Requests send `Authorization`, `Accept`, and the `openai-admin-mcp` user agent.
- No OpenAI organization header is sent.
- Admin keys must start with `sk-` and must not start with `sk-proj-`.
- Tool errors redact credentials and include the upstream `x-request-id` when available.

## Development

```bash
npm ci
npm run build
npm test
npm run lint
npm run lint:destructive
npm run smoke
```

The smoke test performs no outbound network call.
