import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { MissingCredentialsError, OpenAiAdminApiError, OpenAiAdminAuthError, OpenAiAdminNotFoundError, OpenAiAdminPermissionError, OpenAiAdminRateLimitError, ArgumentError, InvalidAdminKeyError } from '../types.js';
import { resolveCredentials, formatOpenAiAdminError } from '../client.js';
import { ALL_TIERS, maxResponseChars, parseToolTiers, type ToolTier } from '../config.js';
import { redactText, truncate } from '../redact.js';
import { logger } from '../utils/logger.js';
import { OPENAI_ADMIN_TOOLS } from './openai-admin.js';
import type { OpenAiAdminCredentials } from '../types.js';
import type { CallToolResult as CallToolResultType, ToolArgs, ToolDef } from './types.js';

export const ALL_TOOL_DEFS: readonly ToolDef[] = OPENAI_ADMIN_TOOLS;

export interface Toolset {
  tiers: ReadonlySet<ToolTier>;
  tools: Tool[];
  dispatch: (name: string, args: unknown, signal?: AbortSignal) => Promise<CallToolResultType>;
}

function errorResult(message: string): CallToolResultType {
  return { content: [{ type: 'text', text: `Error: ${message}` }], isError: true };
}

export function pickDeclaredArgs(tool: Tool, args: unknown): ToolArgs {
  const declared = Object.keys(tool.inputSchema.properties ?? {});
  const source = args && typeof args === 'object' && !Array.isArray(args) ? (args as ToolArgs) : {};
  const out: ToolArgs = {};
  for (const key of declared) {
    if (Object.prototype.hasOwnProperty.call(source, key)) out[key] = source[key];
  }
  return out;
}

function describeError(error: unknown, credentials: ReturnType<typeof resolveCredentials>): string {
  const formatted = formatOpenAiAdminError(error, credentials);
  if (error instanceof OpenAiAdminRateLimitError) return error.message;
  if (error instanceof ArgumentError || error instanceof MissingCredentialsError || error instanceof InvalidAdminKeyError) return error.message;
  if (error instanceof OpenAiAdminAuthError || error instanceof OpenAiAdminPermissionError || error instanceof OpenAiAdminApiError) {
    return formatted;
  }
  if (error instanceof OpenAiAdminNotFoundError) return error.message;
  const message = redactText(formatted, [credentials.adminKey]);
  return truncate(message, 4000);
}

export function buildToolset(tiers: ReadonlySet<ToolTier>): Toolset {
  const enabled = ALL_TOOL_DEFS.filter((definition) => tiers.has(definition.tier));
  const byName = new Map(enabled.map((definition) => [definition.tool.name, definition]));
  const tools = enabled.map((definition) => definition.tool);

  async function dispatch(name: string, rawArgs: unknown, _signal?: AbortSignal): Promise<CallToolResultType> {
    const definition = byName.get(name);
    if (!definition || !tiers.has(definition.tier)) return errorResult(`Unknown tool: ${name}`);

    const started = Date.now();
    let credentials: OpenAiAdminCredentials | undefined;
    try {
      credentials = resolveCredentials();
      const args = pickDeclaredArgs(definition.tool, rawArgs);
      const value = await definition.handler(args, credentials);
      logger.info('Tool call succeeded', { tool: name, tier: definition.tier, ms: Date.now() - started });
      const rendered = redactText(
        typeof value === 'string' ? value : JSON.stringify(value, null, 2) ?? 'null',
        [credentials.adminKey],
      );
      const text = truncate(rendered, maxResponseChars());
      return { content: [{ type: 'text', text }], isError: false };
    } catch (error) {
      const message = describeError(error, credentials ?? { adminKey: '' });
      logger.warn('Tool call failed', {
        tool: name,
        tier: definition.tier,
        ms: Date.now() - started,
        errorType: error instanceof Error ? error.constructor.name : typeof error,
      });
      return errorResult(message);
    }
  }

  return { tiers, tools, dispatch };
}

let defaultToolset: Toolset | undefined;
const toolsetCache = new Map<string, Toolset>();

export function getDefaultToolset(): Toolset {
  defaultToolset ??= buildToolset(parseToolTiers(process.env.OPENAI_ADMIN_TOOL_TIERS));
  return defaultToolset;
}

export function toolsetForTiers(requested: ReadonlySet<ToolTier>): Toolset {
  const base = getDefaultToolset();
  const tiers = ALL_TIERS.filter((tier) => base.tiers.has(tier) && requested.has(tier));
  if (tiers.length === base.tiers.size) return base;
  const key = tiers.join(',');
  let toolset = toolsetCache.get(key);
  if (!toolset) {
    toolset = buildToolset(new Set(tiers));
    toolsetCache.set(key, toolset);
  }
  return toolset;
}

/** Test-only. */
export function resetToolsets(): void {
  defaultToolset = undefined;
  toolsetCache.clear();
}
