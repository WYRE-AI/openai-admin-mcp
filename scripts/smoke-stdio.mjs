#!/usr/bin/env node
// Spawns the built stdio server (dist/index.js) and checks the tool surface
// plus key handling. Makes no network call: the upstream host is fixed, so
// the only tool call made here is one the server must refuse before any
// request (a project key, which is not an Admin key). Upstream round-trips
// are covered by the mocked tests in src/__tests__.
// Usage: npm run build && npm run smoke
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const PROJECT_KEY = 'sk-proj-smoke-project-key-not-admin-0000';

const EXPECTED = [
  'openai_admin_admin_api_key_get',
  'openai_admin_admin_api_keys_list',
  'openai_admin_audit_logs_list',
  'openai_admin_certificate_get',
  'openai_admin_certificates_list',
  'openai_admin_costs',
  'openai_admin_invite_get',
  'openai_admin_invites_list',
  'openai_admin_project_api_key_get',
  'openai_admin_project_api_keys_list',
  'openai_admin_project_certificates_list',
  'openai_admin_project_get',
  'openai_admin_project_rate_limits_list',
  'openai_admin_project_service_account_get',
  'openai_admin_project_service_accounts_list',
  'openai_admin_project_user_get',
  'openai_admin_project_users_list',
  'openai_admin_projects_list',
  'openai_admin_usage_audio_speeches',
  'openai_admin_usage_audio_transcriptions',
  'openai_admin_usage_code_interpreter_sessions',
  'openai_admin_usage_completions',
  'openai_admin_usage_embeddings',
  'openai_admin_usage_file_search_calls',
  'openai_admin_usage_images',
  'openai_admin_usage_moderations',
  'openai_admin_usage_vector_stores',
  'openai_admin_usage_web_search_calls',
  'openai_admin_user_get',
  'openai_admin_users_list',
];

function fail(message) {
  console.error(`smoke-stdio: FAIL - ${message}`);
  process.exitCode = 1;
}

const transport = new StdioClientTransport({
  command: process.execPath,
  args: ['dist/index.js'],
  env: { PATH: process.env.PATH ?? '', LOG_LEVEL: 'error', OPENAI_ADMIN_KEY: PROJECT_KEY },
});
const client = new Client({ name: 'smoke', version: '0.0.0' });

try {
  await client.connect(transport);
  const { tools } = await client.listTools();
  const names = tools.map((t) => t.name).sort();
  if (tools.length !== 30) fail(`expected 30 tools, got ${tools.length}`);
  if (JSON.stringify(names) !== JSON.stringify(EXPECTED)) fail(`tool names differ: ${names.join(', ')}`);
  if (!tools.every((t) => t.annotations?.readOnlyHint === true && t.annotations?.destructiveHint === false)) fail('a tool is not annotated read-only');

  const refused = await client.callTool({ name: 'openai_admin_users_list', arguments: {} });
  const text = refused.content?.[0]?.text ?? '';
  if (!refused.isError || !/not an OpenAI Admin key/.test(text)) fail(`project key was not refused: ${text.slice(0, 200)}`);
  if (text.includes(PROJECT_KEY)) fail('key leaked into tool output');

  const unknown = await client.callTool({ name: 'openai_admin_users_delete', arguments: {} });
  if (!unknown.isError) fail('unknown tool did not error');

  if (!process.exitCode) console.log(`smoke-stdio: OK (${tools.length} read-only tools; project key refused without a network call)`);
} catch (err) {
  fail(err instanceof Error ? err.message : String(err));
} finally {
  await client.close().catch(() => {});
}
