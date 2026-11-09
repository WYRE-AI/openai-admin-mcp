import { createServer as createHttpServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { lockGatewayMode, MAX_BODY_BYTES, maxUpstreamBytes, narrowTiers, parseAuthMode, requestTimeoutMs, TOOL_TIERS_HEADER, type AuthMode } from './config.js';
import { verifyS2sHeader, S2S_HEADER } from './s2s-verify.js';
import { createServer } from './server.js';
import { getDefaultToolset, toolsetForTiers } from './tools/index.js';
import { OpenAiAdminCredentials } from './types.js';
import { runWithCredentials } from './client.js';
import { logger } from './utils/logger.js';

export const MIN_S2S_SECRET_LENGTH = 32;

const KNOWN_PLACEHOLDER_SECRETS = new Set([
  'replace-with-a-real-secret',
  'replace-with-openssl-rand-hex-32',
  'your-s2s-secret',
  'your-secret',
  'changeme',
  'change-me',
  'placeholder',
  'secret',
  'example',
  'replace-me',
  's2s-secret',
  'openai-admin-s2s-secret',
]);

export class StartupError extends Error {}

export interface HttpConfig {
  s2sSecret: string;
  host: string;
  port: number;
  authMode: AuthMode;
  allowInsecureDev: boolean;
}

function isLoopbackHost(host: string): boolean {
  const normalized = host.trim().toLowerCase().replace(/^\[(.+)\]$/, '$1');
  return normalized === '127.0.0.1' || normalized === 'localhost' || normalized === '::1';
}

export function s2sSecretProblem(secret: string): string | null {
  if (KNOWN_PLACEHOLDER_SECRETS.has(secret.toLowerCase())) return 'is a known placeholder';
  if (/replace|changeme|change-me|placeholder|example|your-?secret/i.test(secret)) return 'looks like a placeholder';
  if (secret.length < MIN_S2S_SECRET_LENGTH) return `is shorter than ${MIN_S2S_SECRET_LENGTH} characters`;
  if (/^(.{1,8}?)\1+$/.test(secret)) return 'is a repeated character pattern';
  if (new Set(secret).size < 8) return 'has too few distinct characters';
  return null;
}

export function resolveHttpConfig(env: NodeJS.ProcessEnv = process.env): HttpConfig {
  let authMode: AuthMode;
  try {
    authMode = parseAuthMode(env.OPENAI_ADMIN_AUTH_MODE);
  } catch (error) {
    throw new StartupError((error as Error).message);
  }

  const port = Number.parseInt(env.OPENAI_ADMIN_HTTP_PORT ?? '8080', 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new StartupError('OPENAI_ADMIN_HTTP_PORT must be a valid TCP port.');
  const configuredHost = (env.OPENAI_ADMIN_HTTP_HOST ?? '').trim();
  const secret = (env.OPENAI_ADMIN_S2S_SECRET ?? '').trim();
  const allowInsecureDev = env.OPENAI_ADMIN_ALLOW_INSECURE_DEV === '1';
  let host = configuredHost || '127.0.0.1';

  if (!secret) {
    if (!allowInsecureDev) {
      throw new StartupError('Refusing to start HTTP server: OPENAI_ADMIN_S2S_SECRET is empty. Set it or set OPENAI_ADMIN_ALLOW_INSECURE_DEV=1 for local development.');
    }
    if (configuredHost && !isLoopbackHost(configuredHost)) {
      logger.error(`OPENAI_ADMIN_HTTP_HOST=${configuredHost} ignored: OPENAI_ADMIN_ALLOW_INSECURE_DEV=1 without OPENAI_ADMIN_S2S_SECRET binds 127.0.0.1 only.`);
    }
    logger.error('SECURITY WARNING: starting HTTP WITHOUT service-to-service authentication (OPENAI_ADMIN_ALLOW_INSECURE_DEV=1). Local development only; bound to 127.0.0.1.');
    host = '127.0.0.1';
  } else {
    const problem = s2sSecretProblem(secret);
    if (problem) throw new StartupError(`Refusing to start HTTP server: OPENAI_ADMIN_S2S_SECRET ${problem}.`);
  }

  if (authMode === 'env') {
    const missing = ['OPENAI_ADMIN_ADMIN_KEY'].filter((key) => !(env[key] ?? '').trim());
    if (missing.length) throw new StartupError(`AUTH_MODE=env requires ${missing.join(', ')}.`);
  }

  return { s2sSecret: secret, host, port, authMode, allowInsecureDev };
}

function headerValue(value: string | string[] | undefined): string | undefined {
  if (value === undefined) return undefined;
  return Array.isArray(value) ? value.join(',') : value;
}

function tierHeader(req: IncomingMessage): string | undefined {
  const raw = req.headers[TOOL_TIERS_HEADER];
  if (raw === undefined) return undefined;
  return Array.isArray(raw) ? raw.join(',') : raw;
}

function sendJson(res: ServerResponse, status: number, value: unknown): void {
  const body = JSON.stringify(value);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(body);
}

function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('BodyTooLargeError'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('ParseError'));
      }
    });
    req.on('error', reject);
  });
}

function gatewayCredentials(req: IncomingMessage): { credentials?: OpenAiAdminCredentials; status?: number; error?: string } {
  const adminKey = headerValue(req.headers['x-openai-admin-key']);
  if (!adminKey) {
    return { status: 401, error: 'Missing OpenAI Admin API key. Send the key in the X-OpenAI-Admin-Key header.' };
  }
  const credentials: OpenAiAdminCredentials = { adminKey };
  return { credentials };
}

export async function startHttpServer(config: HttpConfig = resolveHttpConfig()): Promise<Server> {
  if (config.authMode === 'gateway') lockGatewayMode();
  const toolset = getDefaultToolset();

  const server = createHttpServer(async (req, res) => {
    const pathname = new URL(req.url || '/', 'http://localhost').pathname;
    if (pathname === '/health') {
      sendJson(res, 200, { status: 'ok', transport: 'http', mode: config.authMode, timestamp: new Date().toISOString() });
      return;
    }
    if (pathname !== '/mcp') {
      sendJson(res, 404, { error: 'Not found', endpoints: ['/mcp', '/health'] });
      return;
    }
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      sendJson(res, 405, { jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed: this server is stateless; use POST.' }, id: null });
      return;
    }

    if (config.s2sSecret && !verifyS2sHeader(headerValue(req.headers[S2S_HEADER]), config.s2sSecret)) {
      sendJson(res, 401, { error: 'Missing or invalid X-Gateway-S2S header: this endpoint only accepts requests signed by the gateway.' });
      return;
    }

    let body: unknown;
    try {
      body = await readJsonBody(req);
    } catch {
      sendJson(res, 400, { jsonrpc: '2.0', error: { code: -32700, message: 'Parse error' }, id: null });
      return;
    }

    const handle = async () => {
      const requested = tierHeader(req);
      const tiers = narrowTiers(toolset.tiers, requested);
      const server = createServer(toolsetForTiers(tiers));
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on('close', () => {
        void transport.close();
        void server.close();
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    };

    try {
      if (config.authMode === 'gateway') {
        const { credentials, status, error } = gatewayCredentials(req);
        if (!credentials) {
          sendJson(res, status ?? 401, { error });
          return;
        }
        await runWithCredentials(credentials, handle);
        return;
      }
      await handle();
    } catch {
      sendJson(res, 500, { jsonrpc: '2.0', error: { code: -32603, message: 'Internal error' }, id: null });
    }
  });

  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error) => reject(error);
    server.once('error', onError);
    server.listen(config.port, config.host, () => {
      server.off('error', onError);
      logger.info(`HTTP streaming server listening on ${config.host}:${config.port}`, {
        mode: config.authMode,
        tiers: [...toolset.tiers],
        tools: toolset.tools.length,
        maxUpstreamBytes: maxUpstreamBytes(),
        timeoutMs: requestTimeoutMs(),
      });
      resolve();
    });
  });

  return server;
}

if (process.env.VITEST !== 'true') {
  if (process.env.MCP_TRANSPORT === 'http') {
    startHttpServer(resolveHttpConfig())
      .then(() => undefined)
      .catch((error: unknown) => {
        logger.error(error instanceof Error ? error.message : String(error));
        process.exit(1);
      });
  } else {
    await import('./index.js');
  }
}
