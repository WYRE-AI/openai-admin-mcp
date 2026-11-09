/**
 * Output hygiene for anything returned to the model or written to logs.
 * Order matters: redact first, then measure and truncate, so a secret
 * straddling the truncation boundary can never survive as a partial prefix.
 *
 * Admin API responses legitimately carry fields such as `api_key_id`,
 * `key_id`, `redacted_value` ("sk-abc...def"), and token counts, so
 * key-name redaction is limited to exact credential names; the key itself is
 * caught by exact match (the key in use) and by shape (any full-length
 * `sk-...` key).
 */

export const REDACTED = '[REDACTED]';

/** Normalized (lower-case, no `_`/`-`) key names whose string values are credentials. */
const SENSITIVE_KEYS = new Set(['apikey', 'adminkey', 'xopenaiadminkey', 'authorization', 'password', 'secret', 'clientsecret']);

function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEYS.has(key.toLowerCase().replace(/[_-]/g, ''));
}

/** Recursively replaces string values under credential-named keys. Returns a new value; the input is not mutated. */
export function redactValue(value: unknown, depth = 0): unknown {
  if (depth > 64) return REDACTED;
  if (Array.isArray(value)) return value.map((v) => redactValue(v, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
      out[key] = isSensitiveKey(key) && typeof v === 'string' && v.length > 0 ? REDACTED : redactValue(v, depth + 1);
    }
    return out;
  }
  return value;
}

const TEXT_PATTERNS: RegExp[] = [
  // Full OpenAI keys (sk-admin-, sk-proj-, sk-svcacct-, legacy sk-). Vendor hints like "sk-abc...def" contain dots and do not match.
  // The key must start at a non-key character (start, space, quote, "=", ":", ...), so names such as
  // "helpdesk-automation-production" are left alone. The key in use is removed by exact match regardless.
  /(?<![A-Za-z0-9_-])sk-[A-Za-z0-9_-]{20,}/g,
  /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
];

/** Pattern-based redaction plus exact removal of any secrets known for this request. */
export function redactText(text: string, knownSecrets: readonly (string | undefined)[] = []): string {
  let out = text;
  for (const secret of knownSecrets) {
    if (secret && secret.length >= 4) out = out.split(secret).join(REDACTED);
  }
  for (const pattern of TEXT_PATTERNS) out = out.replace(pattern, REDACTED);
  return out;
}

export function truncate(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const omitted = text.length - maxChars;
  return `${text.slice(0, maxChars)}\n\n[truncated: ${omitted} more characters omitted. Narrow the query with limit, after/page, or a shorter time range.]`;
}

type Page = Record<string, unknown> & { data: unknown[] };

function isPage(value: unknown): value is Page {
  return !!value && typeof value === 'object' && !Array.isArray(value) && Array.isArray((value as Record<string, unknown>).data);
}

const PAGE_TRUNCATION_HINT =
  'This page was too large to return whole, so only the first returned_items of total_items_in_page items are included. ' +
  'The cursors (last_id, has_more, next_page) describe the full page, so paging on from them would skip the omitted items: ' +
  'repeat this request with a smaller limit instead.';

/**
 * A list or usage/cost page that does not fit: drop items from the end of
 * `data` until it does, keeping every other top-level field (the cursors) and
 * saying so explicitly. Undefined when even an empty `data` does not fit.
 */
function shrinkPage(page: Page, maxChars: number, render: (v: unknown) => string): string | undefined {
  const total = page.data.length;
  const withItems = (n: number) =>
    render({ ...page, data: page.data.slice(0, n), truncated: true, returned_items: n, total_items_in_page: total, truncation_hint: PAGE_TRUNCATION_HINT });
  const fits = (n: number) => withItems(n).length <= maxChars;
  if (!fits(0)) return undefined;
  // Binary search for the largest n in [0, total) that fits; output length grows with n.
  let lo = 0;
  let hi = total - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (fits(mid)) lo = mid;
    else hi = mid - 1;
  }
  return withItems(lo);
}

/**
 * Redacts, serializes, and fits tool output under maxChars. The single exit
 * path for tool output. Size is always measured on the redacted text. A page
 * (an object with a `data` array) is shrunk structurally so pagination fields
 * are never cut off; anything else, or a page whose other fields alone are
 * too large, is cut as a string.
 */
export function renderSafe(value: unknown, maxChars: number, knownSecrets: readonly (string | undefined)[] = []): string {
  if (typeof value === 'string') return truncate(redactText(value, knownSecrets), maxChars);
  const render = (v: unknown) => redactText(JSON.stringify(v) ?? 'null', knownSecrets);
  const safe = redactValue(value);
  const text = render(safe);
  if (text.length <= maxChars) return text;
  return (isPage(safe) && shrinkPage(safe, maxChars, render)) || truncate(text, maxChars);
}
