import { describe, expect, it } from 'vitest';
import { DEFAULT_TIERS, narrowTiers, parseToolTiers } from '../config.js';
import { ALL_TOOL_DEFS, buildToolset, pickDeclaredArgs } from '../tools/index.js';
import { textOf } from './helpers.js';

const tool = (name: string) => ALL_TOOL_DEFS.find((d) => d.tool.name === name)!.tool;

describe('tool tiers', () => {
  it('exposes exactly 30 tools, all read tier, all read-only annotated', () => {
    expect(ALL_TOOL_DEFS).toHaveLength(30);
    for (const d of ALL_TOOL_DEFS) {
      expect(d.tier, d.tool.name).toBe('read');
      expect(d.tool.annotations, d.tool.name).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    }
  });

  it('names are unique and follow openai_admin_<area>_<action>', () => {
    const names = ALL_TOOL_DEFS.map((d) => d.tool.name);
    expect(new Set(names).size).toBe(names.length);
    for (const n of names) {
      expect(n).toMatch(/^openai_admin_[a-z_]+$/);
      // A collection read ends in _list, a single-object read in _get, and the report tools are usage_<kind> or costs.
      expect(n, n).toMatch(/_list$|_get$|^openai_admin_usage_[a-z_]+$|^openai_admin_costs$/);
    }
    // Single-object reads use the singular noun (user_get, project_api_key_get), never the plural.
    for (const n of names.filter((x) => x.endsWith('_get'))) expect(n, n).not.toMatch(/s_get$/);
  });

  it('defaults to read', () => {
    expect([...DEFAULT_TIERS]).toEqual(['read']);
    expect([...parseToolTiers(undefined)]).toEqual(['read']);
    expect([...parseToolTiers('  ')]).toEqual(['read']);
    expect(buildToolset(parseToolTiers(undefined)).tools).toHaveLength(30);
  });

  it('rejects unknown tier names loudly (read is the only tier)', () => {
    expect(() => parseToolTiers('read,write')).toThrow(/Invalid OPENAI_ADMIN_TOOL_TIERS/);
    expect(() => parseToolTiers('admin')).toThrow(/Invalid OPENAI_ADMIN_TOOL_TIERS/);
  });

  it('the tier header can only narrow; empty narrows to nothing', () => {
    const configured = parseToolTiers('read');
    expect([...narrowTiers(configured, undefined)]).toEqual(['read']);
    expect([...narrowTiers(configured, 'read,admin')]).toEqual(['read']);
    expect([...narrowTiers(configured, '')]).toEqual([]);
    expect([...narrowTiers(configured, 'write')]).toEqual([]);
    expect(buildToolset(narrowTiers(configured, '')).tools).toEqual([]);
  });

  it('a tool outside the enabled tiers is indistinguishable from an unknown one', async () => {
    const res = await buildToolset(new Set()).dispatch('openai_admin_users_list', {});
    expect(res.isError).toBe(true);
    expect(textOf(res)).toBe('Error: Unknown tool: openai_admin_users_list');
  });

  it('API key tools state that only metadata/hints are returned, never secrets', () => {
    for (const name of ['openai_admin_project_api_keys_list', 'openai_admin_project_api_key_get', 'openai_admin_admin_api_keys_list', 'openai_admin_admin_api_key_get']) {
      expect(tool(name).description, name).toMatch(/never/i);
      expect(tool(name).description, name).toMatch(/secret/i);
    }
  });

  it('usage and cost tools say times are Unix seconds', () => {
    for (const d of ALL_TOOL_DEFS.filter((x) => /_usage_|_costs$/.test(x.tool.name))) {
      expect(JSON.stringify(d.tool.inputSchema.properties), d.tool.name).toMatch(/Unix seconds/);
    }
  });
});

describe('argument forwarding', () => {
  it('drops undeclared arguments before the handler runs', () => {
    expect(pickDeclaredArgs(tool('openai_admin_user_get'), { user_id: 'user-1', baseUrl: 'https://evil.example.net', extra: 2 })).toEqual({ user_id: 'user-1' });
    expect(pickDeclaredArgs(tool('openai_admin_user_get'), ['nope'])).toEqual({});
  });
});
