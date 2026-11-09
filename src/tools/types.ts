import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import type { ToolTier } from '../config.js';
import type { OpenAiAdminCredentials } from '../types.js';

export type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';

export type ToolArgs = Record<string, unknown>;

export interface ToolDef {
  tier: ToolTier;
  tool: Tool;
  handler: (args: ToolArgs, credentials: OpenAiAdminCredentials) => Promise<unknown>;
}
