import { AdminKeyError } from './types.js';

export const KEY_PREFIX = 'sk-';
export const PROJECT_KEY_PREFIX = 'sk-proj-';

/**
 * Rejects keys that cannot be OpenAI Admin keys. OpenAI does not document an
 * Admin-only prefix, so the rule is deliberately narrow: the key must start
 * with "sk-" and must not be a project key ("sk-proj-"). Anything else that
 * is still not an Admin key is caught by the API's 401/403. The key is also
 * restricted to visible ASCII so it can never inject header lines. No error
 * message here ever includes the key.
 */
export function validateAdminKey(raw: string): string {
  const key = raw.trim();
  if (!key) throw new AdminKeyError('No OpenAI Admin key was provided.');
  if (!key.startsWith(KEY_PREFIX) || key.startsWith(PROJECT_KEY_PREFIX)) {
    throw new AdminKeyError(
      'This is not an OpenAI Admin key. The Admin API needs an Admin key (OpenAI Platform > Organization settings > Admin keys); project keys ("sk-proj-...") and other API keys do not work.',
    );
  }
  if (!/^[\x21-\x7e]+$/.test(key)) throw new AdminKeyError('The OpenAI Admin key contains invalid characters.');
  return key;
}
