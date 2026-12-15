/** An error that maps directly to an HTTP status in API responses (see api.ts). */
export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}
