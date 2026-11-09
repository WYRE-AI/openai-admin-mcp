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
    const text = 'task-runner-for-the-nightly-batch and disk-usage-report-for-project-alpha';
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
    const out = renderSafe(`${'x'.repeat(10)}${FULL_KEY}`, 30);
    expect(out).not.toContain('sk-admin-AAAA');
  });
});
