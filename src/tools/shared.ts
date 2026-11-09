import type { Tool, ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import type { ToolDef } from './types.js';

export const READ_ONLY: ToolAnnotations = { readOnlyHint: true, openWorldHint: true };

export function createTool(
  name: string,
  description: string,
  properties: Record<string, unknown>,
  required: readonly string[] = [],
  handler: ToolDef['handler'],
): ToolDef {
  const schema = {
    type: 'object',
    properties,
    required: required.length ? required : undefined,
    additionalProperties: false,
  };
  const tool = {
    name,
    description,
    inputSchema: schema,
    annotations: READ_ONLY,
  } as const;
  return { tier: 'read', tool: tool as Tool, handler };
}
