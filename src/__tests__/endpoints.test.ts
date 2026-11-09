import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDefaultToolset } from '../tools/index.js';
import { always, API_ORIGIN, FAKE_ADMIN_KEY, jsonResponse, mockOpenAI, textOf } from './helpers.js';

/**
 * One row per spec endpoint (scratchpad openai-endpoints.txt, 1-30): the
 * tool, the arguments a model sends, and the exact upstream request. Query
 * pairs are compared as decoded (key, value) lists, so array params must use
 * the bracket form `name[]=v`. Usage/cost times are Unix seconds.
 */
type Row = { tool: string; args: Record<string, unknown>; path: string; query: Array<[string, string]> };

const T0 = 1_730_419_200; // 2024-11-01T00:00:00Z
const T1 = 1_731_024_000; // 2024-11-08T00:00:00Z
const S0 = String(T0);
const S1 = String(T1);

const P = '/v1/organization';

/** Rows 21, 22, 24, 25 share every parameter. */
function usageCommonRow(tool: string, path: string): Row {
  return {
    tool,
    args: {
      start_time: T0,
      end_time: T1,
      bucket_width: '1h',
      limit: 24,
      page: 'page_tok_a',
      project_ids: ['proj_1'],
      user_ids: ['user-1'],
      api_key_ids: ['key_1'],
      models: ['text-embedding-3-small'],
      group_by: ['project_id', 'model'],
    },
    path,
    query: [
      ['start_time', S0],
      ['end_time', S1],
      ['bucket_width', '1h'],
      ['limit', '24'],
      ['page', 'page_tok_a'],
      ['project_ids[]', 'proj_1'],
      ['user_ids[]', 'user-1'],
      ['api_key_ids[]', 'key_1'],
      ['models[]', 'text-embedding-3-small'],
      ['group_by[]', 'project_id'],
      ['group_by[]', 'model'],
    ],
  };
}

const ROWS: Row[] = [
  // 1
  {
    tool: 'openai_admin_users_list',
    args: { after: 'user-a', limit: 50, emails: ['ops@example.com', 'it@example.com'] },
    path: `${P}/users`,
    query: [['after', 'user-a'], ['limit', '50'], ['emails[]', 'ops@example.com'], ['emails[]', 'it@example.com']],
  },
  // 2
  { tool: 'openai_admin_user_get', args: { user_id: 'user-abc' }, path: `${P}/users/user-abc`, query: [] },
  // 3
  { tool: 'openai_admin_invites_list', args: { after: 'invite-a', limit: 10 }, path: `${P}/invites`, query: [['after', 'invite-a'], ['limit', '10']] },
  // 4
  { tool: 'openai_admin_invite_get', args: { invite_id: 'invite-abc' }, path: `${P}/invites/invite-abc`, query: [] },
  // 5
  {
    tool: 'openai_admin_projects_list',
    args: { after: 'proj_a', limit: 5, include_archived: true },
    path: `${P}/projects`,
    query: [['after', 'proj_a'], ['limit', '5'], ['include_archived', 'true']],
  },
  // 6
  { tool: 'openai_admin_project_get', args: { project_id: 'proj_abc' }, path: `${P}/projects/proj_abc`, query: [] },
  // 7
  {
    tool: 'openai_admin_project_users_list',
    args: { project_id: 'proj_abc', after: 'user-a', limit: 3 },
    path: `${P}/projects/proj_abc/users`,
    query: [['after', 'user-a'], ['limit', '3']],
  },
  // 8
  { tool: 'openai_admin_project_user_get', args: { project_id: 'proj_abc', user_id: 'user-abc' }, path: `${P}/projects/proj_abc/users/user-abc`, query: [] },
  // 9
  {
    tool: 'openai_admin_project_service_accounts_list',
    args: { project_id: 'proj_abc', after: 'svc_acct_a', limit: 2 },
    path: `${P}/projects/proj_abc/service_accounts`,
    query: [['after', 'svc_acct_a'], ['limit', '2']],
  },
  // 10
  {
    tool: 'openai_admin_project_service_account_get',
    args: { project_id: 'proj_abc', service_account_id: 'svc_acct_abc' },
    path: `${P}/projects/proj_abc/service_accounts/svc_acct_abc`,
    query: [],
  },
  // 11
  {
    tool: 'openai_admin_project_api_keys_list',
    args: { project_id: 'proj_abc', after: 'key_a', limit: 20, owner_project_access: 'inactive' },
    path: `${P}/projects/proj_abc/api_keys`,
    query: [['after', 'key_a'], ['limit', '20'], ['owner_project_access', 'inactive']],
  },
  // 12
  { tool: 'openai_admin_project_api_key_get', args: { project_id: 'proj_abc', api_key_id: 'key_abc' }, path: `${P}/projects/proj_abc/api_keys/key_abc`, query: [] },
  // 13
  {
    tool: 'openai_admin_project_rate_limits_list',
    args: { project_id: 'proj_abc', after: 'rl_a', before: 'rl_z', limit: 100 },
    path: `${P}/projects/proj_abc/rate_limits`,
    query: [['after', 'rl_a'], ['before', 'rl_z'], ['limit', '100']],
  },
  // 14
  {
    tool: 'openai_admin_admin_api_keys_list',
    args: { after: 'key_a', limit: 10, order: 'desc' },
    path: `${P}/admin_api_keys`,
    query: [['after', 'key_a'], ['limit', '10'], ['order', 'desc']],
  },
  // 15
  { tool: 'openai_admin_admin_api_key_get', args: { key_id: 'key_abc' }, path: `${P}/admin_api_keys/key_abc`, query: [] },
  // 16
  {
    tool: 'openai_admin_audit_logs_list',
    args: {
      after: 'audit_a',
      before: 'audit_z',
      limit: 50,
      effective_at_gt: T0,
      effective_at_gte: T0,
      effective_at_lt: T1,
      effective_at_lte: T1,
      event_types: ['api_key.created', 'user.updated'],
      actor_ids: ['user-1'],
      actor_emails: ['ops@example.com'],
      project_ids: ['proj_1'],
      resource_ids: ['key_1'],
      tenant_only: true,
    },
    path: `${P}/audit_logs`,
    query: [
      ['after', 'audit_a'],
      ['before', 'audit_z'],
      ['limit', '50'],
      ['effective_at[gt]', S0],
      ['effective_at[gte]', S0],
      ['effective_at[lt]', S1],
      ['effective_at[lte]', S1],
      ['event_types[]', 'api_key.created'],
      ['event_types[]', 'user.updated'],
      ['actor_ids[]', 'user-1'],
      ['actor_emails[]', 'ops@example.com'],
      ['project_ids[]', 'proj_1'],
      ['resource_ids[]', 'key_1'],
      ['tenant_only', 'true'],
    ],
  },
  // 17
  {
    tool: 'openai_admin_certificates_list',
    args: { after: 'cert_a', limit: 10, order: 'asc' },
    path: `${P}/certificates`,
    query: [['after', 'cert_a'], ['limit', '10'], ['order', 'asc']],
  },
  // 18
  {
    tool: 'openai_admin_certificate_get',
    args: { certificate_id: 'cert_abc', include: ['content'] },
    path: `${P}/certificates/cert_abc`,
    query: [['include[]', 'content']],
  },
  // 19
  {
    tool: 'openai_admin_project_certificates_list',
    args: { project_id: 'proj_abc', after: 'cert_a', limit: 10, order: 'desc' },
    path: `${P}/projects/proj_abc/certificates`,
    query: [['after', 'cert_a'], ['limit', '10'], ['order', 'desc']],
  },
  // 20
  {
    tool: 'openai_admin_usage_completions',
    args: {
      start_time: T0,
      end_time: T1,
      bucket_width: '1d',
      limit: 7,
      page: 'page_tok_1',
      project_ids: ['proj_1', 'proj_2'],
      user_ids: ['user-1'],
      api_key_ids: ['key_1'],
      models: ['gpt-4o'],
      batch: false,
      group_by: ['model', 'service_tier', 'api_source'],
    },
    path: `${P}/usage/completions`,
    query: [
      ['start_time', S0],
      ['end_time', S1],
      ['bucket_width', '1d'],
      ['limit', '7'],
      ['page', 'page_tok_1'],
      ['project_ids[]', 'proj_1'],
      ['project_ids[]', 'proj_2'],
      ['user_ids[]', 'user-1'],
      ['api_key_ids[]', 'key_1'],
      ['models[]', 'gpt-4o'],
      ['batch', 'false'],
      ['group_by[]', 'model'],
      ['group_by[]', 'service_tier'],
      ['group_by[]', 'api_source'],
    ],
  },
  // 21
  usageCommonRow('openai_admin_usage_embeddings', `${P}/usage/embeddings`),
  // 22
  usageCommonRow('openai_admin_usage_moderations', `${P}/usage/moderations`),
  // 23
  {
    tool: 'openai_admin_usage_images',
    args: {
      start_time: T0,
      models: ['gpt-image-1'],
      sizes: ['1024x1024'],
      sources: ['image.generation', 'image.edit'],
      group_by: ['size', 'source'],
    },
    path: `${P}/usage/images`,
    query: [
      ['start_time', S0],
      ['models[]', 'gpt-image-1'],
      ['sizes[]', '1024x1024'],
      ['sources[]', 'image.generation'],
      ['sources[]', 'image.edit'],
      ['group_by[]', 'size'],
      ['group_by[]', 'source'],
    ],
  },
  // 24
  usageCommonRow('openai_admin_usage_audio_speeches', `${P}/usage/audio_speeches`),
  // 25
  usageCommonRow('openai_admin_usage_audio_transcriptions', `${P}/usage/audio_transcriptions`),
  // 26
  {
    tool: 'openai_admin_usage_vector_stores',
    args: { start_time: T0, end_time: T1, bucket_width: '1d', limit: 31, page: 'page_tok_2', project_ids: ['proj_1'], group_by: ['project_id'] },
    path: `${P}/usage/vector_stores`,
    query: [['start_time', S0], ['end_time', S1], ['bucket_width', '1d'], ['limit', '31'], ['page', 'page_tok_2'], ['project_ids[]', 'proj_1'], ['group_by[]', 'project_id']],
  },
  // 27
  {
    tool: 'openai_admin_usage_code_interpreter_sessions',
    args: { start_time: T0, project_ids: ['proj_1'], group_by: ['project_id'] },
    path: `${P}/usage/code_interpreter_sessions`,
    query: [['start_time', S0], ['project_ids[]', 'proj_1'], ['group_by[]', 'project_id']],
  },
  // 28
  {
    tool: 'openai_admin_usage_file_search_calls',
    args: { start_time: T0, user_ids: ['user-1'], api_key_ids: ['key_1'], vector_store_ids: ['vs_1'], group_by: ['vector_store_id', 'user_id'] },
    path: `${P}/usage/file_search_calls`,
    query: [['start_time', S0], ['user_ids[]', 'user-1'], ['api_key_ids[]', 'key_1'], ['vector_store_ids[]', 'vs_1'], ['group_by[]', 'vector_store_id'], ['group_by[]', 'user_id']],
  },
  // 29
  {
    tool: 'openai_admin_usage_web_search_calls',
    args: { start_time: T0, models: ['gpt-4o'], context_levels: ['low', 'high'], group_by: ['context_level', 'api_source'] },
    path: `${P}/usage/web_search_calls`,
    query: [['start_time', S0], ['models[]', 'gpt-4o'], ['context_levels[]', 'low'], ['context_levels[]', 'high'], ['group_by[]', 'context_level'], ['group_by[]', 'api_source']],
  },
  // 30
  {
    tool: 'openai_admin_costs',
    args: {
      start_time: T0,
      end_time: T1,
      bucket_width: '1d',
      limit: 30,
      page: 'page_tok_3',
      project_ids: ['proj_1'],
      api_key_ids: ['key_1'],
      line_items: ['GPT-4o, input'],
      group_by: ['project_id', 'line_item'],
    },
    path: `${P}/costs`,
    query: [
      ['start_time', S0],
      ['end_time', S1],
      ['bucket_width', '1d'],
      ['limit', '30'],
      ['page', 'page_tok_3'],
      ['project_ids[]', 'proj_1'],
      ['api_key_ids[]', 'key_1'],
      ['line_items[]', 'GPT-4o, input'],
      ['group_by[]', 'project_id'],
      ['group_by[]', 'line_item'],
    ],
  },
];

const CURSOR = ['after', 'limit'];
const USAGE_BASE = ['start_time', 'end_time', 'bucket_width', 'limit', 'page', 'project_ids'];
const USAGE_COMMON = [...USAGE_BASE, 'user_ids', 'api_key_ids', 'models', 'group_by'];

/** Tool argument names per spec endpoint (array args are sent as `name[]`, effective_at_* as `effective_at[*]`). */
const SPEC_PARAMS: Record<string, string[]> = {
  openai_admin_users_list: [...CURSOR, 'emails'],
  openai_admin_user_get: ['user_id'],
  openai_admin_invites_list: CURSOR,
  openai_admin_invite_get: ['invite_id'],
  openai_admin_projects_list: [...CURSOR, 'include_archived'],
  openai_admin_project_get: ['project_id'],
  openai_admin_project_users_list: ['project_id', ...CURSOR],
  openai_admin_project_user_get: ['project_id', 'user_id'],
  openai_admin_project_service_accounts_list: ['project_id', ...CURSOR],
  openai_admin_project_service_account_get: ['project_id', 'service_account_id'],
  openai_admin_project_api_keys_list: ['project_id', ...CURSOR, 'owner_project_access'],
  openai_admin_project_api_key_get: ['project_id', 'api_key_id'],
  openai_admin_project_rate_limits_list: ['project_id', 'after', 'before', 'limit'],
  openai_admin_admin_api_keys_list: [...CURSOR, 'order'],
  openai_admin_admin_api_key_get: ['key_id'],
  openai_admin_audit_logs_list: [
    'after', 'before', 'limit', 'effective_at_gt', 'effective_at_gte', 'effective_at_lt', 'effective_at_lte',
    'event_types', 'actor_ids', 'actor_emails', 'project_ids', 'resource_ids', 'tenant_only',
  ],
  openai_admin_certificates_list: [...CURSOR, 'order'],
  openai_admin_certificate_get: ['certificate_id', 'include'],
  openai_admin_project_certificates_list: ['project_id', ...CURSOR, 'order'],
  openai_admin_usage_completions: [...USAGE_COMMON, 'batch'],
  openai_admin_usage_embeddings: USAGE_COMMON,
  openai_admin_usage_moderations: USAGE_COMMON,
  openai_admin_usage_images: [...USAGE_COMMON, 'sizes', 'sources'],
  openai_admin_usage_audio_speeches: USAGE_COMMON,
  openai_admin_usage_audio_transcriptions: USAGE_COMMON,
  openai_admin_usage_vector_stores: [...USAGE_BASE, 'group_by'],
  openai_admin_usage_code_interpreter_sessions: [...USAGE_BASE, 'group_by'],
  openai_admin_usage_file_search_calls: [...USAGE_BASE, 'user_ids', 'api_key_ids', 'vector_store_ids', 'group_by'],
  openai_admin_usage_web_search_calls: [...USAGE_COMMON, 'context_levels'],
  openai_admin_costs: [...USAGE_BASE, 'api_key_ids', 'line_items', 'group_by'],
};

/** group_by values per spec endpoint. */
const GROUP_BY: Record<string, string[]> = {
  openai_admin_usage_completions: ['project_id', 'user_id', 'api_key_id', 'model', 'batch', 'service_tier', 'api_source'],
  openai_admin_usage_embeddings: ['project_id', 'user_id', 'api_key_id', 'model'],
  openai_admin_usage_moderations: ['project_id', 'user_id', 'api_key_id', 'model'],
  openai_admin_usage_images: ['project_id', 'user_id', 'api_key_id', 'model', 'size', 'source'],
  openai_admin_usage_audio_speeches: ['project_id', 'user_id', 'api_key_id', 'model'],
  openai_admin_usage_audio_transcriptions: ['project_id', 'user_id', 'api_key_id', 'model'],
  openai_admin_usage_vector_stores: ['project_id'],
  openai_admin_usage_code_interpreter_sessions: ['project_id'],
  openai_admin_usage_file_search_calls: ['project_id', 'user_id', 'api_key_id', 'vector_store_id'],
  openai_admin_usage_web_search_calls: ['project_id', 'user_id', 'api_key_id', 'model', 'context_level', 'api_source'],
  openai_admin_costs: ['project_id', 'user_id', 'line_item', 'api_key_id', 'api_source'],
};

const sorted = (pairs: Array<[string, string]>) => [...pairs].sort((a, b) => (a[0] + a[1]).localeCompare(b[0] + b[1]));
const schemaOf = (name: string) => getDefaultToolset().tools.find((t) => t.name === name)!.inputSchema as { properties: Record<string, any>; required?: string[] };

beforeEach(() => {
  process.env.OPENAI_ADMIN_KEY = FAKE_ADMIN_KEY;
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.OPENAI_ADMIN_KEY;
});

describe('endpoint mapping (all 30 spec endpoints)', () => {
  it('covers exactly the 30 exposed tools', () => {
    expect(ROWS).toHaveLength(30);
    expect(ROWS.map((r) => r.tool).sort()).toEqual(getDefaultToolset().tools.map((t) => t.name).sort());
  });

  it.each(ROWS)('$tool -> GET $path', async (row) => {
    const { calls } = mockOpenAI([always(() => jsonResponse({ object: 'list', data: [], has_more: false }))]);
    const res = await getDefaultToolset().dispatch(row.tool, row.args);
    expect(res.isError, textOf(res)).toBeFalsy();
    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call.method).toBe('GET');
    expect(call.url.origin).toBe(API_ORIGIN);
    expect(call.url.pathname).toBe(row.path);
    expect(sorted([...call.url.searchParams.entries()])).toEqual(sorted(row.query));
  });

  it('every tool declares exactly the spec parameters (nothing invented, nothing missing)', () => {
    const declared = Object.fromEntries(getDefaultToolset().tools.map((t) => [t.name, Object.keys(t.inputSchema.properties ?? {}).sort()]));
    const sortedSpec = Object.fromEntries(Object.entries(SPEC_PARAMS).map(([name, params]) => [name, [...params].sort()]));
    expect(declared).toEqual(sortedSpec);
  });

  it('marks exactly the spec-required parameters as required', () => {
    const required = Object.fromEntries(
      getDefaultToolset()
        .tools.filter((t) => (t.inputSchema.required ?? []).length > 0)
        .map((t) => [t.name, [...(t.inputSchema.required ?? [])].sort()]),
    );
    const usage = Object.fromEntries(Object.keys(GROUP_BY).map((name) => [name, ['start_time']]));
    expect(required).toEqual({
      openai_admin_user_get: ['user_id'],
      openai_admin_invite_get: ['invite_id'],
      openai_admin_project_get: ['project_id'],
      openai_admin_project_users_list: ['project_id'],
      openai_admin_project_user_get: ['project_id', 'user_id'],
      openai_admin_project_service_accounts_list: ['project_id'],
      openai_admin_project_service_account_get: ['project_id', 'service_account_id'],
      openai_admin_project_api_keys_list: ['project_id'],
      openai_admin_project_api_key_get: ['api_key_id', 'project_id'],
      openai_admin_project_rate_limits_list: ['project_id'],
      openai_admin_admin_api_key_get: ['key_id'],
      openai_admin_certificate_get: ['certificate_id'],
      openai_admin_project_certificates_list: ['project_id'],
      ...usage,
    });
  });

  it('group_by enums match the spec for every usage/cost tool', () => {
    for (const [name, values] of Object.entries(GROUP_BY)) {
      expect([...schemaOf(name).properties.group_by.items.enum].sort(), name).toEqual([...values].sort());
    }
  });

  it('images sizes is the vendor enum', () => {
    expect(schemaOf('openai_admin_usage_images').properties.sizes.items.enum).toEqual(['256x256', '512x512', '1024x1024', '1792x1792', '1024x1792']);
  });

  it('audit logs tenant_only says it is required to retrieve tenant-scoped events', () => {
    const { description } = schemaOf('openai_admin_audit_logs_list').properties.tenant_only;
    expect(description).toMatch(/tenant-scoped/);
    expect(description).toMatch(/[Rr]equired/);
    expect(description).toMatch(/role\.bound_to_resource/);
  });

  it('usage group_by says per-result project_id/user_id are only populated when grouped by them', () => {
    for (const name of Object.keys(GROUP_BY).filter((n) => n !== 'openai_admin_costs')) {
      const { description } = schemaOf(name).properties.group_by;
      expect(description, name).toMatch(/only (populated|set) when grouped by/i);
      expect(description, name).toMatch(/null/);
    }
  });

  it('usage/cost times are integer Unix seconds and the page token is a string', () => {
    for (const name of Object.keys(GROUP_BY)) {
      const { properties } = schemaOf(name);
      expect(properties.start_time.type, name).toBe('integer');
      expect(properties.end_time.type, name).toBe('integer');
      expect(properties.page.type, name).toBe('string');
    }
  });
});

describe('path parameters', () => {
  it.each(['', '   ', '.', '..', 'a/b', '../admin_api_keys', 'a\\b', '%2e%2e', 'x%2Fy', 'bad\nid'])('rejects %j without calling upstream', async (value) => {
    const { calls } = mockOpenAI([always(() => jsonResponse({}))]);
    const res = await getDefaultToolset().dispatch('openai_admin_user_get', { user_id: value });
    expect(res.isError).toBe(true);
    expect(textOf(res)).toMatch(/user_id/);
    expect(calls).toHaveLength(0);
  });

  it('rejects a non-string id', async () => {
    const { calls } = mockOpenAI([always(() => jsonResponse({}))]);
    const res = await getDefaultToolset().dispatch('openai_admin_project_get', { project_id: 42 });
    expect(res.isError).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it('percent-encodes reserved characters so they stay inside one segment', async () => {
    const { calls } = mockOpenAI([always(() => jsonResponse({ id: 'x' }))]);
    const res = await getDefaultToolset().dispatch('openai_admin_project_user_get', { project_id: 'proj 1?x=1#frag', user_id: 'user&2' });
    expect(res.isError, textOf(res)).toBeFalsy();
    expect(calls[0].url.pathname).toBe('/v1/organization/projects/proj%201%3Fx%3D1%23frag/users/user%262');
    expect(calls[0].url.search).toBe('');
  });

  it('accepts a dotted id (only "." and ".." segments are traversal)', async () => {
    const { calls } = mockOpenAI([always(() => jsonResponse({ id: 'x' }))]);
    const res = await getDefaultToolset().dispatch('openai_admin_user_get', { user_id: 'user.v2-abc' });
    expect(res.isError, textOf(res)).toBeFalsy();
    expect(calls[0].url.pathname).toBe('/v1/organization/users/user.v2-abc');
  });
});

describe('arguments', () => {
  it('sends no parameter the caller did not set (no invented defaults)', async () => {
    const { calls } = mockOpenAI([always(() => jsonResponse({ object: 'list', data: [] }))]);
    const ts = getDefaultToolset();
    await ts.dispatch('openai_admin_users_list', {});
    await ts.dispatch('openai_admin_project_rate_limits_list', { project_id: 'proj_1' });
    await ts.dispatch('openai_admin_usage_completions', { start_time: T0 });
    await ts.dispatch('openai_admin_costs', { start_time: T0 });
    expect(calls.map((c) => c.url.search)).toEqual(['', '', `?start_time=${T0}`, `?start_time=${T0}`]);
  });

  it('caps list and cost limits at the vendor maximum', async () => {
    const { calls } = mockOpenAI([always(() => jsonResponse({ data: [] }))]);
    const ts = getDefaultToolset();
    await ts.dispatch('openai_admin_users_list', { limit: 999_999 });
    await ts.dispatch('openai_admin_audit_logs_list', { limit: 999_999 });
    await ts.dispatch('openai_admin_costs', { start_time: T0, limit: 999_999 });
    expect(calls.map((c) => c.url.searchParams.get('limit'))).toEqual(['100', '100', '180']);
  });

  it.each([
    // [bucket_width sent, limit asked, limit sent]. Vendor: 1d max 31, 1h max 168, 1m max 1440; unset bucket_width is 1d.
    [undefined, 999_999, '31'],
    ['1d', 999_999, '31'],
    ['1d', 50, '31'],
    ['1d', 31, '31'],
    ['1h', 999_999, '168'],
    ['1h', 50, '50'],
    ['1m', 999_999, '1440'],
    ['1m', 200, '200'],
  ] as const)('usage limit is capped per bucket_width (%s, %i -> %s)', async (bucketWidth, asked, sent) => {
    const { calls } = mockOpenAI([always(() => jsonResponse({ object: 'page', data: [] }))]);
    for (const tool of ['openai_admin_usage_completions', 'openai_admin_usage_vector_stores', 'openai_admin_usage_file_search_calls']) {
      const res = await getDefaultToolset().dispatch(tool, { start_time: T0, limit: asked, ...(bucketWidth ? { bucket_width: bucketWidth } : {}) });
      expect(res.isError, textOf(res)).toBeFalsy();
    }
    expect(calls.map((c) => c.url.searchParams.get('limit'))).toEqual([sent, sent, sent]);
  });

  it('usage limit descriptions state the per-bucket defaults and maximums', () => {
    const usageTools = Object.keys(GROUP_BY).filter((n) => n !== 'openai_admin_costs');
    for (const name of usageTools) {
      const { description } = schemaOf(name).properties.limit;
      expect(description, name).toMatch(/1d.*default 7.*max 31/);
      expect(description, name).toMatch(/1h.*default 24.*max 168/);
      expect(description, name).toMatch(/1m.*default 60.*max 1440/);
    }
    expect(schemaOf('openai_admin_costs').properties.limit.description).toMatch(/1-180.*Default 7/);
  });

  it('rejects out-of-enum and malformed values before calling upstream', async () => {
    const { calls } = mockOpenAI([always(() => jsonResponse({}))]);
    const ts = getDefaultToolset();
    for (const [tool, args] of [
      ['openai_admin_project_api_keys_list', { project_id: 'p', owner_project_access: 'all' }],
      ['openai_admin_admin_api_keys_list', { order: 'newest' }],
      ['openai_admin_certificate_get', { certificate_id: 'c', include: ['private_key'] }],
      ['openai_admin_usage_completions', { start_time: T0, group_by: ['size'] }],
      ['openai_admin_usage_completions', { start_time: T0, bucket_width: '1w' }],
      ['openai_admin_usage_images', { start_time: T0, sources: ['image.upscale'] }],
      ['openai_admin_usage_images', { start_time: T0, sizes: ['999x999'] }],
      ['openai_admin_usage_web_search_calls', { start_time: T0, context_levels: ['max'] }],
      ['openai_admin_costs', { start_time: T0, bucket_width: '1h' }],
      ['openai_admin_costs', { start_time: T0, group_by: ['model'] }],
      ['openai_admin_users_list', { limit: 0 }],
      ['openai_admin_users_list', { limit: 'ten' }],
      ['openai_admin_users_list', { limit: Number.NaN }],
      ['openai_admin_users_list', { limit: 2.5 }],
      ['openai_admin_users_list', { emails: 'ops@example.com' }],
      ['openai_admin_projects_list', { include_archived: 'yes' }],
      ['openai_admin_usage_completions', {}],
      ['openai_admin_usage_completions', { start_time: 'yesterday' }],
      ['openai_admin_usage_completions', { start_time: '2024-11-01T00:00:00Z' }],
      ['openai_admin_usage_completions', { start_time: 1.5 }],
      ['openai_admin_usage_completions', { start_time: -1 }],
      ['openai_admin_usage_completions', { start_time: T0, page: 2 }],
      ['openai_admin_audit_logs_list', { effective_at_gte: 'last week' }],
    ] as const) {
      const res = await ts.dispatch(tool, args);
      expect(res.isError, `${tool} ${JSON.stringify(args)}`).toBe(true);
    }
    expect(calls).toHaveLength(0);
  });

  it('drops undeclared arguments', async () => {
    const { calls } = mockOpenAI([always(() => jsonResponse({ id: 'user-1' }))]);
    await getDefaultToolset().dispatch('openai_admin_user_get', { user_id: 'user-1', path: '/organization/admin_api_keys', limit: 5 });
    expect(calls[0].url.pathname).toBe('/v1/organization/users/user-1');
    expect(calls[0].url.search).toBe('');
  });
});

describe('pagination passthrough', () => {
  it('returns list cursor fields exactly as the vendor sent them', async () => {
    const body = { object: 'list', data: [{ object: 'organization.user', id: 'user-1', email: 'a@example.com' }], first_id: 'user-1', last_id: 'user-1', has_more: true };
    mockOpenAI([always(() => jsonResponse(body))]);
    const res = await getDefaultToolset().dispatch('openai_admin_users_list', { limit: 1 });
    expect(JSON.parse(textOf(res))).toEqual(body);
  });

  it('returns next_page unchanged and accepts it back as a string page token', async () => {
    const body = {
      object: 'page',
      data: [{ object: 'bucket', start_time: T0, end_time: T0 + 86_400, results: [] }],
      has_more: true,
      next_page: 'page_AAAAAGdGxdEiJdKOAAAAAGcqsYA=',
    };
    const { calls } = mockOpenAI([always(() => jsonResponse(body))]);
    const ts = getDefaultToolset();
    const first = await ts.dispatch('openai_admin_costs', { start_time: T0 });
    expect(JSON.parse(textOf(first))).toEqual(body);
    await ts.dispatch('openai_admin_costs', { start_time: T0, page: body.next_page });
    expect(calls[1].url.searchParams.get('page')).toBe(body.next_page);
  });

  it('never coerces a page token to a number', async () => {
    const { calls } = mockOpenAI([always(() => jsonResponse({ object: 'page', data: [] }))]);
    await getDefaultToolset().dispatch('openai_admin_usage_embeddings', { start_time: T0, page: '0007' });
    expect(calls[0].url.searchParams.get('page')).toBe('0007');
  });

  it('a page too large for the output cap keeps has_more and last_id and reports truncation', async () => {
    process.env.OPENAI_ADMIN_MAX_RESPONSE_CHARS = '3000';
    try {
      const data = Array.from({ length: 100 }, (_, i) => ({ object: 'organization.user', id: `user-${i}`, email: `person${i}@example.com`, name: 'n'.repeat(50) }));
      const body = { object: 'list', data, first_id: 'user-0', last_id: 'user-99', has_more: true };
      mockOpenAI([always(() => jsonResponse(body))]);
      const res = await getDefaultToolset().dispatch('openai_admin_users_list', { limit: 100 });
      expect(res.isError, textOf(res)).toBeFalsy();
      const parsed = JSON.parse(textOf(res));
      expect(parsed).toMatchObject({ has_more: true, first_id: 'user-0', last_id: 'user-99', truncated: true, total_items_in_page: 100 });
      expect(parsed.data).toHaveLength(parsed.returned_items);
      expect(parsed.returned_items).toBeLessThan(100);
    } finally {
      delete process.env.OPENAI_ADMIN_MAX_RESPONSE_CHARS;
    }
  });

  it('does not auto-page', async () => {
    const { calls } = mockOpenAI([always(() => jsonResponse({ object: 'list', data: [], has_more: true, last_id: 'user-9' }))]);
    await getDefaultToolset().dispatch('openai_admin_users_list', {});
    expect(calls).toHaveLength(1);
  });
});
