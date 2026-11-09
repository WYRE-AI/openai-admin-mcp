export type ToolTier = 'read' | 'write' | 'admin';

export const ALL_TIERS: readonly ToolTier[] = ['read', 'write', 'admin'];

/** Only read-tier tools exist in this read-only server. */
export const DEFAULT_TIERS: readonly ToolTier[] = ['read'];

export function parseToolTiers(raw: string | undefined): ReadonlySet<ToolTier> {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return new Set(DEFAULT_TIERS);
  const tiers = new Set<ToolTier>();
  for (const part of trimmed.split(',')) {
    const value = part.trim().toLowerCase();
    if (!value) continue;
    if (!(ALL_TIERS as readonly string[]).includes(value)) {
      throw new Error(`Invalid OPENAI_ADMIN_TOOL_TIERS entry "${value}". Allowed: ${ALL_TIERS.join(', ')}.`);
    }
    tiers.add(value as ToolTier);
  }
  if (tiers.size === 0) return new Set(DEFAULT_TIERS);
  return tiers;
}

export const MAX_BODY_BYTES = 1024 * 1024;

export function requestTimeoutMs(): number {
  const parsed = Number.parseInt(process.env.OPENAI_ADMIN_REQUEST_TIMEOUT_MS ?? '', 10);
  const value = Number.isFinite(parsed) && parsed > 0 ? parsed : 30_000;
  return Math.min(value, 120_000);
}

export function maxResponseChars(): number {
  const parsed = Number.parseInt(process.env.OPENAI_ADMIN_MAX_RESPONSE_CHARS ?? '', 10);
  const value = Number.isFinite(parsed) && parsed > 0 ? parsed : 60_000;
  return Math.min(value, 1_000_000);
}

export function maxUpstreamBytes(): number {
  const parsed = Number.parseInt(process.env.OPENAI_ADMIN_MAX_UPSTREAM_BYTES ?? '', 10);
  const value = Number.isFinite(parsed) && parsed > 0 ? parsed : 16 * 1024 * 1024;
  return Math.min(value, 128 * 1024 * 1024);
}

export type AuthMode = 'gateway' | 'env';

export function parseAuthMode(raw: string | undefined): AuthMode {
  const value = (raw ?? '').trim().toLowerCase() || 'env';
  if (value !== 'gateway' && value !== 'env') {
    throw new Error(`AUTH_MODE must be "gateway" or "env" (got "${(raw ?? '').trim()}").`);
  }
  return value;
}

let gatewayLocked = false;

export function lockGatewayMode(): void {
  gatewayLocked = true;
}

export function resetGatewayLock(): void {
  gatewayLocked = false;
}

export function isGatewayMode(): boolean {
  if (gatewayLocked) return true;
  try {
    return parseAuthMode(process.env.OPENAI_ADMIN_AUTH_MODE) === 'gateway';
  } catch {
    return true;
  }
}

export const TOOL_TIERS_HEADER = 'x-conduit-tool-tiers';

export function narrowTiers(configured: ReadonlySet<ToolTier>, header: string | undefined): ReadonlySet<ToolTier> {
  if (header === undefined) return configured;
  const requested = new Set(
    header
      .split(',')
      .map((part) => part.trim().toLowerCase())
      .filter(Boolean),
  );
  return new Set(ALL_TIERS.filter((tier) => configured.has(tier) && requested.has(tier)));
}
