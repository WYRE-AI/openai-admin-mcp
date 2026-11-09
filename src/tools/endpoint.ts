/**
 * Builds a read-only tool from a declarative description of one Admin API
 * endpoint, so every tool validates, encodes, and sends parameters the same
 * way:
 * - each `{name}` in the path is a required ID, validated and percent-encoded;
 * - array params go on the wire in bracket form (`group_by[]=a&group_by[]=b`);
 * - `wire` renames a param on the wire (`effective_at_gte` -> `effective_at[gte]`);
 * - integers above `maximum` are capped to the vendor maximum, which may
 *   depend on another argument (`capBy`, e.g. usage `limit` per `bucket_width`);
 * - nothing the caller did not set is sent (no invented defaults).
 */
import type { Tool, ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import { adminGet, type QueryValue } from '../client.js';
import { ArgumentError } from '../types.js';
import { pathSegment } from '../validate.js';
import type { ToolArgs, ToolDef } from './types.js';

export const READ_ONLY: ToolAnnotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };

type Common = { description: string; required?: boolean; wire?: string };

/** A maximum chosen by another argument's value, e.g. usage `limit` per `bucket_width`. */
export interface CapBy {
  param: string;
  /** Value assumed when the caller omits `param` (the vendor default). */
  default: string;
  caps: Record<string, number>;
}

export type Param =
  | (Common & { type: 'string'; enum?: readonly string[] })
  | (Common & { type: 'integer'; minimum: number; maximum?: number; capBy?: CapBy })
  | (Common & { type: 'boolean' })
  | (Common & { type: 'array'; enum?: readonly string[] });

export interface Endpoint {
  name: string;
  description: string;
  /** Path under /v1, e.g. `/organization/users/{user_id}`. */
  path: string;
  /** Description for each `{placeholder}` in `path`. */
  pathParams?: Record<string, string>;
  query?: Record<string, Param>;
}

const MAX_STRING = 1000;
const MAX_ARRAY_ITEMS = 100;

function schemaFor(p: Param): Record<string, object | string | number> {
  switch (p.type) {
    case 'string':
      return { type: 'string', description: p.description, ...(p.enum ? { enum: [...p.enum] } : { maxLength: MAX_STRING }) };
    case 'integer': {
      const maximum = p.capBy ? Math.max(...Object.values(p.capBy.caps)) : p.maximum;
      return { type: 'integer', description: p.description, minimum: p.minimum, ...(maximum !== undefined ? { maximum } : {}) };
    }
    case 'boolean':
      return { type: 'boolean', description: p.description };
    case 'array':
      return {
        type: 'array',
        description: p.description,
        maxItems: MAX_ARRAY_ITEMS,
        items: p.enum ? { type: 'string', enum: [...p.enum] } : { type: 'string', maxLength: MAX_STRING },
      };
  }
}

function checkString(value: unknown, key: string, allowed?: readonly string[]): string {
  if (typeof value !== 'string' || value.trim() === '') throw new ArgumentError(`"${key}" must be a non-empty string.`);
  const s = value.trim();
  if (s.length > MAX_STRING) throw new ArgumentError(`"${key}" is too long (max ${MAX_STRING}).`);
  if (allowed && !allowed.includes(s)) throw new ArgumentError(`"${key}" must be one of: ${allowed.join(', ')}.`);
  return s;
}

/** The cap for an integer param: fixed, or looked up from the argument named by capBy (validated separately). */
function maximumFor(p: Param & { type: 'integer' }, args: ToolArgs): number | undefined {
  if (!p.capBy) return p.maximum;
  const chosen = typeof args[p.capBy.param] === 'string' ? (args[p.capBy.param] as string).trim() : p.capBy.default;
  return p.capBy.caps[chosen] ?? p.capBy.caps[p.capBy.default];
}

function queryValue(key: string, p: Param, value: unknown, args: ToolArgs): QueryValue | undefined {
  switch (p.type) {
    case 'string':
      return checkString(value, key, p.enum);
    case 'integer': {
      const n = typeof value === 'string' && /^\s*-?\d+\s*$/.test(value) ? Number(value) : value;
      if (typeof n !== 'number' || !Number.isSafeInteger(n)) throw new ArgumentError(`"${key}" must be an integer.`);
      if (n < p.minimum) throw new ArgumentError(`"${key}" must be at least ${p.minimum}.`);
      const maximum = maximumFor(p, args);
      return maximum !== undefined ? Math.min(n, maximum) : n;
    }
    case 'boolean':
      if (typeof value !== 'boolean') throw new ArgumentError(`"${key}" must be true or false.`);
      return value;
    case 'array': {
      if (!Array.isArray(value)) throw new ArgumentError(`"${key}" must be an array of strings.`);
      if (value.length > MAX_ARRAY_ITEMS) throw new ArgumentError(`"${key}" accepts at most ${MAX_ARRAY_ITEMS} values.`);
      const items = value.map((item, i) => checkString(item, `${key}[${i}]`, p.enum));
      return items.length > 0 ? items : undefined;
    }
  }
}

function wireName(key: string, p: Param): string {
  if (p.wire) return p.wire;
  return p.type === 'array' ? `${key}[]` : key;
}

export function endpointTool(spec: Endpoint): ToolDef {
  const pathParams = spec.pathParams ?? {};
  const placeholders = [...spec.path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
  if (placeholders.join() !== Object.keys(pathParams).join()) {
    throw new Error(`${spec.name}: pathParams must match the placeholders in ${spec.path}.`);
  }
  const query = spec.query ?? {};

  const properties: Record<string, object> = {};
  for (const [key, description] of Object.entries(pathParams)) properties[key] = { type: 'string', minLength: 1, maxLength: 256, description };
  for (const [key, p] of Object.entries(query)) properties[key] = schemaFor(p);
  const required = [...placeholders, ...Object.entries(query).filter(([, p]) => p.required).map(([key]) => key)];

  const tool: Tool = {
    name: spec.name,
    description: spec.description,
    inputSchema: { type: 'object', properties, ...(required.length ? { required } : {}), additionalProperties: false },
    annotations: READ_ONLY,
  };

  return {
    tier: 'read',
    tool,
    handler: (args: ToolArgs, creds) => {
      const path = spec.path.replace(/\{(\w+)\}/g, (_match, key: string) => pathSegment(args[key], key));
      const params: Record<string, QueryValue | undefined> = {};
      for (const [key, p] of Object.entries(query)) {
        const value = args[key];
        if (value === undefined || value === null) {
          if (p.required) throw new ArgumentError(`"${key}" is required.`);
          continue;
        }
        params[wireName(key, p)] = queryValue(key, p, value, args);
      }
      return adminGet(creds, { path, query: params });
    },
  };
}
