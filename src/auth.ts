import { InvalidAdminKeyError, MissingCredentialsError } from './types.js';

export const ADMIN_KEY_PREFIX = 'sk-';
export const ADMIN_KEY_PROJECT_PREFIX = 'sk-proj-';

export function isValidAdminKey(key: string): boolean {
  return key.startsWith(ADMIN_KEY_PREFIX) && !key.startsWith(ADMIN_KEY_PROJECT_PREFIX);
}

export function validateAdminKey(key: string | undefined): string {
  const value = (key ?? '').trim();
  if (!value) throw new MissingCredentialsError('The OpenAI Admin API key is required.');
  if (!isValidAdminKey(value)) throw new InvalidAdminKeyError('Invalid OpenAI Admin key: this is not an Admin key. Admin keys must start with "sk-" and cannot start with "sk-proj-".');
  return value;
}
