// One way for route handlers to report failures. A request error (anything with
// an HTTP status, see shared/errors.mjs) replies with its own status and message.
// Anything else is unexpected: its details go only to the log and the reply
// carries the route's failure message.
const GENERIC_FAILURE = 'The request could not be completed. Please retry.';
// Fields an error may add to its reply, such as the server's copy of a record
// that a conflicting save tried to change.
const REPLY_DETAILS = ['code', 'node', 'map'];

function isRequestError(error) {
  return Number.isInteger(error?.status) && error.status >= 400 && error.status < 600;
}

/**
 * @param {any} req
 * @param {any} res
 * @param {any} error
 * @param {{message?: string, status?: number, includeRequestId?: boolean}} [failure]
 *   The reply for unexpected errors. Replies name the request (also sent as the
 *   X-Request-Id header) unless includeRequestId is false.
 */
function sendError(req, res, error, { message = GENERIC_FAILURE, status = 500, includeRequestId = true } = {}) {
  req.logError?.(error);
  // A reply already under way cannot change status; end it so the client sees a failure.
  if (res.headersSent) return res.destroy();
  const known = isRequestError(error);
  const details = known ? Object.fromEntries(REPLY_DETAILS.filter((key) => error[key] !== undefined).map((key) => [key, error[key]])) : {};
  return res.status(known ? error.status : status).json({ error: known ? error.message : message, ...details,
    ...(includeRequestId ? { requestId: req.requestId } : {}) });
}

// Wraps a handler, synchronous or not. The failure message names what could not be
// done, for example "Failed to create node.".
function handleErrors(failure, handler) {
  const reply = typeof failure === 'string' ? { message: failure } : failure;
  return (req, res) => {
    const fail = (error) => sendError(req, res, error, reply);
    try {
      const result = handler(req, res);
      return result instanceof Promise ? result.catch(fail) : result;
    } catch (error) {
      return fail(error);
    }
  };
}

module.exports = { sendError, handleErrors, isRequestError };
