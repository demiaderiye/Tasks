import type { ApiErrorPayload } from './types';

/** The server answered with the standard error envelope. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;

  constructor(status: number, payload: ApiErrorPayload) {
    super(payload.message);
    this.name = 'ApiError';
    this.status = status;
    this.code = payload.code;
    this.details = payload.details;
  }

  /** Field-level validation messages, keyed by field name. */
  fieldErrors(): Record<string, string> {
    if (this.code !== 'validation_error' || typeof this.details !== 'object' || !this.details) {
      return {};
    }
    return Object.fromEntries(
      Object.entries(this.details as Record<string, unknown>).map(([field, messages]) => [
        field,
        Array.isArray(messages) ? String(messages[0]) : JSON.stringify(messages),
      ]),
    );
  }
}

/** The request never got a usable answer (offline, timeout, DNS, server down). */
export class NetworkError extends Error {
  constructor(message = 'Unable to reach the server.') {
    super(message);
    this.name = 'NetworkError';
  }
}

export function userFacingMessage(error: unknown): string {
  if (error instanceof ApiError || error instanceof NetworkError) {
    return error.message;
  }
  return 'Something went wrong. Please try again.';
}
