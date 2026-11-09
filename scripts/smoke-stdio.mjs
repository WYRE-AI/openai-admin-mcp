#!/usr/bin/env node
// No-network smoke check for the built OpenAI Admin MCP server.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const expectedTools = [
  'openai_admin_users_list',
  'openai_admin_users_get',
  'openai_admin_invites_list',
  'openai_admin_invites_get',
  'openai_admin_projects_list',
  'openai_admin_projects_get',
  'openai_admin_projects_users_list',
  'openai_admin_projects_users_get',
  'openai_admin_projects_service_accounts_list',
  'openai_admin_projects_service_accounts_get',
  'openai_admin_projects_api_keys_list',
  'openai_admin_projects_api_keys_get',
  'openai_admin_projects_rate_limits',
  'openai_admin_admin_api_keys_list',
  'openai_admin_admin_api_keys_get',
  'openai_admin_audit_logs_list',
  'openai_admin_certificates_list',
  'openai_admin_certificates_get',
  'openai_admin_projects_certificates_list',
  'openai_admin_usage_completions',
  'openai_admin_usage_embeddings',
  'openai_admin_usage_moderations',
  'openai_admin_usage_images',
  'openai_admin_usage_audio_speeches',
  'openai_admin_usage_audio_transcriptions',
  'openai_admin_usage_vector_stores',
  'openai_admin_usage_code_interpreter_sessions',
  'openai_admin_usage_file_search_calls',
  'openai_admin_usage_web_search_calls',
  'openai_admin_costs',
];

function fail(message) {
  console.error(`smoke-stdio: FAIL - ${message}`);
  process.exitCode = 1;
}

const transport = new StdioClientTransport({
  command: process.execPath,
  args: ['dist/index.js'],
  env: {
    PATH: process.env.PATH ?? '',
    LOG_LEVEL: 'error',
  },
});
const client = new Client({ name: 'smoke', version: '0.0.0' });

try {
  await client.connect(transport);
  const { tools } = await client.listTools();
  const names = tools.map((tool) => tool.name);
  if (tools.length !== expectedTools.length) fail(`expected ${expectedTools.length} tools, got ${tools.length}`);
  const sortedNames = [...names].sort();
  if (JSON.stringify(sortedNames) !== JSON.stringify([...expectedTools].sort())) fail('exposed tool names or order are unexpected');
  if (!tools.every((tool) => tool.annotations?.readOnlyHint === true)) fail('not every exposed tool is marked read-only');
  if (process.exitCode) throw new Error('tool smoke assertions failed');
  console.log(`smoke-stdio: OK (${tools.length} tools, no network)`);
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
} finally {
  await client.close().catch(() => {});
}
