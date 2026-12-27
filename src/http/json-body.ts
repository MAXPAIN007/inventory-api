import express, { type ErrorRequestHandler, type RequestHandler } from "express";

const BODY_LIMIT = "10kb";

/** True when the request declares a body. */
function hasBody(headers: { [name: string]: unknown }): boolean {
  return (
    headers["transfer-encoding"] !== undefined || Number(headers["content-length"] ?? 0) > 0
  );
}

const rejectNonJson: RequestHandler = (req, res, next) => {
  if (hasBody(req.headers) && !req.is("application/json")) {
    res.status(415).json({ error: "unsupported_media_type" });
    return;
  }
  next();
};

const CODES: Record<number, { status: number; error: string }> = {
  400: { status: 400, error: "invalid_request" },
  413: { status: 413, error: "payload_too_large" },
  415: { status: 415, error: "unsupported_media_type" },
};

// Errors of the body parser carry a `status`. Anything else goes to the app handler.
const mapParseError: ErrorRequestHandler = (err, _req, res, next) => {
  const mapped = typeof err?.status === "number" ? CODES[err.status] : undefined;
  if (!mapped) {
    next(err);
    return;
  }
  res.status(mapped.status).json({ error: mapped.error });
};

/**
 * Middleware for routes that take a JSON body: at most 10 KB, `application/json`
 * only. `req.body` stays undefined when the request has no body.
 */
export const jsonBody: Array<RequestHandler | ErrorRequestHandler> = [
  rejectNonJson,
  express.json({ limit: BODY_LIMIT }),
  mapParseError,
];
