# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
Released versions are appended by semantic-release from Conventional Commits.

## [Unreleased]

### Added

- Read-only MCP server for the OpenAI Admin API (WYREAI-664): stdio and stateless streamable HTTP (Conduit gateway) transports.
- 30 read-tier tools, one per Admin API endpoint: organization users and invites, projects with their users, service accounts, API key metadata and rate limits, Admin API key metadata, audit logs, organization and project mTLS certificates, ten usage reports (completions, embeddings, moderations, images, audio speeches, audio transcriptions, vector stores, code interpreter sessions, file search calls, web search calls), and daily costs.
- List tools expose the vendor's cursors (`after`, `before`) and `limit`; usage and cost tools expose `page` and `limit`. The vendor's `first_id`, `last_id`, `has_more`, and `next_page` come back unchanged; no automatic paging. `limit` is capped at the vendor maximum; for usage tools the cap follows `bucket_width` (1d 31, 1h 168, 1m 1440).
- Vendor errors surface as tool errors with HTTP status, error type, message, param, code, and `x-request-id`; 401/403 say an OpenAI Admin key is required and this key is invalid or lacks permission; 429 includes `Retry-After`. Redirect, oversized, unreadable, and non-JSON responses also carry `x-request-id`.
- A page larger than the output cap is shrunk item by item instead of cut as a string, so `first_id`, `last_id`, `has_more`, and `next_page` always survive; it reports `truncated`, `returned_items`, `total_items_in_page`, and a hint to use a smaller `limit`.
- Descriptions follow the vendor reference: audit-log `tenant_only` (required for tenant-scoped events), image usage `sizes` enum, and when usage results carry `project_id`/`user_id`.

### Fixed

- Redaction runs in linear time. The JWT pattern (`\beyJ...{8,}\....{8,}\....{8,}\b`) was quadratic on text such as `-eyJ` repeated (80k characters took 1.8 s; 4M characters would take over an hour) and is replaced by a single-pass scanner (4M characters in about 9 ms). The scanner also redacts a JWT glued to other text, including one glued onto the end of another JWT's signature.
- Redaction no longer throws `RangeError: Maximum call stack size exceeded` on a long `sk-` run. The `sk-[A-Za-z0-9_-]{20,}` regex overflowed V8's backtrack stack from 8M characters, which is reachable when `OPENAI_ADMIN_MAX_UPSTREAM_BYTES` is raised. The `sk-` and `Bearer` regexes are replaced by single-pass scanners that redact exactly the same text, with no unbounded regex quantifiers left. Redaction now handles 32M characters in about 60 to 330 ms.
- An oversized page is redacted once and then measured by slices, instead of re-redacting the whole page at every step of the shrink search.
- A page whose first item alone exceeds the output cap no longer comes back as an empty `data` array with a "smaller limit" hint: the start of that item is returned as marked text in `truncated_item`, with the cursors kept and a hint to step through with `limit` 1.

### Security


- Bump vite to 7.3.8 (via lockfile refresh) to fix CVE-2026-140097 / GHSA-p4f5-76q4-ffq7 in the dev server (WYREAI-2194).
- Fixed upstream host `https://api.openai.com/v1`; no base-URL setting, header, or field exists. The built URL is checked to stay on that origin and path.
- Path IDs are validated (no empty, `.`, `..`, `/`, `\`, encoded separators, or control characters) and percent-encoded.
- Redirects are never followed (`redirect: "manual"`; any 3xx is an error).
- Keys that do not start with `sk-`, and project keys (`sk-proj-`), are refused before any request with a clear "not an OpenAI Admin key" error.
- Gateway mode (`AUTH_MODE=gateway`) reads the key only from `X-OpenAI-Admin-Key` and never from the environment; the process is locked to gateway mode once the HTTP server starts. stdio reads `OPENAI_ADMIN_KEY`.
- The key is redacted from tool output, tool errors, and logs (exact match on the env key and the per-request gateway key, plus any full-length `sk-` key at a non-word boundary, so names such as `helpdesk-automation-production` are not redacted). Key hints and `*_key_id` fields are kept.
- Upstream bodies are capped at 4 MiB by default (`OPENAI_ADMIN_MAX_UPSTREAM_BYTES`), and tool output is serialized compactly and measured after redaction.
- CI installs dependencies with `npm ci --ignore-scripts`, and checkouts use `persist-credentials: false`.
- HTTP transport preserves the fleet contract: `X-Gateway-S2S` verification, fail-closed `CONDUIT_S2S_SECRET` (32+ characters, no placeholders), `X-Conduit-Tool-Tiers` can only narrow the tool set (empty header = zero tools), 1 MiB request cap, bounded upstream bodies.

### Changed

- Release images are now signed with cosign keyless signing (Sigstore, GitHub OIDC), by digest. The release workflow pin moves to `WYRE-AI/reusable-workflows@4c8ca03`, and the caller grants `actions: read` where it was missing. See "Verifying the image" in the README.

