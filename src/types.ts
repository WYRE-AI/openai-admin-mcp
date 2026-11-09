/** A single OpenAI Admin API key. The upstream host is fixed, so the key is the whole credential. */
export interface OpenAiAdminCredentials {
  adminKey: string;
}

/** Caller-supplied arguments failed validation. Never reaches OpenAI. */
export class ArgumentError extends Error {}

/** The admin key is missing, malformed, or not an Admin key. Messages never contain the key. */
export class AdminKeyError extends Error {}

/** Any non-2xx, redirect, oversized, malformed, or unreachable upstream response. */
export class AdminApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly requestId?: string,
  ) {
    super(message);
  }
}
