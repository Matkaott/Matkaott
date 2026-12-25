import "server-only";
import { type ApiError, errorResponse } from "@matka/contracts/v1";

const status = {
  INVALID_REQUEST: 400,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  LEASE_EXPIRED: 409,
  STALE_REVISION: 409,
  NOT_READY: 422,
  INTERNAL_ERROR: 500,
  RATE_LIMITED: 429,
  UNAVAILABLE: 503,
};

export function apiError(error: ApiError) {
  const body = errorResponse.parse({ error });
  const headers = new Headers({ "Cache-Control": "no-store" });
  if ("retryAfterSeconds" in error) {
    headers.set("Retry-After", String(error.retryAfterSeconds));
  }
  return Response.json(body, { status: status[error.code], headers });
}
