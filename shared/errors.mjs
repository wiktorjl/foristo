// An error that names the HTTP status its API reply should carry. Shared
// validators throw it too, so the server reports invalid input as a client
// error without wrapping, and the browser can still show the message.
export class HttpError extends Error {
  /**
   * @param {number} status HTTP status code, 400–599.
   * @param {string} message Text safe to show to the person who sent the request.
   * @param {Record<string, unknown>} [details] Extra reply fields, such as `code`.
   */
  constructor(status, message, details = {}) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    Object.assign(this, details);
  }
}

/** @param {number} status @param {string} message @param {Record<string, unknown>} [details] */
export const httpError = (status, message, details) => new HttpError(status, message, details);
/** @param {string} message @param {Record<string, unknown>} [details] */
export const badRequest = (message, details) => new HttpError(400, message, details);
/** @param {string} message @param {Record<string, unknown>} [details] */
export const notFound = (message, details) => new HttpError(404, message, details);
/** @param {string} message @param {Record<string, unknown>} [details] */
export const conflict = (message, details) => new HttpError(409, message, details);
