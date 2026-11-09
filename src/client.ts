/**
 * The only path to the OpenAI Admin API. The host is a compile-time
 * constant (never tenant-supplied), so there is no base-URL, host-allowlist,
 * or DNS-pinning layer; what remains is the request contract:
 * - GET only, fixed headers, redirect: "manual" and every 3xx is an error;
 * - the URL is built from an already-encoded path and checked to stay on
 *   https://api.openai.com/v1 at exactly that path;
 * - response bodies are bounded while streaming;
 * - every non-2xx is an error that keeps HTTP status, error type, message,
 *   param, code, and the x-request-id header; every other error about a
 *   received response (redirect, oversized, unreadable, non-JSON) keeps
 *   x-request-id too.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { validateAdminKey } from './auth.js';
import { ADMIN_KEY_ENV, isGatewayMode, maxUpstreamBytes, requestTimeoutMs } from './config.js';
import { AdminApiError, AdminKeyError, ArgumentError, type OpenAiAdminCredentials } from './types.js';
import { VERSION } from './version.js';

export const OPENAI_API_ORIGIN = 'https://api.openai.com';
export const OPENAI_API_PREFIX = '/v1';

const credentialStore = new AsyncLocalStorage<OpenAiAdminCredentials>();
const callerSignal = new AsyncLocalStorage<AbortSignal>();

/** Runs fn with per-request credentials (gateway mode: from X-OpenAI-Admin-Key). */
export function runWithCredentials<T>(creds: OpenAiAdminCredentials, fn: () => T): T {
  return credentialStore.run(creds, fn);
}

/** The per-request (gateway) key in scope, if any. Used by the logger to redact it exactly. */
export function scopedAdminKey(): string | undefined {
  return credentialStore.getStore()?.adminKey.trim() || undefined;
}

/** Per-request credentials if in scope; otherwise OPENAI_ADMIN_KEY, except in gateway mode, which never reads env. */
export function resolveCredentials(): OpenAiAdminCredentials {
  const scoped = credentialStore.getStore();
  if (scoped) return scoped;
  if (isGatewayMode()) {
    throw new AdminKeyError('No OpenAI Admin key on this request. Gateway mode requires the X-OpenAI-Admin-Key header.');
  }
  const adminKey = process.env[ADMIN_KEY_ENV]?.trim();
  if (!adminKey) throw new AdminKeyError(`No OpenAI Admin key configured. Set ${ADMIN_KEY_ENV}.`);
  return { adminKey };
}

/** Runs fn with the MCP request's cancellation signal, so upstream calls abort when the client cancels or disconnects. */
export function runWithAbortSignal<T>(signal: AbortSignal | undefined, fn: () => T): T {
  return signal ? callerSignal.run(signal, fn) : fn();
}

function requestSignal(): AbortSignal {
  const timeout = AbortSignal.timeout(requestTimeoutMs());
  const caller = callerSignal.getStore();
  return caller ? AbortSignal.any([timeout, caller]) : timeout;
}

export type QueryValue = string | number | boolean | readonly string[];

export interface AdminRequest {
  /** Path under /v1 with every dynamic segment already validated and percent-encoded, e.g. `/organization/users`. */
  path: string;
  /** Wire names as the vendor expects them, e.g. `group_by[]` or `effective_at[gte]`. Arrays repeat the key. */
  query?: Record<string, QueryValue | undefined>;
}

export function buildUrl(path: string, query: AdminRequest['query'] = {}): URL {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) for (const item of value) params.append(key, item);
    else params.append(key, String(value));
  }
  const fullPath = `${OPENAI_API_PREFIX}${path}`;
  const qs = params.toString();
  const url = new URL(`${fullPath}${qs ? `?${qs}` : ''}`, OPENAI_API_ORIGIN);
  if (url.origin !== OPENAI_API_ORIGIN || url.pathname !== fullPath) {
    throw new ArgumentError('Refusing to call a path outside the OpenAI Admin API.');
  }
  return url;
}

export async function adminGet(creds: OpenAiAdminCredentials, req: AdminRequest): Promise<unknown> {
  const adminKey = validateAdminKey(creds.adminKey);
  const url = buildUrl(req.path, req.query);
  // No OpenAI-Organization header: the organization is resolved from the Admin key.
  const headers: Record<string, string> = {
    authorization: `Bearer ${adminKey}`,
    accept: 'application/json',
    'user-agent': `openai-admin-mcp/${VERSION}`,
  };

  let res: Response;
  try {
    res = await fetch(url, { method: 'GET', headers, redirect: 'manual', signal: requestSignal() });
  } catch (err) {
    const aborted = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    throw new AdminApiError(aborted ? 'The OpenAI Admin API request timed out or was cancelled.' : 'Could not reach the OpenAI Admin API (network error).');
  }

  if ((res.status >= 300 && res.status < 400) || res.type === 'opaqueredirect') {
    await res.body?.cancel().catch(() => undefined);
    throw responseError(res, `OpenAI Admin API answered GET ${OPENAI_API_PREFIX}${req.path} with a redirect (HTTP ${res.status}); refusing to follow it.`);
  }
  if (!res.ok) throw await vendorError(res);

  const text = await readBoundedText(res, maxUpstreamBytes());
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw responseError(res, `OpenAI Admin API returned a non-JSON body for GET ${OPENAI_API_PREFIX}${req.path}.`);
  }
}

/** An error about a response we did receive, carrying its x-request-id (in the message, for support tickets, and on the error). */
function responseError(res: Response, message: string): AdminApiError {
  const requestId = res.headers.get('x-request-id') ?? undefined;
  return new AdminApiError(requestId ? `${message} (request_id: ${requestId})` : message, res.status, requestId);
}

const MAX_VENDOR_MESSAGE = 1000;

/** Builds the tool error for a non-2xx response from the vendor body {"error":{message,type,param,code}} and x-request-id. */
async function vendorError(res: Response): Promise<AdminApiError> {
  const body = await readBoundedText(res, 64 * 1024).catch(() => '');
  let type: string | undefined;
  let message: string | undefined;
  let param: string | undefined;
  let code: string | undefined;
  try {
    const parsed = JSON.parse(body) as { error?: { type?: unknown; message?: unknown; param?: unknown; code?: unknown } };
    if (typeof parsed.error?.type === 'string') type = parsed.error.type;
    if (typeof parsed.error?.message === 'string') message = parsed.error.message;
    if (typeof parsed.error?.param === 'string') param = parsed.error.param;
    if (typeof parsed.error?.code === 'string') code = parsed.error.code;
  } catch {
    message = body.trim() || undefined;
  }
  const requestId = res.headers.get('x-request-id') ?? undefined;

  const status = res.status;
  const hint =
    status === 401 || status === 403
      ? ': an OpenAI Admin key is required, and this key is invalid or lacks permission for this endpoint'
      : status === 404
        ? ': resource not found'
        : status === 429
          ? ': rate limited'
          : '';
  const retryAfter = status === 429 ? Number.parseInt(res.headers.get('retry-after') ?? '', 10) : Number.NaN;
  const detail = [param ? `param: ${param}` : undefined, code ? `code: ${code}` : undefined].filter(Boolean).join(', ');
  const parts = [
    `OpenAI Admin API error (HTTP ${status}${type ? ` ${type}` : ''})${hint}.`,
    message ? message.slice(0, MAX_VENDOR_MESSAGE) : undefined,
    detail ? `(${detail})` : undefined,
    Number.isFinite(retryAfter) ? `Retry after ${retryAfter}s.` : undefined,
    requestId ? `(request_id: ${requestId})` : undefined,
  ];
  return new AdminApiError(parts.filter(Boolean).join(' '), status, requestId);
}

/** Reads a response body as text, cancelling the stream as soon as it exceeds maxBytes. */
async function readBoundedText(res: Response, maxBytes: number): Promise<string> {
  const tooLarge = () => responseError(res, `OpenAI Admin API response exceeded ${maxBytes} bytes; narrow the query with limit or a shorter time range.`);
  const declared = Number.parseInt(res.headers.get('content-length') ?? '', 10);
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel().catch(() => undefined);
    throw tooLarge();
  }
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    let chunk: Awaited<ReturnType<typeof reader.read>>;
    try {
      chunk = await reader.read();
    } catch (err) {
      const aborted = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      throw responseError(
        res,
        aborted ? 'The OpenAI Admin API request timed out or was cancelled.' : 'Could not read the OpenAI Admin API response (network error).',
      );
    }
    const { done, value } = chunk;
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}
