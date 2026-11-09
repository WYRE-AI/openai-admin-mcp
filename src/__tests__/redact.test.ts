import { describe, expect, it } from 'vitest';
import { maxUpstreamBytes } from '../config.js';
import { redactText, redactValue, REDACTED, renderSafe } from '../redact.js';
import { FAKE_ADMIN_KEY } from './helpers.js';

const FULL_KEY = 'sk-admin-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA-BBBBBBAA';
const FULL_PROJECT_KEY = 'sk-proj-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA_BBBBBBAA';

describe('redaction', () => {
  it('removes known secrets and anything shaped like a full OpenAI key', () => {
    expect(redactText(`a ${FAKE_ADMIN_KEY} b`, [FAKE_ADMIN_KEY])).toBe(`a ${REDACTED} b`);
    expect(redactText(`key: ${FULL_KEY}`)).toBe(`key: ${REDACTED}`);
    expect(redactText(`key: ${FULL_PROJECT_KEY}`)).toBe(`key: ${REDACTED}`);
    expect(redactText('Authorization: Bearer abc.def-ghi')).toBe(`Authorization: ${REDACTED}`);
  });

  it('does not eat ordinary words that merely contain "sk-"', () => {
    const text = 'task-force, disk-usage, risk-review, gpt-4o-mini-2024-07-18';
    expect(redactText(text)).toBe(text);
  });

  it('keeps vendor key hints and ID fields (inventory data, not secrets)', () => {
    const body = {
      object: 'organization.project.api_key',
      id: 'key_abc',
      redacted_value: 'sk-abc...def',
      api_key_id: 'key_abc',
      api_key_ids: ['key_abc'],
      key_id: 'key_abc',
      owner: { type: 'user', user: { id: 'user-1', email: 'a@example.com' } },
      results: [{ object: 'organization.usage.completions.result', input_tokens: 1234, api_key_id: 'key_abc', token_count: 9 }],
    };
    expect(JSON.parse(renderSafe(body, 10_000))).toEqual(body);
  });

  it('redacts string values under credential-named keys', () => {
    expect(redactValue({ authorization: 'Bearer y', api_key: 'z', 'x-openai-admin-key': 'k', nested: [{ password: 'p' }] })).toEqual({
      authorization: REDACTED,
      api_key: REDACTED,
      'x-openai-admin-key': REDACTED,
      nested: [{ password: REDACTED }],
    });
  });

  it('serializes tool output compactly (no pretty-print whitespace counted against the cap)', () => {
    expect(renderSafe({ data: [{ id: 'a' }], has_more: false }, 10_000)).toBe('{"data":[{"id":"a"}],"has_more":false}');
  });

  it('caps upstream bodies at 4 MiB by default', () => {
    delete process.env.OPENAI_ADMIN_MAX_UPSTREAM_BYTES;
    expect(maxUpstreamBytes()).toBe(4 * 1024 * 1024);
  });

  it('redacts before truncating so a key cannot survive as a prefix', () => {
    const out = renderSafe(`${'x'.repeat(10)} ${FULL_KEY}`, 30);
    expect(out).not.toContain('sk-admin-AAAA');
  });

  it('does not redact names that merely contain "sk-" followed by a long slug', () => {
    for (const text of [
      '{"name":"helpdesk-automation-production"}',
      'project helpdesk-automation-production-eastus2',
      'service account desk-integration_service_account_01',
      'risk-assessment-pipeline-nightly-batch',
    ]) {
      expect(redactText(text), text).toBe(text);
    }
  });

  it.each([
    [`key ${FULL_KEY}`, `key ${REDACTED}`],
    [`"${FULL_KEY}"`, `"${REDACTED}"`],
    [`'${FULL_KEY}'`, `'${REDACTED}'`],
    [`token=${FULL_KEY}`, `token=${REDACTED}`],
    [`token:${FULL_KEY}`, `token:${REDACTED}`],
    [`(${FULL_PROJECT_KEY})`, `(${REDACTED})`],
    [FULL_KEY, REDACTED],
    [`line1\n${FULL_KEY}`, `line1\n${REDACTED}`],
  ])('still redacts a key-shaped value after a non-word boundary: %j', (input, expected) => {
    expect(redactText(input)).toBe(expected);
  });

  it('removes the exact in-use key even when it is glued to other text', () => {
    expect(redactText(`abc${FAKE_ADMIN_KEY}xyz`, [FAKE_ADMIN_KEY])).toBe(`abc${REDACTED}xyz`);
  });
});

describe('structural truncation of list/page output', () => {
  const user = (i: number) => ({ object: 'organization.user', id: `user-${String(i).padStart(4, '0')}`, email: `person${i}@example.com`, name: 'x'.repeat(40) });

  it('leaves small pages unchanged', () => {
    const body = { object: 'list', data: [user(1), user(2)], first_id: 'user-0001', last_id: 'user-0002', has_more: true };
    expect(JSON.parse(renderSafe(body, 10_000))).toEqual(body);
  });

  it('shrinks data instead of cutting the string, so list cursors after data survive', () => {
    const data = Array.from({ length: 200 }, (_, i) => user(i));
    const body = { object: 'list', data, first_id: 'user-0000', last_id: 'user-0199', has_more: true };
    const out = renderSafe(body, 5_000);
    expect(out.length).toBeLessThanOrEqual(5_000);
    const parsed = JSON.parse(out);
    expect(parsed).toMatchObject({ object: 'list', first_id: 'user-0000', last_id: 'user-0199', has_more: true, truncated: true, total_items_in_page: 200 });
    expect(parsed.returned_items).toBeGreaterThan(0);
    expect(parsed.returned_items).toBeLessThan(200);
    expect(parsed.data).toEqual(data.slice(0, parsed.returned_items));
    expect(parsed.truncation_hint).toMatch(/smaller limit/);
  });

  it('keeps next_page on a usage/cost page', () => {
    const bucket = (i: number) => ({ object: 'bucket', start_time: i, end_time: i + 1, results: [{ object: 'organization.costs.result', amount: { value: i, currency: 'usd' }, line_item: 'y'.repeat(80) }] });
    const body = { object: 'page', data: Array.from({ length: 180 }, (_, i) => bucket(i)), has_more: true, next_page: 'page_AAAAAGdGxdEiJdKOAAAAAGcqsYA=' };
    const parsed = JSON.parse(renderSafe(body, 4_000));
    expect(parsed).toMatchObject({ has_more: true, next_page: 'page_AAAAAGdGxdEiJdKOAAAAAGcqsYA=', truncated: true, total_items_in_page: 180 });
    expect(parsed.data).toHaveLength(parsed.returned_items);
  });

  it('measures after redaction (a page that fits once keys are redacted is not truncated)', () => {
    const data = Array.from({ length: 20 }, (_, i) => ({ id: `k${i}`, note: FULL_KEY }));
    const body = { object: 'list', data, has_more: false };
    const raw = JSON.stringify(body).length;
    const out = renderSafe(body, raw - 200);
    const parsed = JSON.parse(out);
    expect(parsed.truncated).toBeUndefined();
    expect(parsed.data).toHaveLength(20);
    expect(out).not.toContain(FULL_KEY);
  });

  it('falls back to string truncation only when even an empty data array does not fit', () => {
    const body = { object: 'list', data: [user(1)], note: 'z'.repeat(5_000), has_more: true };
    const out = renderSafe(body, 1_000);
    expect(out).toMatch(/\[truncated: \d+ more characters omitted/);
  });
});
