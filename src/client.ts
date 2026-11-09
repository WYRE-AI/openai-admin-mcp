import { AsyncLocalStorage } from 'node:async_hooks';
import { validateAdminKey } from './auth.js';
import { requestTimeoutMs } from './config.js';
import { redactText, truncate } from './redact.js';
import { ArgumentError, InvalidAdminKeyError, MissingCredentialsError, OpenAiAdminApiError, OpenAiAdminAuthError, OpenAiAdminNotFoundError, OpenAiAdminPermissionError, OpenAiAdminRateLimitError } from './types.js';
import type { OpenAiAdminCredentials } from './types.js';
import { VERSION } from './version.js';

const credentialStore = new AsyncLocalStorage<OpenAiAdminCredentials>();

export function runWithCredentials<T>(credentials: OpenAiAdminCredentials, fn: () => T): T {
  return credentialStore.run(credentials, fn);
}

export function resolveCredentials(): OpenAiAdminCredentials {
  const scoped = credentialStore.getStore();
  if (scoped) return scoped;
  const adminKey = (process.env.OPENAI_ADMIN_ADMIN_KEY ?? '').trim();
  if (!adminKey) throw new MissingCredentialsError('The OpenAI Admin API key is required. Set OPENAI_ADMIN_ADMIN_KEY.');
  return { adminKey: validateAdminKey(adminKey) };
}

export interface OpenAiAdminRequest {
  method?: 'GET';
  path: string;
  query?: Record<string, string | number | boolean | readonly string[] | undefined>;
}

function buildUrl(request: OpenAiAdminRequest): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(request.query ?? {})) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) query.append(`${key}[]`, String(item));
    } else {
      query.append(key, String(value));
    }
  }
  const suffix = query.toString();
  return `https://api.openai.com/v1${request.path}${suffix ? `?${suffix}` : ''}`;
}

async function readErrorDetail(response: Response, credentials: OpenAiAdminCredentials): Promise<string> {
  const text = await response.text().catch(() => '');
  if (!text) return '';
  let detail = '';
  try {
    const parsed = JSON.parse(text) as { error?: { message?: unknown; type?: unknown; param?: unknown; code?: unknown } };
    const error = parsed.error;
    const parts: string[] = [];
    if (typeof error?.message === 'string' && error.message) parts.push(`Error message: ${error.message}`);
    if (typeof error?.type === 'string') parts.push(`Error type: ${error.type}`);
    if (typeof error?.param === 'string') parts.push(`Error parameter: ${error.param}`);
    if (typeof error?.code === 'string') parts.push(`Error code: ${error.code}`);
    detail = parts.length ? ` ${parts.join('. ')}` : ` ${truncate(text, 1500)}`;
  } catch {
    detail = ` ${truncate(text, 1500)}`;
  }
  const redactedDetail = redactText(detail, [credentials.adminKey]);
  const requestId = response.headers.get('x-request-id');
  if (requestId) return redactedDetail.trim() + ` Request ID: ${requestId}`;
  return redactedDetail.trim();
}

async function send(credentials: OpenAiAdminCredentials, request: OpenAiAdminRequest): Promise<Response> {
  const response = await fetch(buildUrl(request), {
    method: request.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${credentials.adminKey}`,
      Accept: 'application/json',
      'User-Agent': `openai-admin-mcp/${VERSION}`,
    },
    redirect: 'manual',
    signal: AbortSignal.timeout(requestTimeoutMs()),
  });

  if (response.status >= 300 && response.status < 400) {
    const detail = await readErrorDetail(response, credentials);
    throw new OpenAiAdminApiError(`The OpenAI Admin API redirected (HTTP ${response.status}).${detail}`, response.status, response.headers.get('x-request-id') ?? undefined);
  }
  if (response.status === 401) {
    const detail = await readErrorDetail(response, credentials);
    throw new OpenAiAdminAuthError(`The Admin key is required and was rejected (HTTP 401).${detail}`, response.status, response.headers.get('x-request-id') ?? undefined);
  }
  if (response.status === 403) {
    const detail = await readErrorDetail(response, credentials);
    throw new OpenAiAdminPermissionError(`The Admin key is required but lacks permission for this resource (HTTP 403).${detail}`, response.status, response.headers.get('x-request-id') ?? undefined);
  }
  if (response.status === 404) {
    const detail = await readErrorDetail(response, credentials);
    throw new OpenAiAdminNotFoundError(`The OpenAI Admin API resource was not found (HTTP 404).${detail}`, response.status, response.headers.get('x-request-id') ?? undefined);
  }
  if (response.status === 429) {
    const retryAfter = Number.parseInt(response.headers.get('retry-after') ?? '', 10);
    throw new OpenAiAdminRateLimitError(`The OpenAI Admin API rate limit was exceeded (HTTP 429).`, Number.isFinite(retryAfter) ? retryAfter : undefined);
  }
  return response;
}

export async function openAiAdminRequest(credentials: OpenAiAdminCredentials, request: OpenAiAdminRequest): Promise<unknown> {
  const response = await send(credentials, request);
  const text = await response.text();
  if (!text) return null;
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('json')) {
    throw new OpenAiAdminApiError(`The OpenAI Admin API returned malformed JSON (HTTP ${response.status}).`, response.status, response.headers.get('x-request-id') ?? undefined);
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new OpenAiAdminApiError(`The OpenAI Admin API returned malformed JSON (HTTP ${response.status}).`, response.status, response.headers.get('x-request-id') ?? undefined);
  }
}

export function describeOpenAiAdminError(error: unknown, credentials: OpenAiAdminCredentials): string {
  if (error instanceof OpenAiAdminRateLimitError) return error.message;
  if (error instanceof ArgumentError || error instanceof MissingCredentialsError || error instanceof InvalidAdminKeyError) return error.message;
  if (error instanceof OpenAiAdminAuthError || error instanceof OpenAiAdminPermissionError || error instanceof OpenAiAdminApiError) {
    const message = error.message;
    const redacted = redactText(message, [credentials.adminKey]);
    const truncated = truncate(redacted, 4000);
    if (error instanceof OpenAiAdminApiError && error.status) {
      const requestId = error.requestId ? ` Request ID: ${error.requestId}` : '';
      return `${message}${requestId}`.trim();
    }
    return truncated;
  }
  if (error instanceof OpenAiAdminNotFoundError) return error.message;
  const redacted = redactText(error instanceof Error ? error.message : String(error), [credentials.adminKey]);
  return truncate(redacted, 4000);
}

export function formatOpenAiAdminError(error: unknown, credentials: OpenAiAdminCredentials): string {
  return describeOpenAiAdminError(error, credentials);
}
