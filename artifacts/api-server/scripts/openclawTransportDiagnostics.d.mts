export type OpenClawTransportPhase =
  | "response_complete" | "http_error" | "invalid_response" | "timeout" | "transport_error";
export type OpenClawTransportEvent = {
  event: string;
  attemptId: string;
  kind: string;
  phase: string;
  at: string;
  elapsedMs: number;
  httpStatus?: number;
  gatewayReceipt: string;
  providerActivity: string;
};
export type OpenClawTransportDiagnostic = {
  id: string;
  headers(status: number): void;
  finish(phase: OpenClawTransportPhase): void;
};
export function startOpenClawTransportDiagnostic(options?: {
  kind?: "live_check" | "app_chat";
  write?: (event: OpenClawTransportEvent) => void;
}): OpenClawTransportDiagnostic;
export function readOpenClawTransportDiagnostic(id: string): OpenClawTransportEvent[] | null;
