# OpenAI Admin MCP Server

A read-only [Model Context Protocol](https://modelcontextprotocol.io) server for the [OpenAI Admin API](https://platform.openai.com/docs/api-reference/administration). It gives an MSP the inventory view of a client's OpenAI organization: who has a seat, which projects and API keys exist, what is being used, what it costs, and what happened (audit log).

Every tool is a `GET` against the fixed host `https://api.openai.com/v1`. Nothing here can create, change, or delete anything in the organization.

## Tools

| # | Tool | Endpoint |
| --- | --- | --- |
| 1 | `openai_admin_users_list` | `GET /organization/users` |
| 2 | `openai_admin_user_get` | `GET /organization/users/{user_id}` |
| 3 | `openai_admin_invites_list` | `GET /organization/invites` |
| 4 | `openai_admin_invite_get` | `GET /organization/invites/{invite_id}` |
| 5 | `openai_admin_projects_list` | `GET /organization/projects` |
| 6 | `openai_admin_project_get` | `GET /organization/projects/{project_id}` |
| 7 | `openai_admin_project_users_list` | `GET /organization/projects/{project_id}/users` |
| 8 | `openai_admin_project_user_get` | `GET /organization/projects/{project_id}/users/{user_id}` |
| 9 | `openai_admin_project_service_accounts_list` | `GET /organization/projects/{project_id}/service_accounts` |
| 10 | `openai_admin_project_service_account_get` | `GET /organization/projects/{project_id}/service_accounts/{service_account_id}` |
| 11 | `openai_admin_project_api_keys_list` | `GET /organization/projects/{project_id}/api_keys` (metadata and redacted hint only, never the secret) |
| 12 | `openai_admin_project_api_key_get` | `GET /organization/projects/{project_id}/api_keys/{api_key_id}` |
| 13 | `openai_admin_project_rate_limits_list` | `GET /organization/projects/{project_id}/rate_limits` |
| 14 | `openai_admin_admin_api_keys_list` | `GET /organization/admin_api_keys` (metadata and redacted hint only, never the secret) |
| 15 | `openai_admin_admin_api_key_get` | `GET /organization/admin_api_keys/{key_id}` |
| 16 | `openai_admin_audit_logs_list` | `GET /organization/audit_logs` |
| 17 | `openai_admin_certificates_list` | `GET /organization/certificates` |
| 18 | `openai_admin_certificate_get` | `GET /organization/certificates/{certificate_id}` |
| 19 | `openai_admin_project_certificates_list` | `GET /organization/projects/{project_id}/certificates` |
| 20 | `openai_admin_usage_completions` | `GET /organization/usage/completions` |
| 21 | `openai_admin_usage_embeddings` | `GET /organization/usage/embeddings` |
| 22 | `openai_admin_usage_moderations` | `GET /organization/usage/moderations` |
| 23 | `openai_admin_usage_images` | `GET /organization/usage/images` |
| 24 | `openai_admin_usage_audio_speeches` | `GET /organization/usage/audio_speeches` |
| 25 | `openai_admin_usage_audio_transcriptions` | `GET /organization/usage/audio_transcriptions` |
| 26 | `openai_admin_usage_vector_stores` | `GET /organization/usage/vector_stores` |
| 27 | `openai_admin_usage_code_interpreter_sessions` | `GET /organization/usage/code_interpreter_sessions` |
| 28 | `openai_admin_usage_file_search_calls` | `GET /organization/usage/file_search_calls` |
| 29 | `openai_admin_usage_web_search_calls` | `GET /organization/usage/web_search_calls` |
| 30 | `openai_admin_costs` | `GET /organization/costs` (daily buckets) |

The whole catalog is one table in [`src/tools/catalog.ts`](src/tools/catalog.ts). Names follow `openai_admin_<area>_<action>`: collections end in `_list`, single objects in `_get`, and project resources start with `project_`.

**Pagination.** List tools take the vendor's cursors (`after`, and `before` where the endpoint has it) and `limit`, and return `object`, `data`, `first_id`, `last_id`, and `has_more` unchanged. Usage and cost tools take `page` (the `next_page` string from the previous response) and `limit` (number of time buckets), and return `has_more` and `next_page` unchanged. The server never pages automatically, and `limit` is capped at the vendor maximum: lists 100, costs 180, and usage per `bucket_width` (1d 31, 1h 168, 1m 1440; unset `bucket_width` is 1d).

**Large pages.** If a page does not fit under `OPENAI_ADMIN_MAX_RESPONSE_CHARS`, items are dropped from the end of `data` until it fits, and every other field (`first_id`, `last_id`, `has_more`, `next_page`) is kept. The output then says `truncated: true`, `returned_items`, `total_items_in_page`, and a hint to repeat the request with a smaller `limit` (the cursors describe the full page, so paging on from them would skip the dropped items). Only output that is not a page, or whose non-`data` fields alone are too large, is cut as a string.

**Parameters.** Usage and cost times (`start_time`, `end_time`) and audit-log `effective_at_gt|gte|lt|lte` are Unix seconds (integers). Array filters are sent in bracket form (`group_by[]=model&project_ids[]=proj_x`), and `effective_at_*` as `effective_at[gte]` etc. Enums (`group_by`, `bucket_width`, `sources`, `context_levels`, `owner_project_access`, `order`, `include`) are checked before any request. Parameters you don't set are not sent. Path IDs are validated and percent-encoded.

**Errors.** Every non-2xx answer is a tool error (`isError: true`) with the HTTP status, error type, message, `param`/`code` when present, and the `x-request-id` header as `request_id`. Redirect, oversized, unreadable, and non-JSON responses carry `request_id` too. 401/403 say an OpenAI Admin key is required and this key is invalid or lacks permission. 429 includes `Retry-After`.

## Authentication

The Admin API needs an **Admin key**, created by an org owner under OpenAI Platform > Organization settings > Admin keys. OpenAI does not document an Admin-only key prefix, so the server only refuses keys that cannot be Admin keys: anything that does not start with `sk-`, and project keys (`sk-proj-...`). Those are rejected before any request with "This is not an OpenAI Admin key". Any other non-Admin key gets the API's 401/403.

| Mode | Where the key comes from |
| --- | --- |
| stdio | `OPENAI_ADMIN_KEY` |
| HTTP, `AUTH_MODE=env` | `OPENAI_ADMIN_KEY` (startup refuses a missing or project key) |
| HTTP, `AUTH_MODE=gateway` (container default) | The `X-OpenAI-Admin-Key` header on each request, **only**. The environment is never read, and the process stays locked to gateway mode once started. |

Every upstream request sends `Authorization: Bearer <key>`, `accept: application/json`, and `user-agent: openai-admin-mcp/<version>`. No `OpenAI-Organization` header is sent: the organization is resolved from the key.

## Tool tiers

All tools are tier `read`, and `read` is the default (`OPENAI_ADMIN_TOOL_TIERS=read`). The tier machinery matches the rest of the fleet: Conduit's `X-Conduit-Tool-Tiers` header can only narrow the set, and a present-but-empty (or non-`read`) header exposes zero tools.

## Configuration

| Variable | Default | Description |
| --- | --- | --- |
| `OPENAI_ADMIN_KEY` | unset | Admin key for stdio and `AUTH_MODE=env`. Ignored in gateway mode. |
| `OPENAI_ADMIN_TOOL_TIERS` | `read` | Comma-separated tiers. Only `read` is valid. |
| `MCP_TRANSPORT` | `stdio` | `stdio` or `http`. The image sets `http`. |
| `AUTH_MODE` | `env` | `env` or `gateway`. The image sets `gateway`. |
| `MCP_HTTP_HOST` | `127.0.0.1` | HTTP bind address. The image sets `0.0.0.0`. |
| `MCP_HTTP_PORT` | `8080` | HTTP port. |
| `MCP_ALLOWED_HOSTS` | unset | Optional `Host` header allowlist for `/mcp`. |
| `CONDUIT_S2S_SECRET` | unset | Required for HTTP. 32+ characters, not a placeholder (`openssl rand -hex 32`). Never logged. |
| `MCP_ALLOW_INSECURE_DEV` | unset | `1` = local development without S2S; binds 127.0.0.1 only. |
| `OPENAI_ADMIN_REQUEST_TIMEOUT_MS` | `30000` | Upstream request timeout (max 120000). |
| `OPENAI_ADMIN_MAX_RESPONSE_CHARS` | `60000` | Tool output cap, measured after redaction. Pages are shrunk item by item so cursors survive. |
| `OPENAI_ADMIN_MAX_UPSTREAM_BYTES` | `4194304` (4 MiB) | Upstream body cap, enforced while streaming (max 128 MiB). |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error`. Logs go to stderr and are redacted. |

See [`.env.example`](.env.example).

## Running

### stdio

```bash
npm ci && npm run build
OPENAI_ADMIN_KEY=sk-admin-... node dist/index.js
```

### HTTP behind the Conduit gateway

```bash
export CONDUIT_S2S_SECRET="$(openssl rand -hex 32)"
docker compose up --build
```

`GET /health` is unauthenticated liveness only and reads no credentials. `POST /mcp` requires a valid `X-Gateway-S2S` header and, in gateway mode, `X-OpenAI-Admin-Key`.

## Security

- Fixed upstream host; no base-URL override exists, and the built URL is checked to stay on `https://api.openai.com/v1` at the expected path.
- Redirects are never followed; any 3xx is an error.
- Keys that are not `sk-` keys, and `sk-proj-` keys, are refused before any request; the key is restricted to visible ASCII.
- The key is redacted from tool output, tool errors, and logs (exact match on the env key and the per-request gateway key, plus any full-length `sk-` key that starts at a non-word boundary, so names like `helpdesk-automation-production` are left alone). Key hints such as `redacted_value: "sk-abc...def"` and ID fields such as `api_key_id` are kept. Unexpected internal errors are reported generically.
- HTTP fails closed without a real `CONDUIT_S2S_SECRET`; S2S verification is the fleet's shared `s2s-verify.ts`.
- Only arguments declared in a tool's schema reach the handler.

## Development

```bash
npm ci --ignore-scripts
npm run build
npm test
npm run lint
npm run lint:destructive
npm run smoke
npm run typecheck
```

Tests mock `fetch`; nothing calls an OpenAI host. `npm run smoke` starts the built stdio server and checks the 30-tool read-only surface and key refusal without any network call.

## Verifying the image

Release images on `ghcr.io/wyre-ai/openai-admin-mcp` are signed with
[cosign](https://docs.sigstore.dev/cosign/overview/) keyless signing (Sigstore,
GitHub OIDC) by the shared
[release workflow](https://github.com/WYRE-AI/reusable-workflows#verifying-the-image).
Releases published before signing was turned on are not signed.

**cosign v3 or later is required.** Images are signed with cosign v3, which uses
the new Sigstore bundle format; cosign v2 does not find the signature.

Resolve the tag to a digest, then verify the digest:

```bash
IMAGE=ghcr.io/wyre-ai/openai-admin-mcp
DIGEST=$(docker buildx imagetools inspect "$IMAGE:latest" --format '{{json .Manifest.Digest}}' | tr -d '"')

cosign verify "$IMAGE@$DIGEST" \
  --certificate-identity-regexp '^https://github\.com/WYRE-AI/reusable-workflows/\.github/workflows/mcp-server-release\.yml@.+$' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  --certificate-github-workflow-repository WYRE-AI/openai-admin-mcp \
  --certificate-github-workflow-ref refs/heads/main \
  --certificate-github-workflow-trigger push
```

Deploy by the `@sha256:...` digest, not a tag. Each release's workflow summary
prints the digest and this command with the values filled in.

## License

[MIT](LICENSE)
