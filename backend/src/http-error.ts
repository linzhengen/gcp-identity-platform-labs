export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code = 'error',
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export const unauthorized = (message: string) => new HttpError(401, message, 'unauthenticated');
export const forbidden = (message: string) => new HttpError(403, message, 'permission_denied');
export const badRequest = (message: string) => new HttpError(400, message, 'invalid_argument');
