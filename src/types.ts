export interface OpenAiAdminCredentials {
  adminKey: string;
}

export class MissingCredentialsError extends Error {}

export class InvalidAdminKeyError extends Error {}

export class OpenAiAdminAuthError extends Error {
  constructor(message: string, readonly status?: number, readonly requestId?: string) {
    super(message);
  }
}

export class OpenAiAdminPermissionError extends Error {
  constructor(message: string, readonly status?: number, readonly requestId?: string) {
    super(message);
  }
}

export class OpenAiAdminNotFoundError extends Error {
  constructor(message: string, readonly status?: number, readonly requestId?: string) {
    super(message);
  }
}

export class OpenAiAdminRateLimitError extends Error {
  constructor(message: string, readonly retryAfterSeconds?: number) {
    super(message);
  }
}

export class OpenAiAdminApiError extends Error {
  constructor(message: string, readonly status?: number, readonly requestId?: string) {
    super(message);
  }
}

export class ArgumentError extends Error {}
