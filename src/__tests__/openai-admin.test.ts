import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildToolset, resetToolsets, toolsetForTiers } from '../tools/index.js';
import { openAiAdminRequest, resolveCredentials, runWithCredentials } from '../client.js';
import { OPENAI_ADMIN_TOOLS } from '../tools/openai-admin.js';
import { ALL_TIERS, DEFAULT_TIERS, parseToolTiers, type ToolTier } from '../config.js';
import { redactText } from '../redact.js';

const adminKey = 'sk-admin-test';

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

describe('OpenAI Admin MCP', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    resetToolsets();
    process.env.OPENAI_ADMIN_ADMIN_KEY = adminKey;
    process.env.OPENAI_ADMIN_TOOL_TIERS = '';
  });

  afterEach(() => {
    resetToolsets();
    delete process.env.OPENAI_ADMIN_ADMIN_KEY;
    delete process.env.OPENAI_ADMIN_TOOL_TIERS;
  });

  it('exposes exactly 30 read-tier tools', () => {
    const toolset = buildToolset(new Set(DEFAULT_TIERS));
    expect(toolset.tools).toHaveLength(30);
    expect(OPENAI_ADMIN_TOOLS).toHaveLength(30);
    expect(toolset.tools.map((tool) => tool.name).sort()).toEqual(
      OPENAI_ADMIN_TOOLS.map((tool) => tool.tool.name).sort(),
    );
    expect(toolset.tools.every((tool) => tool.annotations?.readOnlyHint === true)).toBe(true);
    expect(ALL_TIERS).toContain('read');
    expect(DEFAULT_TIERS).toEqual(['read']);
    expect(parseToolTiers(undefined).has('read')).toBe(true);
  });

  it('sends the exact OpenAI Admin request headers and pagination', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ object: 'list', data: [], first_id: null, last_id: null, has_more: false }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await buildToolset(new Set(['read'])).dispatch('openai_admin_users_list', {
      after: 'cursor-1',
      limit: 7,
    });

    expect(result.isError).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(String(url)).toBe('https://api.openai.com/v1/organization/users?after=cursor-1&limit=7');
    expect(new URL(String(url)).searchParams.get('after')).toBe('cursor-1');
    expect(new URL(String(url)).searchParams.get('limit')).toBe('7');
    expect(init.method).toBe('GET');
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${adminKey}`);
    expect(headers.Accept).toBe('application/json');
    expect(headers['User-Agent']).toMatch(/^openai-admin-mcp\//);
    expect(headers['OpenAI-Organization']).toBeUndefined();
  });

  it('rejects keys that are not OpenAI Admin keys', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    process.env.OPENAI_ADMIN_ADMIN_KEY = 'org-key-not-supported';
    const toolset = buildToolset(new Set(['read']));
    const result = await toolset.dispatch('openai_admin_users_list', {});
    expect(result.isError).toBe(true);
    expect(result.content[0]).toMatchObject({ type: 'text', text: expect.stringContaining('this is not an Admin key') });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses redirects', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 302, headers: { location: 'https://example.com' } })));
    const error = await openAiAdminRequest(resolveCredentials(), { path: '/organization/users' }).then(() => null).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
  });

  it('maps vendor errors and includes the request id', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(
      { error: { message: 'Admin key is invalid.', type: 'invalid_api_key', param: null, code: 'invalid_key' } },
      401,
      { 'x-request-id': 'req_test_123' },
    )));
    const error = await openAiAdminRequest(resolveCredentials(), { path: '/organization/users' }).then(() => null).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    expect(String((error as Error).message)).toContain('Admin key is required');
    expect(String((error as Error).message)).toContain('req_test_123');
  });

  it('uses gateway credentials only from the request context', () => {
    process.env.OPENAI_ADMIN_ADMIN_KEY = 'sk-env-test';
    const credentials = runWithCredentials({ adminKey: 'sk-gw-test' }, () => resolveCredentials());
    expect(credentials.adminKey).toBe('sk-gw-test');
  });

  it('redacts admin keys from error text', () => {
    expect(redactText(`Bearer ${adminKey}`, [adminKey])).toBe('Bearer [REDACTED]');
  });

  it('narrows tiers to an empty toolset', () => {
    const toolset = toolsetForTiers(new Set<ToolTier>());
    expect(toolset.tools).toHaveLength(0);
  });
});
