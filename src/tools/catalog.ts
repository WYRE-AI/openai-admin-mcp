/**
 * The 30 OpenAI Admin API endpoints this server exposes, one tool each, all
 * GET and all read tier. Paths, parameter names, enums, and limits follow the
 * endpoint list in the build spec; review changes against it line by line.
 *
 * Naming: openai_admin_<area>_<action>. Collection reads end in `_list`,
 * single-object reads in `_get` (singular noun), project-scoped resources
 * start with `project_`, and the report tools are `usage_<kind>` and `costs`.
 */
import { endpointTool, type Endpoint, type Param } from './endpoint.js';
import type { ToolDef } from './types.js';

// ---- shared parameters ----------------------------------------------------

const after: Param = {
  type: 'string',
  description: 'Cursor: return the page after this object ID (pass last_id from the previous response).',
};
const before: Param = {
  type: 'string',
  description: 'Cursor: return the page before this object ID (pass first_id from the previous response).',
};
const order: Param = { type: 'string', enum: ['asc', 'desc'], description: 'Sort order by creation time.' };

function limit(maximum: number | undefined, note = ''): Param {
  const range = maximum === undefined ? 'Results per page' : `Results per page (1-${maximum}; larger values are capped)`;
  return { type: 'integer', minimum: 1, maximum, description: `${range}.${note ? ` ${note}` : ''}` };
}

/** after + limit, the cursor pair on every list endpoint (1-100, default 20). */
const cursorPaging: Record<string, Param> = { after, limit: limit(100, 'Default 20.') };

const ids = (what: string): Param => ({ type: 'array', description: `Only include these ${what}.` });

const projectId = 'Project ID (proj_...), e.g. from openai_admin_projects_list.';

const unixSeconds = (what: string, required = false): Param => ({
  type: 'integer',
  minimum: 0,
  required,
  description: `${what} as Unix seconds (integer), e.g. 1730419200 for 2024-11-01T00:00:00Z.`,
});

/** Usage `limit` caps per bucket_width, from the vendor reference (defaults: 1d 7, 1h 24, 1m 60). */
const USAGE_LIMIT_CAPS = { '1d': 31, '1h': 168, '1m': 1440 };

/** Parameters every usage endpoint (20-29) shares; `limit` counts time buckets. */
const usageBase: Record<string, Param> = {
  start_time: unixSeconds('Start of the range (inclusive)', true),
  end_time: unixSeconds('End of the range (exclusive)'),
  bucket_width: { type: 'string', enum: ['1m', '1h', '1d'], description: 'Bucket size. Default 1d.' },
  limit: {
    type: 'integer',
    minimum: 1,
    capBy: { param: 'bucket_width', default: '1d', caps: USAGE_LIMIT_CAPS },
    description:
      'Number of time buckets per page. Default and maximum depend on bucket_width: 1d default 7, max 31; 1h default 24, max 168; 1m default 60, max 1440. Larger values are capped to the maximum for the bucket_width in use.',
  },
  page: { type: 'string', description: 'Page token: pass next_page from the previous response. Omit for the first page.' },
  project_ids: ids('project IDs'),
};

/** Endpoints 21-25: base + user_ids, api_key_ids, models, group_by. */
function usageCommon(groupBy: readonly string[], extra: Record<string, Param> = {}): Record<string, Param> {
  return {
    ...usageBase,
    user_ids: ids('user IDs'),
    api_key_ids: ids('API key IDs'),
    models: ids('models'),
    ...extra,
    group_by: groupByParam(groupBy),
  };
}

function groupByParam(values: readonly string[]): Param {
  return {
    type: 'array',
    enum: values,
    description:
      "Break results down by these fields. A result's grouping fields (e.g. project_id, user_id) are only populated when grouped by that field and are null otherwise, so group by project_id and user_id to attribute usage to a client project or person.",
  };
}

const USAGE_GROUP_BY = ['project_id', 'user_id', 'api_key_id', 'model'] as const;

const usageDescription = (what: string) =>
  `${what} for the organization in time buckets, optionally filtered and grouped by project, user, API key, or model. Use it to see which client project or key drives consumption. Times are Unix seconds.`;

// ---- endpoints ------------------------------------------------------------

const ENDPOINTS: Endpoint[] = [
  // 1
  {
    name: 'openai_admin_users_list',
    description: 'List members of the OpenAI organization with their role and when they were added. Seat inventory for an MSP: who has access, at what role.',
    path: '/organization/users',
    query: { ...cursorPaging, emails: ids('email addresses') },
  },
  // 2
  {
    name: 'openai_admin_user_get',
    description: 'Get one organization member (name, email, role, added date) by user ID.',
    path: '/organization/users/{user_id}',
    pathParams: { user_id: 'User ID, e.g. from openai_admin_users_list.' },
  },
  // 3
  {
    name: 'openai_admin_invites_list',
    description: 'List organization invites and their status (pending, accepted, expired). Shows seats that are about to be, or were never, taken up.',
    path: '/organization/invites',
    query: cursorPaging,
  },
  // 4
  {
    name: 'openai_admin_invite_get',
    description: 'Get one organization invite (email, role, status, expiry) by invite ID.',
    path: '/organization/invites/{invite_id}',
    pathParams: { invite_id: 'Invite ID, e.g. from openai_admin_invites_list.' },
  },
  // 5
  {
    name: 'openai_admin_projects_list',
    description: 'List projects in the organization. Projects are how OpenAI splits usage, keys, and limits per team or end client.',
    path: '/organization/projects',
    query: { ...cursorPaging, include_archived: { type: 'boolean', description: 'Also return archived projects.' } },
  },
  // 6
  {
    name: 'openai_admin_project_get',
    description: 'Get one project (name, status, created/archived dates) by project ID.',
    path: '/organization/projects/{project_id}',
    pathParams: { project_id: projectId },
  },
  // 7
  {
    name: 'openai_admin_project_users_list',
    description: 'List the members of one project and their project role. Per-project seat inventory.',
    path: '/organization/projects/{project_id}/users',
    pathParams: { project_id: projectId },
    query: cursorPaging,
  },
  // 8
  {
    name: 'openai_admin_project_user_get',
    description: "Get one user's membership and role in one project.",
    path: '/organization/projects/{project_id}/users/{user_id}',
    pathParams: { project_id: projectId, user_id: 'User ID.' },
  },
  // 9
  {
    name: 'openai_admin_project_service_accounts_list',
    description: 'List the service accounts (non-human identities) in one project and their role. Inventory of machine access per client project.',
    path: '/organization/projects/{project_id}/service_accounts',
    pathParams: { project_id: projectId },
    query: cursorPaging,
  },
  // 10
  {
    name: 'openai_admin_project_service_account_get',
    description: 'Get one service account in a project (name, role, created date).',
    path: '/organization/projects/{project_id}/service_accounts/{service_account_id}',
    pathParams: { project_id: projectId, service_account_id: 'Service account ID, e.g. from openai_admin_project_service_accounts_list.' },
  },
  // 11
  {
    name: 'openai_admin_project_api_keys_list',
    description:
      'List the API keys in one project: name, owner (user or service account), created and last-used dates. Key inventory for an MSP. Returns key metadata and the redacted hint only; secret key values are never returned.',
    path: '/organization/projects/{project_id}/api_keys',
    pathParams: { project_id: projectId },
    query: {
      ...cursorPaging,
      owner_project_access: {
        type: 'string',
        enum: ['active', 'inactive', 'any'],
        description: "Filter by whether the key owner still has access to the project. Use inactive to find keys left behind by removed users.",
      },
    },
  },
  // 12
  {
    name: 'openai_admin_project_api_key_get',
    description: 'Get metadata for one project API key (name, owner, created and last-used dates, redacted hint). The secret key value is never returned.',
    path: '/organization/projects/{project_id}/api_keys/{api_key_id}',
    pathParams: { project_id: projectId, api_key_id: 'API key ID (key_...), e.g. from openai_admin_project_api_keys_list.' },
  },
  // 13
  {
    name: 'openai_admin_project_rate_limits_list',
    description: "List one project's rate limits per model (requests, tokens, and images per minute or day). Use it to check headroom or explain 429s.",
    path: '/organization/projects/{project_id}/rate_limits',
    pathParams: { project_id: projectId },
    query: { after, before, limit: limit(undefined, 'Default 100.') },
  },
  // 14
  {
    name: 'openai_admin_admin_api_keys_list',
    description:
      'List the organization Admin API keys: name, owner, created and last-used dates. Inventory of who can administer the org. Returns key metadata and the redacted hint only; secret key values are never returned.',
    path: '/organization/admin_api_keys',
    query: { ...cursorPaging, order },
  },
  // 15
  {
    name: 'openai_admin_admin_api_key_get',
    description: 'Get metadata for one Admin API key (name, owner, created and last-used dates, redacted hint). The secret key value is never returned.',
    path: '/organization/admin_api_keys/{key_id}',
    pathParams: { key_id: 'Admin API key ID, e.g. from openai_admin_admin_api_keys_list.' },
  },
  // 16
  {
    name: 'openai_admin_audit_logs_list',
    description:
      'Audit log of organization events (logins, membership and role changes, API key and project lifecycle) with actor and time. Use it for security reviews and incident response. Requires audit logging to be enabled for the org.',
    path: '/organization/audit_logs',
    query: {
      after,
      before,
      limit: limit(100, 'Default 20.'),
      effective_at_gt: { ...unixSeconds('Only events after this time'), wire: 'effective_at[gt]' },
      effective_at_gte: { ...unixSeconds('Only events at or after this time'), wire: 'effective_at[gte]' },
      effective_at_lt: { ...unixSeconds('Only events before this time'), wire: 'effective_at[lt]' },
      effective_at_lte: { ...unixSeconds('Only events at or before this time'), wire: 'effective_at[lte]' },
      event_types: ids('event types, e.g. api_key.created, user.updated, login.failed'),
      actor_ids: ids('actor IDs (user, service account, or API key)'),
      actor_emails: ids('actor email addresses'),
      project_ids: ids('project IDs'),
      resource_ids: ids('resource IDs the events target'),
      tenant_only: {
        type: 'boolean',
        description:
          'Return only tenant-scoped events for this organization. Required to retrieve tenant-scoped events such as role.bound_to_resource and role.unbound_from_resource; when true, every event_types value must be tenant-scoped. Default false.',
      },
    },
  },
  // 17
  {
    name: 'openai_admin_certificates_list',
    description: 'List the mTLS certificates uploaded to the organization, with name and validity dates. Use it to spot certificates about to expire.',
    path: '/organization/certificates',
    query: { ...cursorPaging, order },
  },
  // 18
  {
    name: 'openai_admin_certificate_get',
    description: 'Get one organization certificate (name, validity dates). Add include=["content"] for the PEM of the public certificate.',
    path: '/organization/certificates/{certificate_id}',
    pathParams: { certificate_id: 'Certificate ID, e.g. from openai_admin_certificates_list.' },
    query: { include: { type: 'array', enum: ['content'], description: 'Extra fields to return. content adds the PEM-encoded public certificate.' } },
  },
  // 19
  {
    name: 'openai_admin_project_certificates_list',
    description: 'List the mTLS certificates active for one project.',
    path: '/organization/projects/{project_id}/certificates',
    pathParams: { project_id: projectId },
    query: { ...cursorPaging, order },
  },
  // 20
  {
    name: 'openai_admin_usage_completions',
    description:
      'Chat/completions token usage (input, cached, output, audio tokens and request counts) in time buckets, optionally grouped by project, user, API key, model, batch, service tier, or API source. The main consumption view behind spend. Times are Unix seconds.',
    path: '/organization/usage/completions',
    query: usageCommon(['project_id', 'user_id', 'api_key_id', 'model', 'batch', 'service_tier', 'api_source'], {
      batch: { type: 'boolean', description: 'true for Batch API usage only, false for non-batch only.' },
    }),
  },
  // 21
  {
    name: 'openai_admin_usage_embeddings',
    description: usageDescription('Embeddings token usage'),
    path: '/organization/usage/embeddings',
    query: usageCommon(USAGE_GROUP_BY),
  },
  // 22
  {
    name: 'openai_admin_usage_moderations',
    description: usageDescription('Moderations token usage'),
    path: '/organization/usage/moderations',
    query: usageCommon(USAGE_GROUP_BY),
  },
  // 23
  {
    name: 'openai_admin_usage_images',
    description:
      'Image usage (images generated, edited, or varied) in time buckets, optionally filtered by size or source and grouped by project, user, API key, model, size, or source. Times are Unix seconds.',
    path: '/organization/usage/images',
    query: usageCommon([...USAGE_GROUP_BY, 'size', 'source'], {
      sizes: { type: 'array', enum: ['256x256', '512x512', '1024x1024', '1792x1792', '1024x1792'], description: 'Only include these image sizes.' },
      sources: { type: 'array', enum: ['image.generation', 'image.edit', 'image.variation'], description: 'Only include these image sources.' },
    }),
  },
  // 24
  {
    name: 'openai_admin_usage_audio_speeches',
    description: usageDescription('Text-to-speech usage (characters)'),
    path: '/organization/usage/audio_speeches',
    query: usageCommon(USAGE_GROUP_BY),
  },
  // 25
  {
    name: 'openai_admin_usage_audio_transcriptions',
    description: usageDescription('Speech-to-text transcription usage (seconds of audio)'),
    path: '/organization/usage/audio_transcriptions',
    query: usageCommon(USAGE_GROUP_BY),
  },
  // 26
  {
    name: 'openai_admin_usage_vector_stores',
    description: 'Vector store storage usage (bytes) in time buckets, optionally grouped by project. Times are Unix seconds.',
    path: '/organization/usage/vector_stores',
    query: { ...usageBase, group_by: groupByParam(['project_id']) },
  },
  // 27
  {
    name: 'openai_admin_usage_code_interpreter_sessions',
    description: 'Code interpreter session counts in time buckets, optionally grouped by project. Times are Unix seconds.',
    path: '/organization/usage/code_interpreter_sessions',
    query: { ...usageBase, group_by: groupByParam(['project_id']) },
  },
  // 28
  {
    name: 'openai_admin_usage_file_search_calls',
    description: 'File search tool call counts in time buckets, optionally grouped by project, user, API key, or vector store. Times are Unix seconds.',
    path: '/organization/usage/file_search_calls',
    query: {
      ...usageBase,
      user_ids: ids('user IDs'),
      api_key_ids: ids('API key IDs'),
      vector_store_ids: ids('vector store IDs'),
      group_by: groupByParam(['project_id', 'user_id', 'api_key_id', 'vector_store_id']),
    },
  },
  // 29
  {
    name: 'openai_admin_usage_web_search_calls',
    description: 'Web search tool call counts in time buckets, optionally grouped by project, user, API key, model, search context level, or API source. Times are Unix seconds.',
    path: '/organization/usage/web_search_calls',
    query: usageCommon(['project_id', 'user_id', 'api_key_id', 'model', 'context_level', 'api_source'], {
      context_levels: { type: 'array', enum: ['low', 'medium', 'high'], description: 'Only include these search context levels.' },
    }),
  },
  // 30
  {
    name: 'openai_admin_costs',
    description:
      'Daily cost for the organization (amount.value in the currency in amount.currency, normally USD), optionally grouped by project, user, line item, API key, or API source. The spend view for client billing and chargeback. Times are Unix seconds.',
    path: '/organization/costs',
    query: {
      start_time: unixSeconds('Start of the range (inclusive)', true),
      end_time: unixSeconds('End of the range (exclusive)'),
      bucket_width: { type: 'string', enum: ['1d'], description: 'Bucket size. Only 1d is supported.' },
      limit: limit(180, 'Number of daily buckets. Default 7.'),
      page: usageBase.page,
      project_ids: ids('project IDs'),
      api_key_ids: ids('API key IDs'),
      line_items: ids('line items, e.g. "GPT-4o, input"'),
      group_by: groupByParam(['project_id', 'user_id', 'line_item', 'api_key_id', 'api_source']),
    },
  },
];

export const CATALOG_TOOLS: ToolDef[] = ENDPOINTS.map(endpointTool);
