import type { AxiosError, AxiosResponse } from "axios";
import type { JsonData, JsonValue } from "../types/json.types.js";
import type {
  OpenCloudSuccess,
  OpenCloudFailure,
  OpenCloudWarning,
} from "../types/result.types.js";
import type { OpenCloudErrorCode } from "../constants/error.constants.js";
import { responseHasConversionFailure } from "./response.js";
import { responseHeader } from "../utils/headers.utils.js";
export function success<T>(
  response: AxiosResponse,
  data: T,
  warnings: OpenCloudWarning[] = [],
): OpenCloudSuccess<T> {
  return {
    success: true,
    status: response.status,
    data,
    error: null,
    warnings,
    requestId:
      responseHeader(response, "x-request-id") ??
      responseHeader(response, "oc-request-id"),
  };
}

export function failure(
  response: AxiosResponse | undefined,
  code: OpenCloudErrorCode,
  message: string,
  details: JsonData | null,
  retryable = false,
): OpenCloudFailure {
  return {
    success: false,
    status: response?.status ?? null,
    data: null,
    error: { code, message, retryable, details },
    warnings: [],
    requestId: response
      ? (responseHeader(response, "x-request-id") ??
        responseHeader(response, "oc-request-id"))
      : null,
  };
}

function serverMessage(value: JsonValue, depth = 0): string | null {
  if (depth > 8 || !value || typeof value !== "object") return null;
  for (const [key, child] of Object.entries(value)) {
    if (
      key.split(":").at(-1)?.toLowerCase() === "message" &&
      typeof child === "string" &&
      child.length <= 500
    )
      return child;
  }
  for (const child of Object.values(value)) {
    const message = serverMessage(child, depth + 1);
    if (message) return message;
  }
  return null;
}

export function httpFailure(
  response: AxiosResponse<JsonData>,
  status = response.status,
  details: JsonData = response.data,
): OpenCloudFailure {
  const codes: Record<number, OpenCloudErrorCode> = {
    400: "BAD_REQUEST",
    401: "UNAUTHORIZED",
    403: "FORBIDDEN",
    404: "NOT_FOUND",
    405: "METHOD_NOT_ALLOWED",
    408: "TIMEOUT",
    409: "CONFLICT",
    412: "PRECONDITION_FAILED",
    413: "PAYLOAD_TOO_LARGE",
    422: "VALIDATION_ERROR",
    423: "LOCKED",
    429: "RATE_LIMITED",
  };
  const message =
    serverMessage(details) ?? `OpenCloud request failed (HTTP ${status}).`;
  const result = failure(
    response,
    codes[status] ?? (status >= 500 ? "SERVER_ERROR" : "HTTP_ERROR"),
    message,
    details,
    [408, 429, 500, 502, 503, 504].includes(status),
  );
  // For 207 inner failures keep the outer HTTP status; the inner status is explicit.
  if (status !== response.status)
    result.error.details = { status, body: details };
  return result;
}

export function axiosFailure(error: AxiosError<JsonData>): OpenCloudFailure {
  if (error.response) return httpFailure(error.response);
  const code =
    error.code === "ERR_CANCELED"
      ? "CANCELED"
      : ["ECONNABORTED", "ETIMEDOUT"].includes(error.code ?? "")
        ? "TIMEOUT"
        : "NETWORK_ERROR";
  const message =
    code === "CANCELED"
      ? "OpenCloud request was canceled."
      : code === "TIMEOUT"
        ? "OpenCloud request timed out."
        : "Unable to connect to OpenCloud.";
  return failure(
    undefined,
    code,
    message,
    error.code ? { transportCode: error.code } : null,
    code !== "CANCELED",
  );
}

export function conversionFailure(
  response: AxiosResponse<JsonData>,
): OpenCloudFailure | null {
  const body = response.data;
  if (responseHasConversionFailure(body)) {
    return failure(
      response,
      "INVALID_RESPONSE",
      "OpenCloud returned a body that could not be safely converted.",
      body,
    );
  }
  return null;
}
