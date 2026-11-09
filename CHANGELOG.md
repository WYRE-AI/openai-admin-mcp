# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
Released versions are appended by semantic-release from Conventional Commits.

## [Unreleased]

### Added

- Read-only MCP server for the OpenAI Admin API (WYREAI-664): stdio and stateless streamable HTTP (Conduit gateway) transports.
- 30 read-tier tools, one per Admin API endpoint: organization users and invites, projects with their users, service accounts, API key metadata and rate limits, Admin API key metadata, audit logs, organization and project mTLS certificates, ten usage reports (completions, embeddings, moderations, images, audio speeches, audio transcriptions, vector stores, code interpreter sessions, file search calls, web search calls), and daily costs.
- List tools expose the vendor's cursors (`after`, `before`) and `limit`; usage and cost tools expose `page` and `limit`. The vendor's `first_id`, `last_id`, `has_more`, and `next_page` come back unchanged; no automatic paging. `limit` is capped at the vendor maximum.
- Vendor errors surface as tool errors with HTTP status, error type, message, param, code, and `x-request-id`; 401/403 say an OpenAI Admin key is required and this key is invalid or lacks permission; 429 includes `Retry-After`.

### Security

- Fixed upstream host `https://api.openai.com/v1`; no base-URL setting, header, or field exists. The built URL is checked to stay on that origin and path.
- Path IDs are validated (no empty, `.`, `..`, `/`, `\`, encoded separators, or control characters) and percent-encoded.
- Redirects are never followed (`redirect: "manual"`; any 3xx is an error).
- Keys that do not start with `sk-`, and project keys (`sk-proj-`), are refused before any request with a clear "not an OpenAI Admin key" error.
- Gateway mode (`AUTH_MODE=gateway`) reads the key only from `X-OpenAI-Admin-Key` and never from the environment; the process is locked to gateway mode once the HTTP server starts. stdio reads `OPENAI_ADMIN_KEY`.
- The key is redacted from tool output, tool errors, and logs (exact match on the env key and the per-request gateway key, plus any full-length `sk-` key). Key hints and `*_key_id` fields are kept.
- Upstream bodies are capped at 4 MiB by default (`OPENAI_ADMIN_MAX_UPSTREAM_BYTES`), and tool output is serialized compactly before truncation.
- CI installs dependencies with `npm ci --ignore-scripts`, and checkouts use `persist-credentials: false`.
- HTTP transport preserves the fleet contract: `X-Gateway-S2S` verification, fail-closed `CONDUIT_S2S_SECRET` (32+ characters, no placeholders), `X-Conduit-Tool-Tiers` can only narrow the tool set (empty header = zero tools), 1 MiB request cap, bounded upstream bodies.
