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

describe('sk- and Bearer scanners match the regexes they replace', () => {
  // The original patterns, used here only as an oracle on short inputs.
  const oracle = (text: string) =>
    text.replace(/(?<![A-Za-z0-9_-])sk-[A-Za-z0-9_-]{20,}/g, REDACTED).replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, REDACTED);

  it('treats exactly the characters \\s matches as whitespace after "Bearer"', () => {
    for (let c = 0; c < 0x10000; c++) {
      const text = `x Bearer${String.fromCharCode(c)}tok`;
      expect(redactText(text), `U+${c.toString(16)}`).toBe(oracle(text));
    }
  });

  it('agrees with the original regexes on random text', () => {
    // No "J" in the alphabet, so the JWT pass never fires and the output must match the oracle exactly.
    const parts = ['sk-', 'sk', 's', 'k', '-', '_', 'a', 'Z', '9', 'x'.repeat(19), ' ', '\t', '\n', ' ', '　', 'Bearer', 'bEaReR',
      'B', '=', '.', '~', '+', '/', ':', '"', 'é', 'K', 'ſ'];
    let seed = 42;
    const rand = (n: number) => (seed = (seed * 48_271) % 2_147_483_647) % n; // deterministic (MINSTD)
    for (let i = 0; i < 20_000; i++) {
      let text = '';
      for (let len = rand(40); len > 0; len--) text += parts[rand(parts.length)];
      expect(redactText(text), JSON.stringify(text)).toBe(oracle(text));
    }
  });
});

describe('JWT-shaped token redaction', () => {
  // A well-known sample token (jwt.io), not a credential.
  const JWT = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c';
  const JWT2 = 'eyJhbGciOiJSUzI1NiJ9.eyJpc3MiOiJodHRwczovL2V4YW1wbGUifQ.c2lnbmF0dXJlLXR3by0tLS0tLS0tLS0tLQ';
  const pieces = (jwt: string) => jwt.split('.');

  it.each([
    [`id_token: ${JWT} end`, `id_token: ${REDACTED} end`],
    [`"${JWT}"`, `"${REDACTED}"`],
    [`${JWT} ${JWT2}`, `${REDACTED} ${REDACTED}`],
    [`${JWT},${JWT2}`, `${REDACTED},${REDACTED}`],
    // A JWT payload also starts with "eyJ", so dot-joined tokens overlap and merge into one redaction.
    [`${JWT}.${JWT2}`, REDACTED],
    [`abc${JWT} x`, `abc${REDACTED} x`],
  ])('redacts real JWTs: %j', (input, expected) => {
    expect(redactText(input)).toBe(expected);
  });

  it('fully redacts a JWT glued straight onto the end of another one', () => {
    const out = redactText(`x ${JWT}${JWT2} y`);
    expect(out).toBe(`x ${REDACTED} y`);
    for (const piece of [...pieces(JWT), ...pieces(JWT2)]) expect(out).not.toContain(piece);
  });

  it('fully redacts overlapping JWT-shaped chains (an "eyJ" inside the middle segment)', () => {
    const out = redactText('eyJaaaaaaaa.bbbbeyJbbbbbbbb.cccccccc.dddddddd tail');
    expect(out).toBe(`${REDACTED} tail`);
  });

  it.each(['eyJshort.abcdefgh.abcdefgh', 'eyJaaaaaaaa.short.abcdefgh', 'eyJaaaaaaaa.bbbbbbbbb', '-eyJ-eyJ-eyJ', 'see eyJ docs. ok.'])(
    'leaves JWT near-misses alone: %j',
    (text) => {
      expect(redactText(text)).toBe(text);
    },
  );

  it('redacts a JWT inside rendered tool output', () => {
    const out = renderSafe({ object: 'list', data: [{ id: 'a', note: `token ${JWT}` }], has_more: false }, 10_000);
    expect(JSON.parse(out).data[0].note).toBe(`token ${REDACTED}`);
  });
});

describe('redaction runs in linear time (ReDoS)', () => {
  const make = (unit: string, n: number) => unit.repeat(Math.ceil(n / unit.length)).slice(0, n);
  const bestOf = (fn: () => unknown) => {
    let best = Infinity;
    for (let r = 0; r < 3; r++) {
      const t = performance.now();
      fn();
      best = Math.min(best, performance.now() - t);
    }
    return best;
  };
  /** Generous bound at 4M chars, and 4x the input may cost at most ~8x the time (quadratic would be ~16x). */
  const expectLinear = (run: (n: number) => () => unknown) => {
    const t1 = bestOf(run(1_000_000));
    const t4 = bestOf(run(4_000_000));
    expect(t4, `4M chars took ${t4.toFixed(1)}ms`).toBeLessThan(500);
    expect(t4 / Math.max(t1, 5), `1M ${t1.toFixed(1)}ms, 4M ${t4.toFixed(1)}ms`).toBeLessThan(8);
  };

  it.each([
    ['-eyJ', '-eyJ'],
    ['eyJ', 'eyJ'],
    ['chained JWT-shaped tokens', 'eyJaaaaaaaa.bbbbbbbbb.'],
    ['glued JWT-shaped tokens', 'eyJaaaaaaaa.bbbbbbbbb.ccccccccc'],
    ['two-segment JWT near-miss', 'eyJaaaaaaaa.bbbbbbbbb '],
    ['dots', '.'],
    ['sk- key near-miss', ' sk-aaaaaaaaaaaaaaaaaaa'],
    ['sk- run', 'sk-'],
    ['token= key near-miss', 'token=sk-short '],
    ['Bearer without token', 'Bearer '],
    ['Bearer with tabs', 'bearer\t\t'],
  ])('redactText on %s', (_name, unit) => {
    expectLinear((n) => {
      const text = make(unit, n);
      return () => redactText(text, [FAKE_ADMIN_KEY]);
    });
  }, 60_000);

  // A regex such as sk-[...]{20,} overflows V8's backtrack stack ("Maximum call stack size exceeded")
  // on one long run; 8M chars is reachable when OPENAI_ADMIN_MAX_UPSTREAM_BYTES is raised.
  it.each([
    ['sk- + key chars', (n: number) => `sk-${'a'.repeat(n)}`, REDACTED],
    ['Bearer + token chars', (n: number) => `Bearer ${'a'.repeat(n)}`, REDACTED],
    ['Bearer + "=" run', (n: number) => `Bearer a${'='.repeat(n)}`, REDACTED],
    ['Bearer + whitespace + token', (n: number) => `Bearer${' '.repeat(n)}tok`, REDACTED],
  ])('redactText does not overflow the stack on a 32M-char run: %s', (_name, make, expected) => {
    expect(redactText(make(32 * 1024 * 1024))).toBe(expected);
  }, 60_000);

  it('renderSafe shrinking a page of hostile items', () => {
    expectLinear((n) => {
      const data = Array.from({ length: n / 4_000 }, (_, i) => ({ id: `item_${i}`, note: make('-eyJ', 4_000) }));
      return () => renderSafe({ object: 'list', data, has_more: true }, 60_000);
    });
  }, 60_000);

  it('renderSafe on a single oversized hostile item', () => {
    expectLinear((n) => {
      const body = { object: 'list', data: [{ id: 'big', note: make('-eyJ', n) }], has_more: true };
      return () => renderSafe(body, 60_000);
    });
  }, 60_000);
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

  it('returns a clearly marked cut of the first item when no whole item fits (never an empty page)', () => {
    const big = { id: 'big', note: `${FULL_KEY} ${'q'.repeat(20_000)}` };
    const body = { object: 'list', data: [big, user(2)], first_id: 'big', last_id: 'user-0002', has_more: true };
    const out = renderSafe(body, 2_000);
    expect(out.length).toBeLessThanOrEqual(2_000);
    const parsed = JSON.parse(out);
    expect(parsed).toMatchObject({ object: 'list', first_id: 'big', last_id: 'user-0002', has_more: true, truncated: true, returned_items: 0, total_items_in_page: 2 });
    expect(parsed.data).toEqual([]);
    expect(parsed.truncated_item.startsWith(`{"id":"big","note":"${REDACTED} qqq`)).toBe(true);
    expect(parsed.truncated_item.length).toBeGreaterThan(1_000);
    expect(out).not.toContain('sk-admin-AAAA');
    expect(parsed.truncation_hint).toMatch(/truncated_item/);
    expect(parsed.truncation_hint).not.toMatch(/smaller limit/);
  });

  it('cuts an oversized item full of characters that need JSON escaping without breaking the JSON or the cap', () => {
    const body = { object: 'list', data: [{ id: 'q', note: '"\\\n\u0001'.repeat(5_000) }], has_more: false };
    const out = renderSafe(body, 3_000);
    expect(out.length).toBeLessThanOrEqual(3_000);
    expect(JSON.parse(out).truncated_item).toMatch(/^\{"id":"q","note":"/);
  });

  it('falls back to string truncation only when even an empty data array does not fit', () => {
    const body = { object: 'list', data: [user(1)], note: 'z'.repeat(5_000), has_more: true };
    const out = renderSafe(body, 1_000);
    expect(out).toMatch(/\[truncated: \d+ more characters omitted/);
  });
});
