import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveCredentials, runWithCredentials } from '../client.js';
import { lockGatewayMode, resetGatewayLock } from '../config.js';
import { createServer } from '../server.js';
import { getDefaultToolset } from '../tools/index.js';
import { logger } from '../utils/logger.js';
import { VERSION } from '../version.js';
import {
  always,
  FAKE_ADMIN_KEY,
  FAKE_ENV_ADMIN_KEY,
  FAKE_PROJECT_KEY,
  jsonResponse,
  mockOpenAI,
  textOf,
  vendorError,
} from './helpers.js';

const USERS = 'openai_admin_users_list';
const T0 = 1_730_419_200;

let logSpy: ReturnType<typeof vi.spyOn>;
const logged = () => logSpy.mock.calls.map((c) => c.map(String).join(' ')).join('\n');

beforeEach(() => {
  process.env.OPENAI_ADMIN_KEY = FAKE_ADMIN_KEY;
  process.env.LOG_LEVEL = 'debug';
  logSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  logSpy.mockRestore();
  resetGatewayLock();
  for (const k of ['OPENAI_ADMIN_KEY', 'AUTH_MODE', 'OPENAI_ADMIN_MAX_UPSTREAM_BYTES']) delete process.env[k];
  process.env.LOG_LEVEL = 'error';
});

describe('upstream request headers', () => {
  it('sends exactly authorization, accept, user-agent (no OpenAI-Organization) and redirect: manual', async () => {
    const { calls } = mockOpenAI([always(() => jsonResponse({ object: 'list', data: [], has_more: false }))]);
    const res = await getDefaultToolset().dispatch(USERS, {});
    expect(res.isError, textOf(res)).toBeFalsy();
    expect(calls).toHaveLength(1);
    expect(calls[0].headers).toEqual({
      authorization: `Bearer ${FAKE_ADMIN_KEY}`,
      accept: 'application/json',
      'user-agent': `openai-admin-mcp/${VERSION}`,
    });
    expect(calls[0].redirect).toBe('manual');
  });

  it('every one of the 30 tools sends the same three headers and nothing org- or project-scoped', async () => {
    const { calls } = mockOpenAI([always(() => jsonResponse({ object: 'list', data: [] }))]);
    const ts = getDefaultToolset();
    for (const tool of ts.tools) {
      const required = tool.inputSchema.required ?? [];
      const args = Object.fromEntries(required.map((k) => [k, k === 'start_time' ? T0 : 'id_1']));
      const res = await ts.dispatch(tool.name, args);
      expect(res.isError, `${tool.name}: ${textOf(res)}`).toBeFalsy();
    }
    expect(calls).toHaveLength(30);
    for (const call of calls) {
      expect(Object.keys(call.headers).sort(), call.url.pathname).toEqual(['accept', 'authorization', 'user-agent']);
      expect(call.method).toBe('GET');
    }
  });

  it('reports the package version in user-agent', () => {
    expect(VERSION).toMatch(/^\d+\.\d+\.\d+/);
  });
});

describe('admin key validation', () => {
  it.each([FAKE_PROJECT_KEY, 'sk-proj-abc', 'not-a-key', 'org-1234567890', 'Bearer sk-admin-abc'])(
    'rejects %j as not an Admin key without calling upstream',
    async (key) => {
      process.env.OPENAI_ADMIN_KEY = key;
      const { calls } = mockOpenAI([always(() => jsonResponse({}))]);
      const res = await getDefaultToolset().dispatch(USERS, {});
      expect(res.isError).toBe(true);
      expect(textOf(res)).toMatch(/not an OpenAI Admin key/);
      expect(textOf(res)).not.toContain(key);
      expect(calls).toHaveLength(0);
    },
  );

  it('accepts any other sk- key (OpenAI documents no Admin-only prefix)', async () => {
    process.env.OPENAI_ADMIN_KEY = 'sk-admin-0123456789abcdefghij';
    const { calls } = mockOpenAI([always(() => jsonResponse({ object: 'list', data: [] }))]);
    const res = await getDefaultToolset().dispatch(USERS, {});
    expect(res.isError, textOf(res)).toBeFalsy();
    expect(calls).toHaveLength(1);
  });

  it('rejects a key containing whitespace or control characters', async () => {
    process.env.OPENAI_ADMIN_KEY = 'sk-admin-abc\r\nX-Injected: 1';
    const { calls } = mockOpenAI([always(() => jsonResponse({}))]);
    const res = await getDefaultToolset().dispatch(USERS, {});
    expect(res.isError).toBe(true);
    expect(textOf(res)).not.toContain('X-Injected');
    expect(calls).toHaveLength(0);
  });

  it('reports a missing key clearly in stdio mode', async () => {
    delete process.env.OPENAI_ADMIN_KEY;
    const { calls } = mockOpenAI();
    const res = await getDefaultToolset().dispatch(USERS, {});
    expect(res.isError).toBe(true);
    expect(textOf(res)).toMatch(/OPENAI_ADMIN_KEY/);
    expect(calls).toHaveLength(0);
  });
});

describe('redirects', () => {
  it.each([301, 302, 303, 307, 308])('refuses HTTP %i and never follows Location', async (status) => {
    const { calls } = mockOpenAI([always(() => new Response(null, { status, headers: { location: 'https://evil.example.net/steal' } }))]);
    const res = await getDefaultToolset().dispatch(USERS, {});
    expect(res.isError).toBe(true);
    expect(textOf(res)).toMatch(new RegExp(`redirect.*HTTP ${status}|HTTP ${status}.*redirect`, 'i'));
    expect(calls).toHaveLength(1);
    expect(calls[0].url.hostname).toBe('api.openai.com');
  });
});

describe('error mapping', () => {
  it.each([
    [400, 'invalid_request_error', /HTTP 400/, /Upstream says/],
    [401, 'invalid_request_error', /HTTP 401/, /OpenAI Admin key is required.*lacks permission|lacks permission.*OpenAI Admin key is required/],
    [403, 'invalid_request_error', /HTTP 403/, /OpenAI Admin key is required.*lacks permission|lacks permission.*OpenAI Admin key is required/],
    [404, 'invalid_request_error', /HTTP 404/, /not found/i],
    [429, 'rate_limit_exceeded', /HTTP 429/, /rate/i],
    [500, 'server_error', /HTTP 500/, /Upstream says/],
    [503, 'server_error', /HTTP 503/, /Upstream says/],
  ])('HTTP %i is a tool error with status, vendor message and x-request-id', async (status, type, statusRe, hintRe) => {
    mockOpenAI([always(() => vendorError(status, type, `Upstream says ${type}`, `req_${status}_abc`))]);
    const res = await getDefaultToolset().dispatch(USERS, {});
    expect(res.isError).toBe(true);
    const text = textOf(res);
    expect(text).toMatch(statusRe);
    expect(text).toMatch(hintRe);
    expect(text).toContain(`Upstream says ${type}`);
    expect(text).toContain(`request_id: req_${status}_abc`);
    expect(text.split(`req_${status}_abc`)).toHaveLength(2);
  });

  it('keeps the vendor param and code', async () => {
    mockOpenAI([always(() => vendorError(400, 'invalid_request_error', 'Invalid value', 'req_p', { param: 'limit', code: 'invalid_value' }))]);
    const text = textOf(await getDefaultToolset().dispatch(USERS, {}));
    expect(text).toContain('param: limit');
    expect(text).toContain('code: invalid_value');
  });

  it('includes Retry-After, the vendor message and request id on 429', async () => {
    mockOpenAI([
      always(() =>
        jsonResponse({ error: { message: 'slow down', type: 'rate_limit_exceeded', param: null, code: null } }, 429, {
          'retry-after': '17',
          'x-request-id': 'req_rl',
        }),
      ),
    ]);
    const text = textOf(await getDefaultToolset().dispatch(USERS, {}));
    expect(text).toMatch(/Retry after 17s/);
    expect(text).toContain('slow down');
    expect(text).toContain('request_id: req_rl');
  });

  it('handles a non-JSON error body', async () => {
    mockOpenAI([always(() => new Response('<html>Bad gateway</html>', { status: 502, headers: { 'x-request-id': 'req_hdr_1' } }))]);
    const res = await getDefaultToolset().dispatch(USERS, {});
    expect(res.isError).toBe(true);
    expect(textOf(res)).toMatch(/HTTP 502/);
    expect(textOf(res)).toContain('request_id: req_hdr_1');
  });

  it('maps a network failure to a clear error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed'); }));
    const res = await getDefaultToolset().dispatch(USERS, {});
    expect(res.isError).toBe(true);
    expect(textOf(res)).toMatch(/could not reach/i);
  });

  describe('x-request-id on every error path that has a response', () => {
    const RID = { 'x-request-id': 'req_path_1' };

    it.each([
      ['a redirect', () => new Response(null, { status: 302, headers: { location: 'https://evil.example.net/', ...RID } })],
      ['a non-JSON 200 body', () => new Response('<html>ok</html>', { status: 200, headers: RID })],
      ['a declared content-length over the cap', () => new Response('{"data":[]}', { status: 200, headers: { 'content-length': '999999', ...RID } })],
      ['a streamed body over the cap', () => new Response(JSON.stringify({ data: 'x'.repeat(4096) }), { status: 200, headers: RID })],
      [
        'a body stream that fails mid-read',
        () =>
          new Response(
            new ReadableStream({
              pull(controller) {
                controller.error(new TypeError('terminated'));
              },
            }),
            { status: 200, headers: RID },
          ),
      ],
    ])('%s', async (_label, respond) => {
      process.env.OPENAI_ADMIN_MAX_UPSTREAM_BYTES = '1024';
      mockOpenAI([always(respond)]);
      const res = await getDefaultToolset().dispatch(USERS, {});
      expect(res.isError).toBe(true);
      expect(textOf(res)).toContain('request_id: req_path_1');
    });
  });

  it('caps the upstream body while streaming', async () => {
    process.env.OPENAI_ADMIN_MAX_UPSTREAM_BYTES = '1024';
    mockOpenAI([always(() => new Response(JSON.stringify({ data: 'x'.repeat(4096) }), { status: 200 }))]);
    const res = await getDefaultToolset().dispatch(USERS, {});
    expect(res.isError).toBe(true);
    expect(textOf(res)).toMatch(/exceeded 1024 bytes/);
  });
});

describe('the admin key never leaks', () => {
  const FULL_LOOKING_KEY = 'sk-admin-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA-BBBBBBAA';

  it('is redacted when the vendor echoes it in an error message, and absent from logs', async () => {
    mockOpenAI([always(() => vendorError(401, 'invalid_request_error', `Incorrect API key provided: ${FAKE_ADMIN_KEY}`))]);
    const res = await getDefaultToolset().dispatch(USERS, {});
    expect(res.isError).toBe(true);
    expect(textOf(res)).not.toContain(FAKE_ADMIN_KEY);
    expect(textOf(res)).toContain('[REDACTED]');
    expect(logged()).not.toContain(FAKE_ADMIN_KEY);
  });

  it('is redacted from a 429 and a 404 that echo it', async () => {
    for (const status of [404, 429]) {
      mockOpenAI([always(() => vendorError(status, 'x', `key ${FAKE_ADMIN_KEY} said no`))]);
      const res = await getDefaultToolset().dispatch(USERS, {});
      expect(textOf(res)).not.toContain(FAKE_ADMIN_KEY);
    }
  });

  it('is redacted from successful output that happens to contain it', async () => {
    mockOpenAI([always(() => jsonResponse({ note: `key=${FAKE_ADMIN_KEY}` }))]);
    const res = await getDefaultToolset().dispatch(USERS, {});
    expect(textOf(res)).not.toContain(FAKE_ADMIN_KEY);
  });

  it('a gateway (header) key is redacted from errors and logs too', async () => {
    lockGatewayMode();
    delete process.env.OPENAI_ADMIN_KEY;
    mockOpenAI([always(() => vendorError(500, 'server_error', `boom ${FULL_LOOKING_KEY}`))]);
    const res = await runWithCredentials({ adminKey: FULL_LOOKING_KEY }, () => getDefaultToolset().dispatch(USERS, {}));
    expect(textOf(res)).not.toContain(FULL_LOOKING_KEY);
    expect(logged()).not.toContain(FULL_LOOKING_KEY);
  });

  it('the logger redacts the per-request gateway key even when it is too short to match the key pattern', () => {
    // A valid sk- key below the 20-character shape rule, so only exact-match redaction catches it.
    const SHORT_GATEWAY_KEY = 'sk-gw-short-key9';
    lockGatewayMode();
    delete process.env.OPENAI_ADMIN_KEY;
    runWithCredentials({ adminKey: SHORT_GATEWAY_KEY }, () => {
      logger.warn(`message with ${SHORT_GATEWAY_KEY}`, { echoed: SHORT_GATEWAY_KEY });
    });
    expect(logSpy).toHaveBeenCalled();
    expect(logged()).not.toContain(SHORT_GATEWAY_KEY);
    expect(logged()).toContain('[REDACTED]');
  });

  it('the logger redacts the env key', () => {
    process.env.OPENAI_ADMIN_KEY = 'sk-env-short-k1';
    logger.warn('echo sk-env-short-k1');
    expect(logged()).not.toContain('sk-env-short-k1');
  });

  it('an unexpected internal error never echoes raw error text', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error(`socket closed for ${FAKE_ADMIN_KEY}`); }));
    const res = await getDefaultToolset().dispatch(USERS, {});
    expect(res.isError).toBe(true);
    expect(textOf(res)).not.toContain(FAKE_ADMIN_KEY);
    expect(textOf(res)).not.toContain('socket closed');
    expect(logged()).not.toContain(FAKE_ADMIN_KEY);
  });

  it('nothing logged during a full successful call contains the key', async () => {
    mockOpenAI([always(() => jsonResponse({ object: 'list', data: [] }))]);
    await getDefaultToolset().dispatch(USERS, {});
    expect(logSpy).toHaveBeenCalled();
    expect(logged()).not.toContain(FAKE_ADMIN_KEY);
  });
});

describe('credential source', () => {
  it('stdio/env mode reads OPENAI_ADMIN_KEY', () => {
    expect(resolveCredentials()).toEqual({ adminKey: FAKE_ADMIN_KEY });
  });

  it('ignores the doubled OPENAI_ADMIN_ADMIN_KEY name', () => {
    delete process.env.OPENAI_ADMIN_KEY;
    process.env.OPENAI_ADMIN_ADMIN_KEY = FAKE_ENV_ADMIN_KEY;
    try {
      expect(() => resolveCredentials()).toThrow(/OPENAI_ADMIN_KEY/);
    } finally {
      delete process.env.OPENAI_ADMIN_ADMIN_KEY;
    }
  });

  it('gateway mode (AUTH_MODE=gateway) never falls back to the environment', async () => {
    process.env.OPENAI_ADMIN_KEY = FAKE_ENV_ADMIN_KEY;
    process.env.AUTH_MODE = 'gateway';
    expect(() => resolveCredentials()).toThrow(/X-OpenAI-Admin-Key/);
    const { calls } = mockOpenAI([always(() => jsonResponse({}))]);
    const res = await getDefaultToolset().dispatch(USERS, {});
    expect(res.isError).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it('gateway mode uses the per-request key, not env', async () => {
    process.env.OPENAI_ADMIN_KEY = FAKE_ENV_ADMIN_KEY;
    lockGatewayMode();
    const { calls } = mockOpenAI([always(() => jsonResponse({ object: 'list', data: [] }))]);
    const res = await runWithCredentials({ adminKey: FAKE_ADMIN_KEY }, () => getDefaultToolset().dispatch(USERS, {}));
    expect(res.isError).toBeFalsy();
    expect(calls[0].headers.authorization).toBe(`Bearer ${FAKE_ADMIN_KEY}`);
  });
});

describe('end to end over MCP (mocked upstream)', () => {
  it('tools/list returns 30 read-only tools and tools/call round-trips a read', async () => {
    const keyList = {
      object: 'list',
      data: [
        {
          object: 'organization.project.api_key',
          id: 'key_abc',
          name: 'prod',
          redacted_value: 'sk-abc...def',
          created_at: 1720000000,
          owner: { type: 'service_account', service_account: { id: 'svc_acct_1', name: 'ci', role: 'member' } },
        },
      ],
      first_id: 'key_abc',
      last_id: 'key_abc',
      has_more: false,
    };
    const { calls } = mockOpenAI([(call) => (call.url.pathname === '/v1/organization/projects/proj_1/api_keys' ? jsonResponse(keyList) : undefined)]);
    const server = createServer(getDefaultToolset());
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const client = new Client({ name: 'e2e', version: '0.0.0' });
    await client.connect(clientSide);
    try {
      const { tools } = await client.listTools();
      expect(tools).toHaveLength(30);
      expect(tools.every((t) => t.annotations?.readOnlyHint === true && t.annotations?.destructiveHint === false)).toBe(true);

      const result = (await client.callTool({
        name: 'openai_admin_project_api_keys_list',
        arguments: { project_id: 'proj_1', owner_project_access: 'active', limit: 1 },
      })) as { isError?: boolean; content: Array<{ type: string; text: string }> };
      expect(result.isError, result.content[0].text).toBeFalsy();
      expect(JSON.parse(result.content[0].text)).toEqual(keyList);
      expect(calls).toHaveLength(1);
      expect(calls[0].url.search).toBe('?limit=1&owner_project_access=active');
    } finally {
      await client.close();
      await server.close();
    }
  });
});
