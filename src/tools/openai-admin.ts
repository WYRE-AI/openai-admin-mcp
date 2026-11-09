import { ArgumentError } from '../types.js';
import { openAiAdminRequest } from '../client.js';
import { createTool } from './shared.js';
import type { ToolArgs } from './types.js';

type QueryValue = string | number | boolean | readonly string[] | undefined;

function requiredString(args: ToolArgs, key: string): string {
  const value = args[key];
  if (typeof value !== 'string' && typeof value !== 'number') throw new ArgumentError(`"${key}" is required.`);
  const result = String(value).trim();
  if (result.includes('/') || result.includes('\\') || result.includes('.') || result.includes('..')) {
    throw new ArgumentError(`"${key}" may not contain path separators or traversal sequences.`);
  }
  return result;
}

function optionalString(args: ToolArgs, key: string): string | undefined {
  const value = args[key];
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string') throw new ArgumentError(`"${key}" must be a string.`);
  return value;
}

function optionalNumber(args: ToolArgs, key: string, fallback: number, minimum = 1, maximum = 1000): number | undefined {
  const value = args[key];
  if (value === undefined || value === null) return fallback;
  const parsed = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof parsed !== 'number' || !Number.isInteger(parsed) || parsed < minimum || parsed > maximum) {
    throw new ArgumentError(`"${key}" must be an integer between ${minimum} and ${maximum}.`);
  }
  return parsed;
}

function optionalBoolean(args: ToolArgs, key: string): boolean | undefined {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'boolean') throw new ArgumentError(`"${key}" must be a boolean.`);
  return value;
}

function optionalEnum<T extends string>(args: ToolArgs, key: string, allowed: readonly T[]): T | undefined {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
    throw new ArgumentError(`"${key}" must be one of: ${allowed.join(', ')}.`);
  }
  return value as T;
}

function stringArray(args: ToolArgs, key: string): readonly string[] | undefined {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || value.length === 0 || value.some((item) => typeof item !== 'string')) {
    throw new ArgumentError(`"${key}" must be a non-empty array of strings.`);
  }
  return value.map((item) => String(item));
}

function makeQuery(args: ToolArgs, entries: Array<[string, unknown]>): Record<string, QueryValue | undefined> {
  const result: Record<string, QueryValue | undefined> = {};
  for (const [key, value] of entries) {
    if (value === undefined || value === null || value === '') continue;
    result[key] = value as QueryValue;
  }
  const query: Record<string, QueryValue | undefined> = { ...result };
  return query;
}

export const OPENAI_ADMIN_TOOLS = [
  createTool(
    'openai_admin_users_list',
    'List OpenAI organization users for MSP seat inventory. Returns user metadata only.',
    {
      after: { type: 'string', description: 'Pagination cursor from a previous response.' },
      limit: { type: 'integer', minimum: 1, maximum: 100, default: 20, description: 'Maximum users to return.' },
    },
    [],
    async (args, credentials) => openAiAdminRequest(credentials, {
      path: '/organization/users',
      query: makeQuery(args, [
        ['after', optionalString(args, 'after')],
        ['limit', optionalNumber(args, 'limit', 20, 1, 100)],
      ]),
    }),
  ),
  createTool(
    'openai_admin_users_get',
    'Get a single OpenAI organization user by user ID.',
    { user_id: { type: 'string', description: 'OpenAI organization user ID.' } },
    ['user_id'],
    async (args, credentials) => openAiAdminRequest(credentials, { path: `/organization/users/${requiredString(args, 'user_id')}` }),
  ),
  createTool(
    'openai_admin_invites_list',
    'List OpenAI organization invites for MSP access review.',
    {
      after: { type: 'string', description: 'Pagination cursor from a previous response.' },
      limit: { type: 'integer', minimum: 1, maximum: 100, default: 20, description: 'Maximum invites to return.' },
    },
    [],
    async (args, credentials) => openAiAdminRequest(credentials, {
      path: '/organization/invites',
      query: makeQuery(args, [
        ['after', optionalString(args, 'after')],
        ['limit', optionalNumber(args, 'limit', 20, 1, 100)],
      ]),
    }),
  ),
  createTool(
    'openai_admin_invites_get',
    'Get a single OpenAI organization invite by invite ID.',
    { invite_id: { type: 'string', description: 'OpenAI organization invite ID.' } },
    ['invite_id'],
    async (args, credentials) => openAiAdminRequest(credentials, { path: `/organization/invites/${requiredString(args, 'invite_id')}` }),
  ),
  createTool(
    'openai_admin_projects_list',
    'List OpenAI organization projects for MSP project inventory.',
    {
      after: { type: 'string', description: 'Pagination cursor from a previous response.' },
      limit: { type: 'integer', minimum: 1, maximum: 100, default: 20, description: 'Maximum projects to return.' },
      include_archived: { type: 'boolean', description: 'Include archived projects.' },
    },
    [],
    async (args, credentials) => openAiAdminRequest(credentials, {
      path: '/organization/projects',
      query: makeQuery(args, [
        ['after', optionalString(args, 'after')],
        ['limit', optionalNumber(args, 'limit', 20, 1, 100)],
        ['include_archived', optionalBoolean(args, 'include_archived')],
      ]),
    }),
  ),
  createTool(
    'openai_admin_projects_get',
    'Get a single OpenAI organization project by project ID.',
    { project_id: { type: 'string', description: 'OpenAI project ID.' } },
    ['project_id'],
    async (args, credentials) => openAiAdminRequest(credentials, { path: `/organization/projects/${requiredString(args, 'project_id')}` }),
  ),
  createTool(
    'openai_admin_projects_users_list',
    'List users with access to an OpenAI project.',
    {
      project_id: { type: 'string', description: 'OpenAI project ID.' },
      after: { type: 'string', description: 'Pagination cursor from a previous response.' },
      limit: { type: 'integer', minimum: 1, maximum: 100, default: 20, description: 'Maximum users to return.' },
    },
    ['project_id'],
    async (args, credentials) => openAiAdminRequest(credentials, {
      path: `/organization/projects/${requiredString(args, 'project_id')}/users`,
      query: makeQuery(args, [
        ['after', optionalString(args, 'after')],
        ['limit', optionalNumber(args, 'limit', 20, 1, 100)],
      ]),
    }),
  ),
  createTool(
    'openai_admin_projects_users_get',
    'Get a single user with access to an OpenAI project.',
    {
      project_id: { type: 'string', description: 'OpenAI project ID.' },
      user_id: { type: 'string', description: 'OpenAI organization user ID.' },
    },
    ['project_id', 'user_id'],
    async (args, credentials) => openAiAdminRequest(credentials, {
      path: `/organization/projects/${requiredString(args, 'project_id')}/users/${requiredString(args, 'user_id')}`,
    }),
  ),
  createTool(
    'openai_admin_projects_service_accounts_list',
    'List service accounts for an OpenAI project.',
    {
      project_id: { type: 'string', description: 'OpenAI project ID.' },
      after: { type: 'string', description: 'Pagination cursor from a previous response.' },
      limit: { type: 'integer', minimum: 1, maximum: 100, default: 20, description: 'Maximum service accounts to return.' },
    },
    ['project_id'],
    async (args, credentials) => openAiAdminRequest(credentials, {
      path: `/organization/projects/${requiredString(args, 'project_id')}/service_accounts`,
      query: makeQuery(args, [
        ['after', optionalString(args, 'after')],
        ['limit', optionalNumber(args, 'limit', 20, 1, 100)],
      ]),
    }),
  ),
  createTool(
    'openai_admin_projects_service_accounts_get',
    'Get a single service account for an OpenAI project.',
    {
      project_id: { type: 'string', description: 'OpenAI project ID.' },
      service_account_id: { type: 'string', description: 'OpenAI project service account ID.' },
    },
    ['project_id', 'service_account_id'],
    async (args, credentials) => openAiAdminRequest(credentials, {
      path: `/organization/projects/${requiredString(args, 'project_id')}/service_accounts/${requiredString(args, 'service_account_id')}`,
    }),
  ),
  createTool(
    'openai_admin_projects_api_keys_list',
    'List API keys for an OpenAI project, returning only redacted metadata and hints. Never return secret values.',
    {
      project_id: { type: 'string', description: 'OpenAI project ID.' },
      after: { type: 'string', description: 'Pagination cursor from a previous response.' },
      limit: { type: 'integer', minimum: 1, maximum: 100, default: 20, description: 'Maximum API keys to return.' },
      owner_project_access: { type: 'string', enum: ['active', 'inactive', 'any'], description: 'Filter by owner project access.' },
    },
    ['project_id'],
    async (args, credentials) => openAiAdminRequest(credentials, {
      path: `/organization/projects/${requiredString(args, 'project_id')}/api_keys`,
      query: makeQuery(args, [
        ['after', optionalString(args, 'after')],
        ['limit', optionalNumber(args, 'limit', 20, 1, 100)],
        ['owner_project_access', optionalEnum(args, 'owner_project_access', ['active', 'inactive', 'any'])],
      ]),
    }),
  ),
  createTool(
    'openai_admin_projects_api_keys_get',
    'Get redacted metadata for a single OpenAI project API key. Secret values are never returned.',
    {
      project_id: { type: 'string', description: 'OpenAI project ID.' },
      api_key_id: { type: 'string', description: 'OpenAI project API key ID.' },
    },
    ['project_id', 'api_key_id'],
    async (args, credentials) => openAiAdminRequest(credentials, {
      path: `/organization/projects/${requiredString(args, 'project_id')}/api_keys/${requiredString(args, 'api_key_id')}`,
    }),
  ),
  createTool(
    'openai_admin_projects_rate_limits',
    'Get rate limits for an OpenAI project.',
    {
      project_id: { type: 'string', description: 'OpenAI project ID.' },
      after: { type: 'string', description: 'Pagination cursor from a previous response.' },
      before: { type: 'string', description: 'Pagination cursor from a previous response.' },
      limit: { type: 'integer', minimum: 1, maximum: 100, default: 100, description: 'Maximum rate limit entries to return.' },
    },
    ['project_id'],
    async (args, credentials) => openAiAdminRequest(credentials, {
      path: `/organization/projects/${requiredString(args, 'project_id')}/rate_limits`,
      query: makeQuery(args, [
        ['after', optionalString(args, 'after')],
        ['before', optionalString(args, 'before')],
        ['limit', optionalNumber(args, 'limit', 100, 1, 100)],
      ]),
    }),
  ),
  createTool(
    'openai_admin_admin_api_keys_list',
    'List OpenAI admin API keys, returning only redacted metadata and hints. Never return secret values.',
    {
      after: { type: 'string', description: 'Pagination cursor from a previous response.' },
      limit: { type: 'integer', minimum: 1, maximum: 100, default: 20, description: 'Maximum admin API keys to return.' },
      order: { type: 'string', enum: ['asc', 'desc'], description: 'Sort order for the results.' },
    },
    [],
    async (args, credentials) => openAiAdminRequest(credentials, {
      path: '/organization/admin_api_keys',
      query: makeQuery(args, [
        ['after', optionalString(args, 'after')],
        ['limit', optionalNumber(args, 'limit', 20, 1, 100)],
        ['order', optionalEnum(args, 'order', ['asc', 'desc'])],
      ]),
    }),
  ),
  createTool(
    'openai_admin_admin_api_keys_get',
    'Get redacted metadata for a single OpenAI admin API key. Secret values are never returned.',
    { key_id: { type: 'string', description: 'OpenAI admin API key ID.' } },
    ['key_id'],
    async (args, credentials) => openAiAdminRequest(credentials, { path: `/organization/admin_api_keys/${requiredString(args, 'key_id')}` }),
  ),
  createTool(
    'openai_admin_audit_logs_list',
    'List OpenAI audit log events for MSP security review.',
    {
      after: { type: 'string', description: 'Pagination cursor from a previous response.' },
      before: { type: 'string', description: 'Pagination cursor from a previous response.' },
      limit: { type: 'integer', minimum: 1, maximum: 100, default: 20, description: 'Maximum audit events to return.' },
      effective_at: { type: 'object', description: 'Effective time range. Nested fields use gt, gte, lt, or lte with Unix seconds.' },
      event_types: { type: 'array', items: { type: 'string' }, description: 'Audit event types to filter by.' },
      actor_ids: { type: 'array', items: { type: 'string' }, description: 'Actor IDs to filter by.' },
      actor_emails: { type: 'array', items: { type: 'string' }, description: 'Actor emails to filter by.' },
      project_ids: { type: 'array', items: { type: 'string' }, description: 'Project IDs to filter by.' },
      resource_ids: { type: 'array', items: { type: 'string' }, description: 'Resource IDs to filter by.' },
      tenant_only: { type: 'boolean', description: 'Restrict results to the current tenant.' },
    },
    [],
    async (args, credentials) => openAiAdminRequest(credentials, {
      path: '/organization/audit_logs',
      query: makeQuery(args, [
        ['after', optionalString(args, 'after')],
        ['before', optionalString(args, 'before')],
        ['limit', optionalNumber(args, 'limit', 20, 1, 100)],
        ['tenant_only', optionalBoolean(args, 'tenant_only')],
        ['effective_at[gt]', typeof ((args.effective_at ?? {}) as Record<string, unknown>).gt === 'number' ? ((args.effective_at ?? {}) as Record<string, unknown>).gt : undefined],
        ['effective_at[gte]', typeof ((args.effective_at ?? {}) as Record<string, unknown>).gte === 'number' ? ((args.effective_at ?? {}) as Record<string, unknown>).gte : undefined],
        ['effective_at[lt]', typeof ((args.effective_at ?? {}) as Record<string, unknown>).lt === 'number' ? ((args.effective_at ?? {}) as Record<string, unknown>).lt : undefined],
        ['effective_at[lte]', typeof ((args.effective_at ?? {}) as Record<string, unknown>).lte === 'number' ? ((args.effective_at ?? {}) as Record<string, unknown>).lte : undefined],
      ]),
    }),
  ),
  createTool(
    'openai_admin_certificates_list',
    'List OpenAI organization mTLS certificates.',
    {
      after: { type: 'string', description: 'Pagination cursor from a previous response.' },
      limit: { type: 'integer', minimum: 1, maximum: 100, default: 20, description: 'Maximum certificates to return.' },
      order: { type: 'string', enum: ['asc', 'desc'], description: 'Sort order for the results.' },
    },
    [],
    async (args, credentials) => openAiAdminRequest(credentials, {
      path: '/organization/certificates',
      query: makeQuery(args, [
        ['after', optionalString(args, 'after')],
        ['limit', optionalNumber(args, 'limit', 20, 1, 100)],
        ['order', optionalEnum(args, 'order', ['asc', 'desc'])],
      ]),
    }),
  ),
  createTool(
    'openai_admin_certificates_get',
    'Get a single OpenAI organization mTLS certificate.',
    {
      certificate_id: { type: 'string', description: 'OpenAI certificate ID.' },
      include: { type: 'array', items: { type: 'string' }, description: 'Optional fields to include, such as content.' },
    },
    ['certificate_id'],
    async (args, credentials) => openAiAdminRequest(credentials, {
      path: `/organization/certificates/${requiredString(args, 'certificate_id')}`,
      query: makeQuery(args, [['include', stringArray(args, 'include')]]),
    }),
  ),
  createTool(
    'openai_admin_projects_certificates_list',
    'List mTLS certificates for an OpenAI project.',
    {
      project_id: { type: 'string', description: 'OpenAI project ID.' },
      after: { type: 'string', description: 'Pagination cursor from a previous response.' },
      limit: { type: 'integer', minimum: 1, maximum: 100, default: 20, description: 'Maximum certificates to return.' },
      order: { type: 'string', enum: ['asc', 'desc'], description: 'Sort order for the results.' },
    },
    ['project_id'],
    async (args, credentials) => openAiAdminRequest(credentials, {
      path: `/organization/projects/${requiredString(args, 'project_id')}/certificates`,
      query: makeQuery(args, [
        ['after', optionalString(args, 'after')],
        ['limit', optionalNumber(args, 'limit', 20, 1, 100)],
        ['order', optionalEnum(args, 'order', ['asc', 'desc'])],
      ]),
    }),
  ),
  createTool(
    'openai_admin_usage_completions',
    'List OpenAI completions usage by time bucket for MSP spend analysis.',
    {
      start_time: { type: 'integer', minimum: 0, description: 'Start time as Unix seconds.' },
      end_time: { type: 'integer', minimum: 0, description: 'End time as Unix seconds.' },
      bucket_width: { type: 'string', enum: ['1m', '1h', '1d'], description: 'Usage time bucket width.' },
      limit: { type: 'integer', minimum: 1, maximum: 180, default: 100, description: 'Maximum time buckets to return.' },
      page: { type: 'integer', minimum: 0, default: 0, description: 'Zero-based page number.' },
      project_ids: { type: 'array', items: { type: 'string' }, description: 'Project IDs to filter by.' },
      user_ids: { type: 'array', items: { type: 'string' }, description: 'User IDs to filter by.' },
      api_key_ids: { type: 'array', items: { type: 'string' }, description: 'API key IDs to filter by.' },
      models: { type: 'array', items: { type: 'string' }, description: 'Models to filter by.' },
      batch: { type: 'boolean', description: 'Whether to group usage by batch.' },
      group_by: { type: 'array', items: { type: 'string' }, description: 'Fields to group usage by, such as project_id, user_id, api_key_id, model, batch, service_tier, or api_source.' },
    },
    ['start_time'],
    async (args, credentials) => openAiAdminRequest(credentials, {
      path: '/organization/usage/completions',
      query: makeQuery(args, [
        ['start_time', requiredString(args, 'start_time')],
        ['end_time', optionalNumber(args, 'end_time', 0, 0, Number.MAX_SAFE_INTEGER)],
        ['bucket_width', optionalEnum(args, 'bucket_width', ['1m', '1h', '1d'])],
        ['limit', optionalNumber(args, 'limit', 100, 1, 180)],
        ['page', optionalNumber(args, 'page', 0, 0, Number.MAX_SAFE_INTEGER)],
        ['project_ids', stringArray(args, 'project_ids')],
        ['user_ids', stringArray(args, 'user_ids')],
        ['api_key_ids', stringArray(args, 'api_key_ids')],
        ['models', stringArray(args, 'models')],
        ['batch', optionalBoolean(args, 'batch')],
        ['group_by', stringArray(args, 'group_by')],
      ]),
    }),
  ),
  createTool(
    'openai_admin_usage_embeddings',
    'List OpenAI embeddings usage by time bucket for MSP spend analysis.',
    {
      start_time: { type: 'integer', minimum: 0, description: 'Start time as Unix seconds.' },
      end_time: { type: 'integer', minimum: 0, description: 'End time as Unix seconds.' },
      bucket_width: { type: 'string', enum: ['1m', '1h', '1d'], description: 'Usage time bucket width.' },
      limit: { type: 'integer', minimum: 1, maximum: 180, default: 100, description: 'Maximum time buckets to return.' },
      page: { type: 'integer', minimum: 0, default: 0, description: 'Zero-based page number.' },
      project_ids: { type: 'array', items: { type: 'string' }, description: 'Project IDs to filter by.' },
      user_ids: { type: 'array', items: { type: 'string' }, description: 'User IDs to filter by.' },
      api_key_ids: { type: 'array', items: { type: 'string' }, description: 'API key IDs to filter by.' },
      models: { type: 'array', items: { type: 'string' }, description: 'Models to filter by.' },
      group_by: { type: 'array', items: { type: 'string' }, description: 'Fields to group usage by, such as project_id, user_id, api_key_id, or model.' },
    },
    ['start_time'],
    async (args, credentials) => openAiAdminRequest(credentials, {
      path: '/organization/usage/embeddings',
      query: makeQuery(args, [
        ['start_time', requiredString(args, 'start_time')],
        ['end_time', optionalNumber(args, 'end_time', 0, 0, Number.MAX_SAFE_INTEGER)],
        ['bucket_width', optionalEnum(args, 'bucket_width', ['1m', '1h', '1d'])],
        ['limit', optionalNumber(args, 'limit', 100, 1, 180)],
        ['page', optionalNumber(args, 'page', 0, 0, Number.MAX_SAFE_INTEGER)],
        ['project_ids', stringArray(args, 'project_ids')],
        ['user_ids', stringArray(args, 'user_ids')],
        ['api_key_ids', stringArray(args, 'api_key_ids')],
        ['models', stringArray(args, 'models')],
        ['group_by', stringArray(args, 'group_by')],
      ]),
    }),
  ),
  createTool(
    'openai_admin_usage_moderations',
    'List OpenAI moderations usage by time bucket for MSP spend analysis.',
    {
      start_time: { type: 'integer', minimum: 0, description: 'Start time as Unix seconds.' },
      end_time: { type: 'integer', minimum: 0, description: 'End time as Unix seconds.' },
      bucket_width: { type: 'string', enum: ['1m', '1h', '1d'], description: 'Usage time bucket width.' },
      limit: { type: 'integer', minimum: 1, maximum: 180, default: 100, description: 'Maximum time buckets to return.' },
      page: { type: 'integer', minimum: 0, default: 0, description: 'Zero-based page number.' },
      project_ids: { type: 'array', items: { type: 'string' }, description: 'Project IDs to filter by.' },
      user_ids: { type: 'array', items: { type: 'string' }, description: 'User IDs to filter by.' },
      api_key_ids: { type: 'array', items: { type: 'string' }, description: 'API key IDs to filter by.' },
      models: { type: 'array', items: { type: 'string' }, description: 'Models to filter by.' },
      group_by: { type: 'array', items: { type: 'string' }, description: 'Fields to group usage by, such as project_id, user_id, api_key_id, or model.' },
    },
    ['start_time'],
    async (args, credentials) => openAiAdminRequest(credentials, {
      path: '/organization/usage/moderations',
      query: makeQuery(args, [
        ['start_time', requiredString(args, 'start_time')],
        ['end_time', optionalNumber(args, 'end_time', 0, 0, Number.MAX_SAFE_INTEGER)],
        ['bucket_width', optionalEnum(args, 'bucket_width', ['1m', '1h', '1d'])],
        ['limit', optionalNumber(args, 'limit', 100, 1, 180)],
        ['page', optionalNumber(args, 'page', 0, 0, Number.MAX_SAFE_INTEGER)],
        ['project_ids', stringArray(args, 'project_ids')],
        ['user_ids', stringArray(args, 'user_ids')],
        ['api_key_ids', stringArray(args, 'api_key_ids')],
        ['models', stringArray(args, 'models')],
        ['group_by', stringArray(args, 'group_by')],
      ]),
    }),
  ),
  createTool(
    'openai_admin_usage_images',
    'List OpenAI image generation usage by time bucket for MSP spend analysis.',
    {
      start_time: { type: 'integer', minimum: 0, description: 'Start time as Unix seconds.' },
      end_time: { type: 'integer', minimum: 0, description: 'End time as Unix seconds.' },
      bucket_width: { type: 'string', enum: ['1m', '1h', '1d'], description: 'Usage time bucket width.' },
      limit: { type: 'integer', minimum: 1, maximum: 180, default: 100, description: 'Maximum time buckets to return.' },
      page: { type: 'integer', minimum: 0, default: 0, description: 'Zero-based page number.' },
      project_ids: { type: 'array', items: { type: 'string' }, description: 'Project IDs to filter by.' },
      user_ids: { type: 'array', items: { type: 'string' }, description: 'User IDs to filter by.' },
      api_key_ids: { type: 'array', items: { type: 'string' }, description: 'API key IDs to filter by.' },
      models: { type: 'array', items: { type: 'string' }, description: 'Models to filter by.' },
      sizes: { type: 'array', items: { type: 'string' }, description: 'Image sizes to filter by.' },
      sources: { type: 'array', items: { type: 'string' }, description: 'Image sources to filter by, such as image.generation, image.edit, or image.variation.' },
      group_by: { type: 'array', items: { type: 'string' }, description: 'Fields to group usage by, such as project_id, user_id, api_key_id, model, size, or source.' },
    },
    ['start_time'],
    async (args, credentials) => openAiAdminRequest(credentials, {
      path: '/organization/usage/images',
      query: makeQuery(args, [
        ['start_time', requiredString(args, 'start_time')],
        ['end_time', optionalNumber(args, 'end_time', 0, 0, Number.MAX_SAFE_INTEGER)],
        ['bucket_width', optionalEnum(args, 'bucket_width', ['1m', '1h', '1d'])],
        ['limit', optionalNumber(args, 'limit', 100, 1, 180)],
        ['page', optionalNumber(args, 'page', 0, 0, Number.MAX_SAFE_INTEGER)],
        ['project_ids', stringArray(args, 'project_ids')],
        ['user_ids', stringArray(args, 'user_ids')],
        ['api_key_ids', stringArray(args, 'api_key_ids')],
        ['models', stringArray(args, 'models')],
        ['sizes', stringArray(args, 'sizes')],
        ['sources', stringArray(args, 'sources')],
        ['group_by', stringArray(args, 'group_by')],
      ]),
    }),
  ),
  createTool(
    'openai_admin_usage_audio_speeches',
    'List OpenAI text-to-speech usage by time bucket for MSP spend analysis.',
    {
      start_time: { type: 'integer', minimum: 0, description: 'Start time as Unix seconds.' },
      end_time: { type: 'integer', minimum: 0, description: 'End time as Unix seconds.' },
      bucket_width: { type: 'string', enum: ['1m', '1h', '1d'], description: 'Usage time bucket width.' },
      limit: { type: 'integer', minimum: 1, maximum: 180, default: 100, description: 'Maximum time buckets to return.' },
      page: { type: 'integer', minimum: 0, default: 0, description: 'Zero-based page number.' },
      project_ids: { type: 'array', items: { type: 'string' }, description: 'Project IDs to filter by.' },
      user_ids: { type: 'array', items: { type: 'string' }, description: 'User IDs to filter by.' },
      api_key_ids: { type: 'array', items: { type: 'string' }, description: 'API key IDs to filter by.' },
      models: { type: 'array', items: { type: 'string' }, description: 'Models to filter by.' },
      group_by: { type: 'array', items: { type: 'string' }, description: 'Fields to group usage by, such as project_id, user_id, api_key_id, or model.' },
    },
    ['start_time'],
    async (args, credentials) => openAiAdminRequest(credentials, {
      path: '/organization/usage/audio_speeches',
      query: makeQuery(args, [
        ['start_time', requiredString(args, 'start_time')],
        ['end_time', optionalNumber(args, 'end_time', 0, 0, Number.MAX_SAFE_INTEGER)],
        ['bucket_width', optionalEnum(args, 'bucket_width', ['1m', '1h', '1d'])],
        ['limit', optionalNumber(args, 'limit', 100, 1, 180)],
        ['page', optionalNumber(args, 'page', 0, 0, Number.MAX_SAFE_INTEGER)],
        ['project_ids', stringArray(args, 'project_ids')],
        ['user_ids', stringArray(args, 'user_ids')],
        ['api_key_ids', stringArray(args, 'api_key_ids')],
        ['models', stringArray(args, 'models')],
        ['group_by', stringArray(args, 'group_by')],
      ]),
    }),
  ),
  createTool(
    'openai_admin_usage_audio_transcriptions',
    'List OpenAI transcription usage by time bucket for MSP spend analysis.',
    {
      start_time: { type: 'integer', minimum: 0, description: 'Start time as Unix seconds.' },
      end_time: { type: 'integer', minimum: 0, description: 'End time as Unix seconds.' },
      bucket_width: { type: 'string', enum: ['1m', '1h', '1d'], description: 'Usage time bucket width.' },
      limit: { type: 'integer', minimum: 1, maximum: 180, default: 100, description: 'Maximum time buckets to return.' },
      page: { type: 'integer', minimum: 0, default: 0, description: 'Zero-based page number.' },
      project_ids: { type: 'array', items: { type: 'string' }, description: 'Project IDs to filter by.' },
      user_ids: { type: 'array', items: { type: 'string' }, description: 'User IDs to filter by.' },
      api_key_ids: { type: 'array', items: { type: 'string' }, description: 'API key IDs to filter by.' },
      models: { type: 'array', items: { type: 'string' }, description: 'Models to filter by.' },
      group_by: { type: 'array', items: { type: 'string' }, description: 'Fields to group usage by, such as project_id, user_id, api_key_id, or model.' },
    },
    ['start_time'],
    async (args, credentials) => openAiAdminRequest(credentials, {
      path: '/organization/usage/audio_transcriptions',
      query: makeQuery(args, [
        ['start_time', requiredString(args, 'start_time')],
        ['end_time', optionalNumber(args, 'end_time', 0, 0, Number.MAX_SAFE_INTEGER)],
        ['bucket_width', optionalEnum(args, 'bucket_width', ['1m', '1h', '1d'])],
        ['limit', optionalNumber(args, 'limit', 100, 1, 180)],
        ['page', optionalNumber(args, 'page', 0, 0, Number.MAX_SAFE_INTEGER)],
        ['project_ids', stringArray(args, 'project_ids')],
        ['user_ids', stringArray(args, 'user_ids')],
        ['api_key_ids', stringArray(args, 'api_key_ids')],
        ['models', stringArray(args, 'models')],
        ['group_by', stringArray(args, 'group_by')],
      ]),
    }),
  ),
  createTool(
    'openai_admin_usage_vector_stores',
    'List OpenAI vector store usage by time bucket for MSP spend analysis.',
    {
      start_time: { type: 'integer', minimum: 0, description: 'Start time as Unix seconds.' },
      end_time: { type: 'integer', minimum: 0, description: 'End time as Unix seconds.' },
      bucket_width: { type: 'string', enum: ['1m', '1h', '1d'], description: 'Usage time bucket width.' },
      limit: { type: 'integer', minimum: 1, maximum: 180, default: 100, description: 'Maximum time buckets to return.' },
      page: { type: 'integer', minimum: 0, default: 0, description: 'Zero-based page number.' },
      project_ids: { type: 'array', items: { type: 'string' }, description: 'Project IDs to filter by.' },
      group_by: { type: 'array', items: { type: 'string' }, description: 'Fields to group usage by, such as project_id.' },
    },
    ['start_time'],
    async (args, credentials) => openAiAdminRequest(credentials, {
      path: '/organization/usage/vector_stores',
      query: makeQuery(args, [
        ['start_time', requiredString(args, 'start_time')],
        ['end_time', optionalNumber(args, 'end_time', 0, 0, Number.MAX_SAFE_INTEGER)],
        ['bucket_width', optionalEnum(args, 'bucket_width', ['1m', '1h', '1d'])],
        ['limit', optionalNumber(args, 'limit', 100, 1, 180)],
        ['page', optionalNumber(args, 'page', 0, 0, Number.MAX_SAFE_INTEGER)],
        ['project_ids', stringArray(args, 'project_ids')],
        ['group_by', stringArray(args, 'group_by')],
      ]),
    }),
  ),
  createTool(
    'openai_admin_usage_code_interpreter_sessions',
    'List OpenAI code interpreter session usage by time bucket for MSP spend analysis.',
    {
      start_time: { type: 'integer', minimum: 0, description: 'Start time as Unix seconds.' },
      end_time: { type: 'integer', minimum: 0, description: 'End time as Unix seconds.' },
      bucket_width: { type: 'string', enum: ['1m', '1h', '1d'], description: 'Usage time bucket width.' },
      limit: { type: 'integer', minimum: 1, maximum: 180, default: 100, description: 'Maximum time buckets to return.' },
      page: { type: 'integer', minimum: 0, default: 0, description: 'Zero-based page number.' },
      project_ids: { type: 'array', items: { type: 'string' }, description: 'Project IDs to filter by.' },
      group_by: { type: 'array', items: { type: 'string' }, description: 'Fields to group usage by, such as project_id.' },
    },
    ['start_time'],
    async (args, credentials) => openAiAdminRequest(credentials, {
      path: '/organization/usage/code_interpreter_sessions',
      query: makeQuery(args, [
        ['start_time', requiredString(args, 'start_time')],
        ['end_time', optionalNumber(args, 'end_time', 0, 0, Number.MAX_SAFE_INTEGER)],
        ['bucket_width', optionalEnum(args, 'bucket_width', ['1m', '1h', '1d'])],
        ['limit', optionalNumber(args, 'limit', 100, 1, 180)],
        ['page', optionalNumber(args, 'page', 0, 0, Number.MAX_SAFE_INTEGER)],
        ['project_ids', stringArray(args, 'project_ids')],
        ['group_by', stringArray(args, 'group_by')],
      ]),
    }),
  ),
  createTool(
    'openai_admin_usage_file_search_calls',
    'List OpenAI file search call usage by time bucket for MSP spend analysis.',
    {
      start_time: { type: 'integer', minimum: 0, description: 'Start time as Unix seconds.' },
      end_time: { type: 'integer', minimum: 0, description: 'End time as Unix seconds.' },
      bucket_width: { type: 'string', enum: ['1m', '1h', '1d'], description: 'Usage time bucket width.' },
      limit: { type: 'integer', minimum: 1, maximum: 180, default: 100, description: 'Maximum time buckets to return.' },
      page: { type: 'integer', minimum: 0, default: 0, description: 'Zero-based page number.' },
      project_ids: { type: 'array', items: { type: 'string' }, description: 'Project IDs to filter by.' },
      user_ids: { type: 'array', items: { type: 'string' }, description: 'User IDs to filter by.' },
      api_key_ids: { type: 'array', items: { type: 'string' }, description: 'API key IDs to filter by.' },
      vector_store_ids: { type: 'array', items: { type: 'string' }, description: 'Vector store IDs to filter by.' },
      group_by: { type: 'array', items: { type: 'string' }, description: 'Fields to group usage by, such as project_id, user_id, api_key_id, or vector_store_id.' },
    },
    ['start_time'],
    async (args, credentials) => openAiAdminRequest(credentials, {
      path: '/organization/usage/file_search_calls',
      query: makeQuery(args, [
        ['start_time', requiredString(args, 'start_time')],
        ['end_time', optionalNumber(args, 'end_time', 0, 0, Number.MAX_SAFE_INTEGER)],
        ['bucket_width', optionalEnum(args, 'bucket_width', ['1m', '1h', '1d'])],
        ['limit', optionalNumber(args, 'limit', 100, 1, 180)],
        ['page', optionalNumber(args, 'page', 0, 0, Number.MAX_SAFE_INTEGER)],
        ['project_ids', stringArray(args, 'project_ids')],
        ['user_ids', stringArray(args, 'user_ids')],
        ['api_key_ids', stringArray(args, 'api_key_ids')],
        ['vector_store_ids', stringArray(args, 'vector_store_ids')],
        ['group_by', stringArray(args, 'group_by')],
      ]),
    }),
  ),
  createTool(
    'openai_admin_usage_web_search_calls',
    'List OpenAI web search call usage by time bucket for MSP spend analysis.',
    {
      start_time: { type: 'integer', minimum: 0, description: 'Start time as Unix seconds.' },
      end_time: { type: 'integer', minimum: 0, description: 'End time as Unix seconds.' },
      bucket_width: { type: 'string', enum: ['1m', '1h', '1d'], description: 'Usage time bucket width.' },
      limit: { type: 'integer', minimum: 1, maximum: 180, default: 100, description: 'Maximum time buckets to return.' },
      page: { type: 'integer', minimum: 0, default: 0, description: 'Zero-based page number.' },
      project_ids: { type: 'array', items: { type: 'string' }, description: 'Project IDs to filter by.' },
      user_ids: { type: 'array', items: { type: 'string' }, description: 'User IDs to filter by.' },
      api_key_ids: { type: 'array', items: { type: 'string' }, description: 'API key IDs to filter by.' },
      models: { type: 'array', items: { type: 'string' }, description: 'Models to filter by.' },
      context_levels: { type: 'array', items: { type: 'string' }, description: 'Context levels to filter by, such as low, medium, or high.' },
      group_by: { type: 'array', items: { type: 'string' }, description: 'Fields to group usage by, such as project_id, user_id, api_key_id, model, context_level, or api_source.' },
    },
    ['start_time'],
    async (args, credentials) => openAiAdminRequest(credentials, {
      path: '/organization/usage/web_search_calls',
      query: makeQuery(args, [
        ['start_time', requiredString(args, 'start_time')],
        ['end_time', optionalNumber(args, 'end_time', 0, 0, Number.MAX_SAFE_INTEGER)],
        ['bucket_width', optionalEnum(args, 'bucket_width', ['1m', '1h', '1d'])],
        ['limit', optionalNumber(args, 'limit', 100, 1, 180)],
        ['page', optionalNumber(args, 'page', 0, 0, Number.MAX_SAFE_INTEGER)],
        ['project_ids', stringArray(args, 'project_ids')],
        ['user_ids', stringArray(args, 'user_ids')],
        ['api_key_ids', stringArray(args, 'api_key_ids')],
        ['models', stringArray(args, 'models')],
        ['context_levels', stringArray(args, 'context_levels')],
        ['group_by', stringArray(args, 'group_by')],
      ]),
    }),
  ),
  createTool(
    'openai_admin_costs',
    'List OpenAI daily costs by time bucket for MSP spend analysis.',
    {
      start_time: { type: 'integer', minimum: 0, description: 'Start time as Unix seconds.' },
      end_time: { type: 'integer', minimum: 0, description: 'End time as Unix seconds.' },
      bucket_width: { type: 'string', enum: ['1d'], description: 'Only daily buckets are supported.' },
      limit: { type: 'integer', minimum: 1, maximum: 180, default: 7, description: 'Maximum daily cost buckets to return.' },
      page: { type: 'integer', minimum: 0, default: 0, description: 'Zero-based page number.' },
      project_ids: { type: 'array', items: { type: 'string' }, description: 'Project IDs to filter by.' },
      api_key_ids: { type: 'array', items: { type: 'string' }, description: 'API key IDs to filter by.' },
      line_items: { type: 'array', items: { type: 'string' }, description: 'Line items to filter by.' },
      group_by: { type: 'array', items: { type: 'string' }, description: 'Fields to group costs by, such as project_id, user_id, line_item, api_key_id, or api_source.' },
    },
    ['start_time'],
    async (args, credentials) => openAiAdminRequest(credentials, {
      path: '/organization/costs',
      query: makeQuery(args, [
        ['start_time', requiredString(args, 'start_time')],
        ['end_time', optionalNumber(args, 'end_time', 0, 0, Number.MAX_SAFE_INTEGER)],
        ['bucket_width', optionalEnum(args, 'bucket_width', ['1d'])],
        ['limit', optionalNumber(args, 'limit', 7, 1, 180)],
        ['page', optionalNumber(args, 'page', 0, 0, Number.MAX_SAFE_INTEGER)],
        ['project_ids', stringArray(args, 'project_ids')],
        ['api_key_ids', stringArray(args, 'api_key_ids')],
        ['line_items', stringArray(args, 'line_items')],
        ['group_by', stringArray(args, 'group_by')],
      ]),
    }),
  ),
];

export const openAiAdminToolCount = OPENAI_ADMIN_TOOLS.length;
