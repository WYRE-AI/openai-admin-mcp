export const REDACTED = '[REDACTED]';

const SENSITIVE_KEY_FRAGMENTS = [
  'adminkey',
  'apikey',
  'authorization',
  'bearer',
  'cookie',
  'credential',
  'passcode',
  'password',
  'privatekey',
  'recoverykey',
  'secret',
  'sharedsecret',
  'token',
  'unlocktoken',
];

function isSensitiveKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[_-]/g, '');
  return SENSITIVE_KEY_FRAGMENTS.some((fragment) => normalized.includes(fragment));
}

export function redactValue(value: unknown, depth = 0): unknown {
  if (depth > 64) return REDACTED;
  if (Array.isArray(value)) return value.map((item) => redactValue(item, depth + 1));
  if (value && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(source)) {
      if (isSensitiveKey(key) && (typeof item === 'string' || Array.isArray(item))) {
        out[key] = typeof item === 'string' && item.length === 0 ? item : REDACTED;
      } else {
        out[key] = redactValue(item, depth + 1);
      }
    }
    return out;
  }
  return value;
}

const TEXT_PATTERNS: RegExp[] = [
  /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
  /\bsk-[A-Za-z0-9._~+/-]{8,}/g,
];

export function redactText(text: string, knownSecrets: readonly (string | undefined)[] = []): string {
  let out = text;
  for (const secret of knownSecrets) {
    if (secret && secret.length >= 4) out = out.split(secret).join(REDACTED);
  }
  for (const pattern of TEXT_PATTERNS) {
    out = out.replace(pattern, REDACTED);
  }
  return out;
}

export function truncate(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const omitted = text.length - maxChars;
  return `${text.slice(0, maxChars)}\n\n[truncated: ${omitted} more characters omitted.]`;
}

export function renderSafe(value: unknown, maxChars: number, knownSecrets: readonly (string | undefined)[] = []): string {
  const text = typeof value === 'string' ? value : JSON.stringify(redactValue(value), null, 2) ?? 'null';
  return truncate(redactText(text, knownSecrets), maxChars);
}
