import { vi } from 'vitest';
import type { CallToolResult } from '../tools/types.js';

/**
 * Every fake credential used by the test suite lives here. .gitleaks.toml
 * allowlists these exact strings and nothing broader.
 */
export const FAKE_ADMIN_KEY = 'sk-admin-test-key-not-real-1234567890';
export const FAKE_ENV_ADMIN_KEY = 'sk-admin-env-key-must-not-be-used-0000';
export const FAKE_PROJECT_KEY = 'sk-proj-test-project-key-not-admin-0000';
export const FAKE_S2S_SECRET = 'test-s2s-7Hq2Lw9Zr4Kx8Mv3Nb6Pc1Td5Fg0Yj';

export const API_ORIGIN = 'https://api.openai.com';

export function textOf(result: CallToolResult): string {
  const block = result.content?.[0];
  if (!block || block.type !== 'text') throw new Error(`Expected text content, got ${JSON.stringify(block)}`);
  return block.text;
}

export function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

/** An OpenAI error body ({"error":{message,type,param,code}}) with the x-request-id response header. */
export function vendorError(
  status: number,
  type: string,
  message: string,
  requestId = 'req_test_0001',
  extra: { param?: string | null; code?: string | null } = {},
): Response {
  return jsonResponse({ error: { message, type, param: extra.param ?? null, code: extra.code ?? null } }, status, { 'x-request-id': requestId });
}

export interface RecordedCall {
  method: string;
  url: URL;
  headers: Record<string, string>;
  redirect: RequestRedirect | undefined;
}

export type Route = (call: RecordedCall) => Response | undefined | Promise<Response | undefined>;

/**
 * Stubs globalThis.fetch as the OpenAI API. Unmatched requests answer 599
 * so a wrong path fails the test loudly instead of looking like a vendor 404.
 */
export function mockOpenAI(routes: Route[] = []) {
  const calls: RecordedCall[] = [];
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => {
      headers[key] = value;
    });
    const call: RecordedCall = { method: init?.method ?? 'GET', url, headers, redirect: init?.redirect };
    calls.push(call);
    for (const route of routes) {
      const response = await route(call);
      if (response) return response;
    }
    return new Response(`unmatched ${call.method} ${url.pathname}`, { status: 599 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { calls, fetchMock };
}

/** Answers every request with the given response factory. */
export function always(respond: (call: RecordedCall) => Response): Route {
  return (call) => respond(call);
}
