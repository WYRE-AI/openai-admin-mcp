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

/*
 * Every text pass below is a hand-written single-pass scanner, not a regex
 * with an unbounded quantifier: on one long run, a pattern such as
 * sk-[A-Za-z0-9_-]{20,} overflows V8's backtrack stack ("Maximum call stack
 * size exceeded" from 8M characters), and some shapes are quadratic.
 */

const DOT = 0x2e;

/** Base64url characters: [A-Za-z0-9_-]. */
function isKeyChar(c: number): boolean {
  return (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || (c >= 0x30 && c <= 0x39) || c === 0x5f || c === 0x2d;
}

/** Base64url characters plus ".": [A-Za-z0-9_.-]. */
function isTokenChar(c: number): boolean {
  return isKeyChar(c) || c === DOT;
}

/** Bearer token characters: [A-Za-z0-9._~+/-]. */
function isBearerChar(c: number): boolean {
  return isTokenChar(c) || c === 0x7e || c === 0x2b || c === 0x2f;
}

/** Exactly the characters the regex \s matches (WhiteSpace and LineTerminator). */
function isSpace(c: number): boolean {
  return (
    (c >= 0x09 && c <= 0x0d) || c === 0x20 || c === 0xa0 || c === 0x1680 || (c >= 0x2000 && c <= 0x200a) ||
    c === 0x2028 || c === 0x2029 || c === 0x202f || c === 0x205f || c === 0x3000 || c === 0xfeff
  );
}

/** Index just past the run of characters passing `test` that starts at `from`. */
function skipWhile(text: string, from: number, test: (c: number) => boolean): number {
  let i = from;
  while (i < text.length && test(text.charCodeAt(i))) i++;
  return i;
}

/**
 * Full OpenAI keys (sk-admin-, sk-proj-, sk-svcacct-, legacy sk-): "sk-" plus
 * at least 20 [A-Za-z0-9_-], the whole run redacted. Vendor hints like
 * "sk-abc...def" contain dots and do not match. The key must start at a
 * non-key character (start, space, quote, "=", ":", ...), so names such as
 * "helpdesk-automation-production" are left alone; the key in use is removed
 * by exact match regardless. Same matches as
 * /(?<![A-Za-z0-9_-])sk-[A-Za-z0-9_-]{20,}/g, in one pass: after each "sk-"
 * the search resumes at the end of its run, and any "sk-" inside that run
 * follows a key character, so it could not match.
 */
function redactKeys(text: string): string {
  const out: string[] = [];
  let copied = 0;
  for (let at = text.indexOf('sk-'); at >= 0; ) {
    const end = skipWhile(text, at + 3, isKeyChar);
    if (end - at - 3 >= 20 && (at === 0 || !isKeyChar(text.charCodeAt(at - 1)))) {
      out.push(text.slice(copied, at), REDACTED);
      copied = end;
    }
    at = text.indexOf('sk-', end);
  }
  out.push(text.slice(copied));
  return out.join('');
}

/**
 * "Bearer" (any case, at a word boundary), whitespace, then a token and any
 * trailing "=": same matches as the regex \bBearer\s+[A-Za-z0-9._~+/-]+=* with
 * flags gi. Only the fixed six-letter word is found by regex; the runs after
 * it are scanned by hand, and the search resumes where the scan stopped.
 */
function redactBearerTokens(text: string): string {
  const word = /\bbearer/gi;
  const out: string[] = [];
  let copied = 0;
  for (let m = word.exec(text); m; m = word.exec(text)) {
    const spaceEnd = skipWhile(text, word.lastIndex, isSpace);
    const tokenEnd = skipWhile(text, spaceEnd, isBearerChar);
    word.lastIndex = spaceEnd;
    if (spaceEnd > m.index + 6 && tokenEnd > spaceEnd) {
      out.push(text.slice(copied, m.index), REDACTED);
      copied = skipWhile(text, tokenEnd, (c) => c === 0x3d);
      word.lastIndex = copied;
    }
  }
  out.push(text.slice(copied));
  return out.join('');
}

/** Index of the first "eyJ" inside text[from, to), or -1. Never looks past `to`. */
function findEyJ(text: string, from: number, to: number): number {
  for (let i = from; i + 3 <= to; i++) {
    if (text.charCodeAt(i) === 0x65 && text.charCodeAt(i + 1) === 0x79 && text.charCodeAt(i + 2) === 0x4a) return i;
  }
  return -1;
}

/**
 * Redacts JWT-shaped tokens: three consecutive "."-separated segments of
 * [A-Za-z0-9_-], each at least 8 characters, the first counted from an "eyJ".
 * No word boundary is needed, so a token glued to other text still matches
 * (the text before its "eyJ" is kept), and every segment holding an "eyJ" is
 * tried as a token start, so a token glued onto the end of another one's
 * signature is redacted too. Overlapping matches merge into one redaction.
 *
 * O(n) in the text length: each maximal run of [A-Za-z0-9_.-] is scanned once
 * to record its segment bounds, then its segments are walked once by index
 * (each searched for "eyJ" at most once, only within itself). The regex this
 * replaces, \beyJ[...]{8,}\.[...]{8,}\.[...]{8,}\b, retried from every "eyJ"
 * of a long run and was quadratic on input such as "-eyJ" repeated.
 */
function redactJwts(text: string): string {
  const out: string[] = [];
  let copied = 0; // text[0, copied) is already in `out`
  let i = 0;
  while (i < text.length) {
    if (!isTokenChar(text.charCodeAt(i))) {
      i++;
      continue;
    }
    const starts: number[] = [];
    const ends: number[] = [];
    let start = i;
    for (; i < text.length && isTokenChar(text.charCodeAt(i)); i++) {
      if (text.charCodeAt(i) === DOT) {
        starts.push(start);
        ends.push(i);
        start = i + 1;
      }
    }
    starts.push(start);
    ends.push(i);
    for (let k = 0; k + 2 < starts.length; k++) {
      if (ends[k + 1] - starts[k + 1] < 8 || ends[k + 2] - starts[k + 2] < 8) continue;
      const at = findEyJ(text, starts[k], ends[k]);
      if (at < 0 || ends[k] - at < 11) continue;
      // `at` before `copied` means this token starts inside the previous redaction: extend it instead.
      if (at >= copied) out.push(text.slice(copied, at), REDACTED);
      copied = ends[k + 2];
    }
  }
  out.push(text.slice(copied));
  return out.join('');
}

/** Pattern-based redaction plus exact removal of any secrets known for this request. */
export function redactText(text: string, knownSecrets: readonly (string | undefined)[] = []): string {
  let out = text;
  for (const secret of knownSecrets) {
    if (secret && secret.length >= 4) out = out.split(secret).join(REDACTED);
  }
  return redactJwts(redactBearerTokens(redactKeys(out)));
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

const ITEM_TRUNCATION_HINT =
  'The first item of this page alone is larger than the response can hold, so no complete item is returned: truncated_item holds ' +
  'the start of its JSON as text, cut short. The cursors (last_id, has_more, next_page) describe the full page, so paging on from ' +
  'them would skip the omitted items: repeat this request with limit 1 to step through the items one at a time.';

/** Largest prefix of `text` whose JSON string encoding (quotes excluded) is at most `budget` characters. */
function prefixWithin(text: string, budget: number): string {
  // Escaping only lengthens text, so the answer is at most `budget` characters: the search never touches the rest of a huge item.
  let lo = 0;
  let hi = Math.min(text.length, budget);
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (JSON.stringify(text.slice(0, mid)).length - 2 <= budget) lo = mid;
    else hi = mid - 1;
  }
  return text.slice(0, lo);
}

/**
 * A list or usage/cost page that does not fit: drop items from the end of
 * `data` until it does, keeping every other top-level field (the cursors) and
 * saying so explicitly. When not even the first item fits whole, the start of
 * that item is returned as clearly marked text (`truncated_item`) instead of
 * an empty page. Undefined when even an empty `data` does not fit.
 *
 * The other fields and each item are serialized and redacted once, up front;
 * the binary search then only joins already-redacted slices. Redacting the
 * pieces separately matches redacting the whole text: they are joined by
 * JSON punctuation outside any string, which no redaction pattern (and no
 * token-shaped secret) crosses. `data` is written last.
 */
function shrinkPage(page: Page, maxChars: number, redact: (s: string) => string): string | undefined {
  const total = page.data.length;
  const fields = redact(JSON.stringify({ ...page, data: undefined })).slice(1, -1);
  const items = page.data.map((v) => redact(JSON.stringify(v) ?? 'null'));
  const build = (n: number, meta: Record<string, unknown>) => {
    const metaText = JSON.stringify({ truncated: true, returned_items: n, total_items_in_page: total, ...meta }).slice(1, -1);
    return `{${fields ? `${fields},` : ''}${metaText},"data":[${items.slice(0, n).join(',')}]}`;
  };
  const withItems = (n: number) => build(n, { truncation_hint: PAGE_TRUNCATION_HINT });
  if (withItems(0).length > maxChars) return undefined;
  // Binary search for the largest n in [0, total) that fits; output length grows with n.
  let lo = 0;
  let hi = total - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (withItems(mid).length <= maxChars) lo = mid;
    else hi = mid - 1;
  }
  if (lo > 0 || total === 0) return withItems(lo);
  // Not even the first item fits whole: return as much of it as fits, as marked text. Too small a cap for that falls back to a string cut.
  const withPartial = (partial: string) => build(0, { truncation_hint: ITEM_TRUNCATION_HINT, truncated_item: partial });
  const budget = maxChars - withPartial('').length;
  return budget > 0 ? withPartial(prefixWithin(items[0], budget)) : undefined;
}

/**
 * Redacts, serializes, and fits tool output under maxChars. The single exit
 * path for tool output. Size is always measured on the redacted text. A page
 * (an object with a `data` array) is shrunk structurally so pagination fields
 * are never cut off; anything else, or a page whose other fields alone are
 * too large, is cut as a string.
 */
export function renderSafe(value: unknown, maxChars: number, knownSecrets: readonly (string | undefined)[] = []): string {
  const redact = (text: string) => redactText(text, knownSecrets);
  if (typeof value === 'string') return truncate(redact(value), maxChars);
  const safe = redactValue(value);
  const text = redact(JSON.stringify(safe) ?? 'null');
  if (text.length <= maxChars) return text;
  return (isPage(safe) && shrinkPage(safe, maxChars, redact)) || truncate(text, maxChars);
}
