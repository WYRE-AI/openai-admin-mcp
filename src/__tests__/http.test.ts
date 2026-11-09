import { createHmac } from 'node:crypto';
import type { Server } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveCredentials } from '../client.js';
import { isGatewayMode, resetGatewayLock } from '../config.js';
import { resolveHttpConfig, s2sSecretProblem, startHttpServer, StartupError, type HttpConfig } from '../http.js';
import { resetToolsets } from '../tools/index.js';
import { FAKE_ADMIN_KEY, FAKE_ENV_ADMIN_KEY, FAKE_PROJECT_KEY, FAKE_S2S_SECRET, jsonResponse } from './helpers.js';

const ENV_KEYS = [
  'AUTH_MODE',
  'CONDUIT_S2S_SECRET',
  'MCP_ALLOW_INSECURE_DEV',
  'MCP_HTTP_HOST',
  'MCP_HTTP_PORT',
  'MCP_ALLOWED_HOSTS',
  'OPENAI_ADMIN_KEY',
  'OPENAI_ADMIN_TOOL_TIERS',
];
const saved = new Map(ENV_KEYS.map((k) => [k, process.env[k]]));
const servers: Server[] = [];
const realFetch = globalThis.fetch;

beforeEach(() => {
  for (const k of ENV_KEYS) delete process.env[k];
});
afterEach(async () => {
  vi.unstubAllGlobals();
  resetGatewayLock();
  resetToolsets();
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))));
});
afterAll(() => {
  for (const [k, v] of saved) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

function mint(secret: string, t = Math.floor(Date.now() / 1000)): string {
  return `t=${t},v1=${createHmac('sha256', secret).update(`t=${t}`).digest('hex')}`;
}

async function listen(overrides: Partial<HttpConfig> = {}): Promise<number> {
  const config: HttpConfig = { s2sSecret: FAKE_S2S_SECRET, host: '127.0.0.1', port: 0, authMode: 'gateway', allowedHosts: null, ...overrides };
  const server = await startHttpServer(config);
  servers.push(server);
  return (server.address() as AddressInfo).port;
}

const TOOL = 'openai_admin_projects_list';
const listTools = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
const callTool = JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: TOOL, arguments: {} } });

const gatewayHeaders = { 'x-openai-admin-key': FAKE_ADMIN_KEY };

function post(port: number, body: string, headers: Record<string, string> = {}, path = '/mcp') {
  return realFetch(`http://127.0.0.1:${port}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
    body,
  });
}

/** Loopback traffic goes to the real fetch (the server under test); OpenAI traffic is recorded and mocked. */
function stubOpenAIOnly() {
  const upstream: Array<{ path: string; authorization: string | null }> = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.hostname === '127.0.0.1') return realFetch(input, init);
      upstream.push({ path: url.pathname, authorization: new Headers(init?.headers).get('authorization') });
      return jsonResponse({ object: 'list', data: [{ id: 'proj_1', name: 'Contoso MSP' }], has_more: false });
    }),
  );
  return upstream;
}

type RpcResult = { result: { tools?: Array<{ name: string }>; content?: Array<{ text: string }>; isError?: boolean } };

describe('resolveHttpConfig (startup fails closed)', () => {
  it('refuses an empty S2S secret (the container default)', () => {
    // Mirrors the Dockerfile ENV with no CONDUIT_S2S_SECRET supplied.
    expect(() =>
      resolveHttpConfig({ MCP_TRANSPORT: 'http', MCP_HTTP_PORT: '8080', MCP_HTTP_HOST: '0.0.0.0', AUTH_MODE: 'gateway', OPENAI_ADMIN_TOOL_TIERS: 'read' }),
    ).toThrow(/CONDUIT_S2S_SECRET is empty/);
  });

  it.each([
    ['changeme', /placeholder/],
    ['replace-with-a-real-secret-0123456789abcdef', /placeholder/],
    ['unknown', /shorter than 32/],
    ['short-but-random-Xy7', /shorter than 32/],
    ['a'.repeat(64), /repeated/],
    ['abcd'.repeat(10), /repeated/],
  ])('refuses weak secret %j', (secret, why) => {
    expect(s2sSecretProblem(secret)).toMatch(why);
    expect(() => resolveHttpConfig({ CONDUIT_S2S_SECRET: secret, AUTH_MODE: 'gateway' })).toThrow(StartupError);
  });

  it('accepts a strong secret and defaults to 127.0.0.1:8080', () => {
    expect(resolveHttpConfig({ CONDUIT_S2S_SECRET: FAKE_S2S_SECRET, AUTH_MODE: 'gateway' })).toMatchObject({
      host: '127.0.0.1',
      port: 8080,
      authMode: 'gateway',
      allowedHosts: null,
    });
  });

  it('honours the fleet env names the container sets (MCP_HTTP_HOST, MCP_HTTP_PORT, AUTH_MODE)', () => {
    expect(resolveHttpConfig({ CONDUIT_S2S_SECRET: FAKE_S2S_SECRET, AUTH_MODE: 'gateway', MCP_HTTP_HOST: '0.0.0.0', MCP_HTTP_PORT: '9090' })).toMatchObject({
      host: '0.0.0.0',
      port: 9090,
      authMode: 'gateway',
    });
  });

  it('insecure dev mode always binds loopback and still refuses a placeholder', () => {
    expect(resolveHttpConfig({ MCP_ALLOW_INSECURE_DEV: '1', MCP_HTTP_HOST: '0.0.0.0', AUTH_MODE: 'gateway' })).toMatchObject({ host: '127.0.0.1', s2sSecret: '' });
    expect(() => resolveHttpConfig({ MCP_ALLOW_INSECURE_DEV: '1', CONDUIT_S2S_SECRET: 'changeme' })).toThrow(StartupError);
  });

  it('env mode requires a real Admin key in OPENAI_ADMIN_KEY', () => {
    const base = { CONDUIT_S2S_SECRET: FAKE_S2S_SECRET, AUTH_MODE: 'env' };
    expect(() => resolveHttpConfig(base)).toThrow(/OPENAI_ADMIN_KEY/);
    expect(() => resolveHttpConfig({ ...base, OPENAI_ADMIN_KEY: FAKE_PROJECT_KEY })).toThrow(/not an OpenAI Admin key/);
    expect(() => resolveHttpConfig({ ...base, OPENAI_ADMIN_KEY: FAKE_ADMIN_KEY })).not.toThrow();
  });

  it('a startup error never echoes the key', () => {
    try {
      resolveHttpConfig({ CONDUIT_S2S_SECRET: FAKE_S2S_SECRET, AUTH_MODE: 'env', OPENAI_ADMIN_KEY: FAKE_PROJECT_KEY });
      expect.unreachable();
    } catch (err) {
      expect((err as Error).message).not.toContain(FAKE_PROJECT_KEY);
    }
  });

  it('rejects unknown AUTH_MODE', () => {
    expect(() => resolveHttpConfig({ CONDUIT_S2S_SECRET: FAKE_S2S_SECRET, AUTH_MODE: 'gatway' })).toThrow(/AUTH_MODE/);
  });

  it.each([' gateway', 'GATEWAY', '\tGateway\n'])('padded/cased AUTH_MODE %j is gateway at startup and per request', (raw) => {
    expect(resolveHttpConfig({ CONDUIT_S2S_SECRET: FAKE_S2S_SECRET, AUTH_MODE: raw }).authMode).toBe('gateway');
    process.env.AUTH_MODE = raw;
    process.env.OPENAI_ADMIN_KEY = FAKE_ENV_ADMIN_KEY;
    expect(isGatewayMode()).toBe(true);
    expect(() => resolveCredentials()).toThrow(/X-OpenAI-Admin-Key/);
  });

  it('an unparseable AUTH_MODE at request time fails closed (treated as gateway)', () => {
    process.env.AUTH_MODE = 'gatway';
    process.env.OPENAI_ADMIN_KEY = FAKE_ENV_ADMIN_KEY;
    expect(() => resolveCredentials()).toThrow(/X-OpenAI-Admin-Key/);
  });
});

describe('HTTP transport', () => {
  it('/health is open and reveals no credentials', async () => {
    const port = await listen();
    const res = await realFetch(`http://127.0.0.1:${port}/health`);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(JSON.parse(body)).toMatchObject({ status: 'ok', mode: 'gateway' });
    expect(body).not.toMatch(/sk-/);
  });

  it.each(['//h:99999/', '//[::1/', 'http://h:99999/mcp'])('answers 400 to the malformed request target %j without an unhandled rejection', async (target) => {
    const rejections: unknown[] = [];
    const onRejection = (reason: unknown) => rejections.push(reason);
    process.on('unhandledRejection', onRejection);
    try {
      const port = await listen();
      // fetch would normalize the target, so write the request line by hand.
      const response = await new Promise<string>((resolve, reject) => {
        const socket = connect(port, '127.0.0.1', () => socket.end(`GET ${target} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n`));
        let raw = '';
        socket.on('data', (chunk) => (raw += chunk.toString('utf8')));
        socket.on('end', () => resolve(raw));
        socket.on('error', reject);
      });
      expect(response).toMatch(/^HTTP\/1\.1 400 /);
      expect(response).toContain('invalid request target');
      await new Promise((r) => setImmediate(r));
      expect(rejections).toEqual([]);
    } finally {
      process.off('unhandledRejection', onRejection);
    }
  });

  it('rejects /mcp without a valid S2S header', async () => {
    const port = await listen();
    expect((await post(port, listTools, gatewayHeaders)).status).toBe(401);
    expect((await post(port, listTools, { ...gatewayHeaders, 'x-gateway-s2s': mint('wrong-secret-wrong-secret-wrong-secret') })).status).toBe(401);
    expect((await post(port, listTools, { ...gatewayHeaders, 'x-gateway-s2s': mint(FAKE_S2S_SECRET, Math.floor(Date.now() / 1000) - 3600) })).status).toBe(401);
  });

  it('checks S2S before anything else on /mcp (an unsigned GET is 401, not 405)', async () => {
    const port = await listen();
    const res = await realFetch(`http://127.0.0.1:${port}/mcp`, { method: 'GET' });
    expect(res.status).toBe(401);
  });

  it('enforces MCP_ALLOWED_HOSTS', async () => {
    const port = await listen({ allowedHosts: new Set(['openai-admin-mcp.internal']) });
    expect((await post(port, listTools, { ...gatewayHeaders, 'x-gateway-s2s': mint(FAKE_S2S_SECRET) })).status).toBe(403);
  });

  it('rejects bodies over 1 MiB with 413', async () => {
    const port = await listen();
    const big = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { pad: 'x'.repeat(1024 * 1024) } });
    // The server answers 413 and drops the socket; the client may see the 413 or an EPIPE/reset mid-upload.
    const outcome = await post(port, big, { ...gatewayHeaders, 'x-gateway-s2s': mint(FAKE_S2S_SECRET) }).then(
      (res) => res.status,
      (err: Error & { cause?: { code?: string } }) => err.cause?.code,
    );
    expect([413, 'EPIPE', 'ECONNRESET']).toContain(outcome);
  });

  it('rejects non-POST methods', async () => {
    const port = await listen();
    const res = await realFetch(`http://127.0.0.1:${port}/mcp`, { method: 'GET', headers: { 'x-gateway-s2s': mint(FAKE_S2S_SECRET) } });
    expect(res.status).toBe(405);
  });

  it('responses are not cacheable', async () => {
    const port = await listen();
    const res = await post(port, listTools, gatewayHeaders);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('gateway mode requires X-OpenAI-Admin-Key even when OPENAI_ADMIN_KEY is set', async () => {
    process.env.OPENAI_ADMIN_KEY = FAKE_ENV_ADMIN_KEY;
    const upstream = stubOpenAIOnly();
    const port = await listen();
    const res = await post(port, callTool, { 'x-gateway-s2s': mint(FAKE_S2S_SECRET) });
    expect(res.status).toBe(401);
    expect(await res.text()).toMatch(/X-OpenAI-Admin-Key/);
    expect(upstream).toEqual([]);
  });

  it('gateway mode sends the header key upstream and ignores env', async () => {
    process.env.AUTH_MODE = 'gateway';
    process.env.OPENAI_ADMIN_KEY = FAKE_ENV_ADMIN_KEY;
    const upstream = stubOpenAIOnly();
    const port = await listen();
    const headers = { ...gatewayHeaders, 'x-gateway-s2s': mint(FAKE_S2S_SECRET) };

    const list = (await (await post(port, listTools, headers)).json()) as RpcResult;
    expect(list.result.tools).toHaveLength(30);

    const call = (await (await post(port, callTool, headers)).json()) as RpcResult;
    expect(call.result.isError).toBeFalsy();
    expect(call.result.content?.[0].text).toContain('Contoso MSP');
    expect(upstream).toEqual([{ path: '/v1/organization/projects', authorization: `Bearer ${FAKE_ADMIN_KEY}` }]);
  });

  it('gateway mode rejects a project (non-admin) header key with a clear tool error and no upstream call', async () => {
    const upstream = stubOpenAIOnly();
    const port = await listen();
    const res = (await (await post(port, callTool, { 'x-openai-admin-key': FAKE_PROJECT_KEY, 'x-gateway-s2s': mint(FAKE_S2S_SECRET) })).json()) as RpcResult;
    expect(res.result.isError).toBe(true);
    expect(res.result.content?.[0].text).toMatch(/not an OpenAI Admin key/);
    expect(res.result.content?.[0].text).not.toContain(FAKE_PROJECT_KEY);
    expect(upstream).toEqual([]);
  });

  it('concurrent calls with different tenant keys each reach upstream with their own key', async () => {
    const N = 24;
    const keys = Array.from({ length: N }, (_, i) => `sk-admin-tenant-${String(i).padStart(2, '0')}-not-real-0000`);
    const upstream: Array<{ authorization: string | null; tenant: string | null }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(String(input));
        if (url.hostname === '127.0.0.1') return realFetch(input, init);
        const authorization = new Headers(init?.headers).get('authorization');
        // Yield a random amount so the calls interleave inside the server.
        await new Promise((r) => setTimeout(r, Math.floor(Math.random() * 20)));
        upstream.push({ authorization, tenant: url.searchParams.get('after') });
        return jsonResponse({ object: 'list', data: [{ id: 'proj_1', name: `tenant ${url.searchParams.get('after')}` }], has_more: false });
      }),
    );
    const port = await listen();
    const results = await Promise.all(
      keys.map(async (key, i) => {
        // `after` tags each upstream request with the tenant index that sent it.
        const body = JSON.stringify({ jsonrpc: '2.0', id: i, method: 'tools/call', params: { name: TOOL, arguments: { after: `tenant-${i}` } } });
        const res = await post(port, body, { 'x-openai-admin-key': key, 'x-gateway-s2s': mint(FAKE_S2S_SECRET) });
        return (await res.json()) as RpcResult;
      }),
    );
    expect(upstream).toHaveLength(N);
    for (const call of upstream) {
      const i = Number(call.tenant!.replace('tenant-', ''));
      expect(call.authorization, `tenant ${i}`).toBe(`Bearer ${keys[i]}`);
    }
    results.forEach((r, i) => {
      expect(r.result.isError, `tenant ${i}`).toBeFalsy();
      expect(r.result.content?.[0].text).toContain(`tenant tenant-${i}`);
    });
  });

  it('starting in gateway mode locks the process out of env credentials', async () => {
    await listen();
    process.env.OPENAI_ADMIN_KEY = FAKE_ENV_ADMIN_KEY;
    expect(() => resolveCredentials()).toThrow(/X-OpenAI-Admin-Key/);
  });

  describe('X-Conduit-Tool-Tiers (reduce-only)', () => {
    async function listWith(port: number, extra: Record<string, string>): Promise<string[]> {
      const res = await post(port, listTools, { ...gatewayHeaders, 'x-gateway-s2s': mint(FAKE_S2S_SECRET), ...extra });
      expect(res.status).toBe(200);
      return ((await res.json()) as RpcResult).result.tools!.map((t) => t.name);
    }

    it('absent header or "read" exposes all 30 read tools', async () => {
      const port = await listen();
      expect(await listWith(port, {})).toHaveLength(30);
      expect(await listWith(port, { 'x-conduit-tool-tiers': 'read' })).toHaveLength(30);
      expect(await listWith(port, { 'x-conduit-tool-tiers': 'READ, write, admin' })).toHaveLength(30);
    });

    it('an empty or non-read header exposes zero tools and blocks calls', async () => {
      const upstream = stubOpenAIOnly();
      const port = await listen();
      expect(await listWith(port, { 'x-conduit-tool-tiers': '' })).toEqual([]);
      expect(await listWith(port, { 'x-conduit-tool-tiers': 'write,admin' })).toEqual([]);
      const res = (await (await post(port, callTool, { ...gatewayHeaders, 'x-gateway-s2s': mint(FAKE_S2S_SECRET), 'x-conduit-tool-tiers': '' })).json()) as RpcResult;
      expect(res.result.isError).toBe(true);
      expect(res.result.content?.[0].text).toBe(`Error: Unknown tool: ${TOOL}`);
      expect(upstream).toEqual([]);
    });
  });
});
