import assert from "node:assert/strict";
import { safeRequestDiagnostic } from "../src/lib/safe-request-diagnostic";

const timeline = safeRequestDiagnostic({
  name: "ApiError",
  method: "GET",
  url: "https://dev.example/api/opportunities/87c31b80-893f-4e51-a8a3-f01d44787d55/timeline",
  status: 503,
  data: { error: "TEMPORARY_FAILURE", detail: "private response details" },
  headers: new Headers({
    "content-type": "application/json; charset=utf-8",
    "x-request-id": "request_123",
  }),
}, {
  method: "GET",
  path: "/api/opportunities/{id}/timeline",
  sessionAuthenticated: true,
});

assert.deepEqual(timeline, {
  method: "GET",
  path: "/api/opportunities/{id}/timeline",
  status: 503,
  code: "TEMPORARY_FAILURE",
  requestId: "request_123",
  contentType: "application/json",
  sessionAuthenticated: true,
});
assert.ok(!JSON.stringify(timeline).includes("private response details"));
assert.ok(!JSON.stringify(timeline).includes("87c31b80"));

const documents = safeRequestDiagnostic({
  name: "ApiError",
  method: "GET",
  url: "https://dev.example/api/documents?opportunityId=87c31b80-893f-4e51-a8a3-f01d44787d55",
  status: 401,
  data: { error: "UNAUTHORIZED" },
  headers: new Headers({ "x-request-id": "13" }),
}, {
  method: "GET",
  path: "/api/documents?opportunityId={id}",
  sessionAuthenticated: false,
});
assert.equal(documents.path, "/api/documents?opportunityId={id}");
assert.equal(documents.code, "UNAUTHORIZED");
assert.equal(documents.sessionAuthenticated, false);

const bodyCorrelation = safeRequestDiagnostic({
  name: "ApiError",
  status: 500,
  data: { error: "SERVER_ERROR", requestId: "42" },
  headers: new Headers({ "content-type": "application/json" }),
}, {
  method: "GET",
  path: "/api/documents?opportunityId={id}",
  sessionAuthenticated: true,
});
assert.equal(bodyCorrelation.requestId, "42");

const gateway = safeRequestDiagnostic({
  name: "ApiError",
  method: "GET",
  url: "https://dev.example/api/documents?opportunityId=some-user-id",
  status: 502,
  data: "upstream private detail",
  headers: new Headers({ "content-type": "text/html" }),
}, {
  method: "GET",
  path: "/api/documents?opportunityId={id}",
  sessionAuthenticated: true,
});
assert.equal(gateway.code, "HTTP_502");
assert.equal(gateway.path, "/api/documents?opportunityId={id}");
assert.ok(!JSON.stringify(gateway).includes("upstream private detail"));

const noResponse = safeRequestDiagnostic({
  name: "TypeError",
  message: "Failed to fetch",
}, {
  method: "GET",
  path: "/api/opportunities/{id}/timeline",
  sessionAuthenticated: true,
});
assert.equal(noResponse.code, "NETWORK_ERROR");
assert.equal(noResponse.status, undefined);
assert.equal(noResponse.requestId, undefined);

console.log("PASS: request diagnostics redact response data and IDs while preserving status, code, route, session state, and request correlation");
