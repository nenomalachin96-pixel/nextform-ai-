export type SafeRequestDiagnostic = {
  method: string;
  path: string;
  status?: number;
  code: string;
  requestId?: string;
  contentType?: string;
  sessionAuthenticated: boolean;
};

type ErrorLike = {
  name?: unknown;
  method?: unknown;
  url?: unknown;
  status?: unknown;
  data?: unknown;
  headers?: { get?: (name: string) => string | null } | null;
};

const SAFE_CODE = /^[A-Z][A-Z0-9_]{0,63}$/;
const SAFE_REQUEST_ID = /^[A-Za-z0-9_-]{1,64}$/;
const SAFE_MEDIA_TYPE = /^[A-Za-z0-9.+-]+\/[A-Za-z0-9.+-]+$/;

function safePath(url: unknown, fallback: string): string {
  if (typeof url !== "string" || !url) return fallback;
  try {
    const parsed = new URL(url, "http://same-origin.invalid");
    const pathname = parsed.pathname.replace(
      /\/api\/opportunities\/[^/]+\/timeline$/,
      "/api/opportunities/{id}/timeline",
    );
    if (pathname === "/api/documents") {
      return parsed.searchParams.has("opportunityId")
        ? "/api/documents?opportunityId={id}"
        : "/api/documents";
    }
    return pathname.replace(
      /\/([0-9a-f]{8}-[0-9a-f-]{27,}|[A-Za-z0-9_-]{32,})(?=\/|$)/gi,
      "/{id}",
    );
  } catch {
    return fallback;
  }
}

export function safeRequestDiagnostic(
  error: unknown,
  request: { method: string; path: string; sessionAuthenticated: boolean },
): SafeRequestDiagnostic {
  const candidate = error && typeof error === "object" ? error as ErrorLike : {};
  const method = typeof candidate.method === "string" && /^(GET|POST|PUT|PATCH|DELETE)$/i.test(candidate.method)
    ? candidate.method.toUpperCase()
    : request.method;
  const status = typeof candidate.status === "number"
    && Number.isInteger(candidate.status)
    && candidate.status >= 100
    && candidate.status <= 599
    ? candidate.status
    : undefined;
  const errorData = candidate.data && typeof candidate.data === "object"
    ? candidate.data as Record<string, unknown>
    : null;
  const rawCode = errorData?.error;
  const code = typeof rawCode === "string" && SAFE_CODE.test(rawCode)
    ? rawCode
    : candidate.name === "ApiTransportError" || candidate.name === "TypeError"
      ? "NETWORK_ERROR"
      : candidate.name === "ResponseParseError"
        ? "INVALID_RESPONSE"
        : status === undefined
          ? "REQUEST_FAILED"
          : `HTTP_${status}`;

  const bodyRequestId = errorData?.requestId;
  const headerRequestId = candidate.headers?.get?.("x-request-id")?.trim();
  const requestId = headerRequestId
    ?? (typeof bodyRequestId === "string" ? bodyRequestId : undefined);
  const rawContentType = candidate.headers?.get?.("content-type")?.split(";", 1)[0]?.trim();

  return {
    ...request,
    method,
    path: safePath(candidate.url, request.path),
    ...(status === undefined ? {} : { status }),
    code,
    ...(requestId && SAFE_REQUEST_ID.test(requestId) ? { requestId } : {}),
    ...(rawContentType && SAFE_MEDIA_TYPE.test(rawContentType) ? { contentType: rawContentType } : {}),
  };
}
