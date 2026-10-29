import { randomUUID } from "node:crypto";
import { and, desc, eq, gte, sql } from "drizzle-orm";
import { Router, type IRouter } from "express";
import {
  aiDiagnosticRuns,
  db,
  type AiDiagnosticKeyStatus,
  type AiDiagnosticTestType,
} from "@workspace/db";
import {
  GetAiDiagnosticsResponse,
  RunAiDiagnosticsTestBody,
  RunAiDiagnosticsTestResponse,
} from "@workspace/api-zod";
import { privateAccess, userId } from "../middlewares/privateAccess";
import { fail, record, settings } from "../lib/workspace";
import { openAIProvider, runMetered } from "../lib/aiProvider";
import { getAiModel, resolveAgentChatModelCandidates, resolveAgentProvider } from "../lib/aiModels";
import { AGENT_ACTIONS, validateAllowedActions } from "../lib/agentActions";
import { validateStructuredOutput } from "../lib/structuredOutput";

const router: IRouter = Router();
router.use(privateAccess);

const MAX_RUNS_PER_HOUR = 5;
const MAX_OUTPUT_TOKENS = 1024;
const SAFE_ERROR_CODES = new Set([
  "OPENAI_NOT_CONFIGURED",
  "OPENAI_CREDENTIALS",
  "OPENAI_ACCESS_DENIED",
  "OPENAI_QUOTA_INSUFFICIENT",
  "OPENAI_RATE_LIMIT",
  "OPENAI_MODEL_UNAVAILABLE",
  "OPENAI_REQUEST_REJECTED",
  "OPENAI_PROVIDER_ERROR",
  "OPENAI_INVALID_RESPONSE",
  "OPENAI_RESPONSE_FORMAT",
  "OPENAI_EMPTY_RESPONSE",
  "OPENAI_TRUNCATED",
  "OPENAI_REFUSAL",
  "OPENAI_USAGE_MISSING",
  "AI_TIMEOUT",
  "AI_INPUT_LIMIT",
  "AI_MONTHLY_TOKEN_LIMIT",
  "LOCAL_RATE_LIMIT",
  "AI_OUTPUT_INVALID_JSON",
  "AI_OUTPUT_SCHEMA_INVALID",
  "AI_TOOL_NOT_ENABLED",
  "AI_TOOL_SIMULATION_INVALID",
  "AI_PROVIDER_UNAVAILABLE",
  "AGENT_ACTION_PERMISSION_INVALID",
  "AGENT_ACTION_UNAVAILABLE",
  "AI_REQUEST_FAILED",
]);
const RETRYABLE_CODES = new Set([
  "OPENAI_MODEL_UNAVAILABLE",
  "OPENAI_INVALID_RESPONSE",
  "OPENAI_RESPONSE_FORMAT",
  "OPENAI_EMPTY_RESPONSE",
  "OPENAI_TRUNCATED",
  "AI_OUTPUT_INVALID_JSON",
  "AI_OUTPUT_SCHEMA_INVALID",
]);

const structuredSchema = {
  type: "object",
  properties: {
    ok: { type: "boolean" },
    label: { type: "string", minLength: 1, maxLength: 32 },
  },
  required: ["ok", "label"],
  additionalProperties: false,
};

function errorCode(error: unknown) {
  const code = error && typeof error === "object" && "code" in error
    ? String((error as { code: unknown }).code)
    : "";
  return SAFE_ERROR_CODES.has(code) ? code : "AI_REQUEST_FAILED";
}

function keyStatus(configured: boolean, lastTest: string, lastTestError: string | null): AiDiagnosticKeyStatus {
  if (!configured) return "not_configured";
  if (lastTest.startsWith("ok:")) return "valid";
  if (lastTestError === "OPENAI_CREDENTIALS") return "rejected";
  return "present_unverified";
}

function testTimestamp(lastTest: string) {
  const value = lastTest.slice(lastTest.indexOf(":") + 1);
  return Number.isNaN(Date.parse(value)) ? null : new Date(value).toISOString();
}

function agentSystemPrompt(agent: Record<string, unknown>, compact = false) {
  const title = typeof agent.title === "string" ? agent.title.slice(0, 160) : "Agente";
  const instructions = typeof agent.content === "string" ? agent.content : "";
  const context = typeof agent.context === "string" ? agent.context : "";
  const constraints = typeof agent.constraints === "string" ? agent.constraints : "";
  return [
    `Sei l'agente "${title}".`,
    `Istruzioni dell'agente:\n${instructions.slice(0, compact ? 1400 : 2800)}`,
    context ? `Contesto dell'agente:\n${context.slice(0, compact ? 0 : 1200)}` : "",
    constraints ? `Limiti dell'agente:\n${constraints.slice(0, compact ? 500 : 900)}` : "",
    "Questa è una diagnostica sintetica. Non eseguire azioni reali, non dichiarare modifiche ai dati e rispondi solo alla richiesta di test.",
  ].filter(Boolean).join("\n\n");
}

function requestMessages(agent: Record<string, unknown>, testType: AiDiagnosticTestType, compact = false) {
  const messages: Array<{ role: "system" | "user"; content: string }> = [
    { role: "system" as const, content: agentSystemPrompt(agent, compact) },
  ];
  if (testType === "text") {
    messages.push({ role: "user" as const, content: "Rispondi esclusivamente con READY." });
  } else if (testType === "structured") {
    messages.push({ role: "user" as const, content: "Restituisci un esito sintetico di test: ok true e label diagnostic." });
  } else {
    messages.push({ role: "user" as const, content: "Proponi solo un'azione CRM di prova, senza eseguirla; richiedi conferma e marca la simulazione." });
  }
  return messages;
}

function outputSchema(testType: AiDiagnosticTestType, allowedActions: string[]) {
  if (testType === "structured") return structuredSchema;
  if (testType === "crm_tool_simulation") {
    return {
      type: "object",
      properties: {
        action: { type: "string", enum: allowedActions },
        requiresConfirmation: { type: "boolean" },
        simulationOnly: { type: "boolean" },
      },
      required: ["action", "requiresConfirmation", "simulationOnly"],
      additionalProperties: false,
    };
  }
  return undefined;
}

function validateResult(testType: AiDiagnosticTestType, content: string, schema: Record<string, unknown> | undefined, allowedActions: string[]) {
  if (testType === "text") {
    if (!content.trim()) fail(502, "OPENAI_EMPTY_RESPONSE");
    return;
  }
  const normalized = validateStructuredOutput(schema!, content);
  if (testType === "crm_tool_simulation") {
    const result = JSON.parse(normalized) as { action: string; requiresConfirmation: boolean; simulationOnly: boolean };
    const action = AGENT_ACTIONS.find((item) => item.id === result.action);
    if (!allowedActions.includes(result.action) || !action?.available || !action.requiresConfirmation ||
      result.requiresConfirmation !== true || result.simulationOnly !== true) {
      fail(502, "AI_TOOL_SIMULATION_INVALID");
    }
  }
}

function safeRun(row: typeof aiDiagnosticRuns.$inferSelect) {
  return {
    id: row.id,
    agentId: row.agentId,
    testType: row.testType,
    status: row.status,
    provider: row.provider,
    model: row.model,
    latencyMs: row.latencyMs,
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
    fallbackUsed: row.fallbackUsed,
    testedAt: row.testedAt.toISOString(),
    errorCode: row.errorCode,
    keyStatus: row.keyStatus,
  };
}

router.get("/ai/diagnostics", async (req, res) => {
  const uid = userId(req);
  const prefs = await settings(uid);
  const runs = await db.select().from(aiDiagnosticRuns)
    .where(eq(aiDiagnosticRuns.userId, uid))
    .orderBy(desc(aiDiagnosticRuns.testedAt))
    .limit(20);
  const configured = openAIProvider.configured();
  const state = {
    keyStatus: !configured ? "not_configured"
      : runs[0]?.keyStatus === "valid" ? "valid"
        : runs[0]?.keyStatus === "rejected" ? "rejected"
          : runs.length ? "present_unverified"
            : keyStatus(configured, prefs.lastTest, prefs.lastTestError),
    keyLastTestAt: runs[0]?.testedAt.toISOString() ?? testTimestamp(prefs.lastTest),
    runs: runs.map(safeRun),
  };
  res.json(GetAiDiagnosticsResponse.parse(state));
});

router.post("/ai/diagnostics/test", async (req, res) => {
  const input = RunAiDiagnosticsTestBody.parse(req.body);
  const uid = userId(req);
  const startedAt = performance.now();
  const agent = await record(uid, input.agentId);
  if (agent.kind !== "agent") fail(404, "NOT_FOUND");
  const prefs = await settings(uid);
  const [recent] = await db.select({ count: sql<number>`count(*)::int` })
    .from(aiDiagnosticRuns)
    .where(and(
      eq(aiDiagnosticRuns.userId, uid),
      gte(aiDiagnosticRuns.testedAt, new Date(Date.now() - 60 * 60 * 1000)),
    ));
  if ((recent?.count ?? 0) >= MAX_RUNS_PER_HOUR) fail(429, "AI_DIAGNOSTIC_RATE_LIMIT");

  const provider = resolveAgentProvider(agent.aiProvider);
  const configured = openAIProvider.configured();
  const modelCandidates = resolveAgentChatModelCandidates(
    agent.aiModel || prefs.model,
    agent.aiFallbackModel,
  );
  let effectiveModel = modelCandidates[0] ?? "unavailable";
  let fallbackUsed = false;
  let inputTokens: number | null = null;
  let outputTokens: number | null = null;
  let failure: string | null = null;
  let status: "success" | "error" = "error";
  let currentKeyStatus: AiDiagnosticKeyStatus = keyStatus(configured, prefs.lastTest, prefs.lastTestError);

  try {
    if (!provider.supported) fail(503, "AI_PROVIDER_UNAVAILABLE");
    if (!configured) fail(503, "OPENAI_NOT_CONFIGURED");
    if (modelCandidates.length === 0) fail(503, "AI_PROVIDER_UNAVAILABLE");
    const allowedActions = validateAllowedActions(agent.allowedActions ?? []);
    if (input.testType === "crm_tool_simulation" &&
      !allowedActions.some((action) => action === "crm.opportunity.create" || action === "crm.opportunity.update")) {
      fail(400, "AI_TOOL_NOT_ENABLED");
    }

    const schema = outputSchema(input.testType, allowedActions.filter((action) =>
      action === "crm.opportunity.create" || action === "crm.opportunity.update"));
    const attempt = async (modelId: string, compact: boolean) => {
      const model = getAiModel(modelId);
      if (!model || (schema && !model.supportsStructuredOutput)) fail(400, "OPENAI_MODEL_UNAVAILABLE");
      const result = await runMetered(uid, modelId, MAX_OUTPUT_TOKENS, requestMessages(agent, input.testType, compact), {
        provider: "openai",
        tokenParameter: model.tokenParameter,
        timeoutMs: 20_000,
        responseSchema: schema,
      });
      inputTokens = (inputTokens ?? 0) + result.inputTokens;
      outputTokens = (outputTokens ?? 0) + result.outputTokens;
      validateResult(input.testType, result.content, schema, allowedActions);
    };

    let responseRetryUsed = false;
    let completed = false;
    for (let index = 0; index < modelCandidates.length; index += 1) {
      effectiveModel = modelCandidates[index]!;
      fallbackUsed = index > 0;
      try {
        await attempt(effectiveModel, index > 0);
        completed = true;
        break;
      } catch (error) {
        const code = errorCode(error);
        const modelUnavailable = code === "OPENAI_MODEL_UNAVAILABLE";
        const retryableResponse = RETRYABLE_CODES.has(code) && !responseRetryUsed;
        if (index === modelCandidates.length - 1 || (!modelUnavailable && !retryableResponse)) throw error;
        if (!modelUnavailable) responseRetryUsed = true;
      }
    }
    if (!completed) fail(503, "AI_PROVIDER_UNAVAILABLE");
    status = "success";
    failure = null;
    currentKeyStatus = "valid";
  } catch (error) {
    failure = errorCode(error);
    currentKeyStatus = failure === "OPENAI_CREDENTIALS" ? "rejected"
      : configured ? "present_unverified" : "not_configured";
  }

  const testedAt = new Date().toISOString();
  const latencyMs = Math.max(1, Math.ceil(performance.now() - startedAt));
  const run = {
    id: randomUUID(),
    userId: uid,
    agentId: agent.id,
    testType: input.testType,
    status,
    provider: provider.provider,
    model: effectiveModel,
    latencyMs,
    inputTokens,
    outputTokens,
    fallbackUsed,
    testedAt: new Date(testedAt),
    errorCode: failure,
    keyStatus: currentKeyStatus,
  };
  await db.insert(aiDiagnosticRuns).values(run);
  res.json(RunAiDiagnosticsTestResponse.parse({
    ...run,
    testedAt,
  }));
});

export default router;
