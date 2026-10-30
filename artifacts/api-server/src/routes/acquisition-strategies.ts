import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { Router, type IRouter } from "express";
import {
  acquisitionStrategies,
  db,
  workRecords,
} from "@workspace/db";
import {
  AnalyzeAcquisitionNicheBody,
  AnalyzeAcquisitionNicheResponse,
  CreateAcquisitionStrategyBody,
  CreateAcquisitionStrategyResponse,
  GetAcquisitionStrategyParams,
  GetAcquisitionStrategyResponse,
  ListAcquisitionStrategiesResponse,
  GenerateAcquisitionOffersBody,
  GenerateAcquisitionOffersResponse,
  UpdateAcquisitionStrategyBody,
  UpdateAcquisitionStrategyParams,
  UpdateAcquisitionStrategyResponse,
} from "@workspace/api-zod";
import { z } from "zod";
import { privateAccess, userId } from "../middlewares/privateAccess";
import { fail, settings, userLock } from "../lib/workspace";
import { getAiModel } from "../lib/aiModels";
import { openAIProvider, runMetered } from "../lib/aiProvider";
import { validateStructuredOutput } from "../lib/structuredOutput";
import {
  acquisitionAnalysisResponseSchema,
  acquisitionOffersResponseSchema,
  buildAcquisitionMessages,
  parseAcquisitionAnalysis,
  parseAcquisitionOffers,
} from "../lib/acquisitionStrategyAi";

const router: IRouter = Router();
router.use(privateAccess);

type StrategyData = z.infer<typeof CreateAcquisitionStrategyBody>["data"];
type StrategyRow = typeof acquisitionStrategies.$inferSelect;

function toStrategy(row: StrategyRow) {
  return GetAcquisitionStrategyResponse.parse({
    id: row.id,
    title: row.title,
    projectId: row.projectId,
    currentStep: row.currentStep,
    status: row.status,
    data: row.data,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}

async function validateLinks(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  uid: string,
  projectId: string | null,
  data: StrategyData,
  status: "draft" | "saved",
) {
  if (status === "saved" && data.niches.some(
    (niche) => niche.audienceEstimate != null && !niche.audienceSource?.trim(),
  )) fail(400, "AUDIENCE_SOURCE_REQUIRED");
  if (projectId) {
    const [project] = await tx.select({ id: workRecords.id }).from(workRecords).where(and(
      eq(workRecords.userId, uid),
      eq(workRecords.id, projectId),
      eq(workRecords.kind, "project"),
    )).limit(1);
    if (!project) fail(400, "INVALID_PROJECT_REFERENCE");
  }
  const promptRecordId = data.landingPage.promptRecordId;
  if (promptRecordId) {
    const [prompt] = await tx.select().from(workRecords).where(and(
      eq(workRecords.userId, uid),
      eq(workRecords.id, promptRecordId),
      eq(workRecords.kind, "prompt"),
    )).limit(1);
    if (!prompt) fail(400, "INVALID_PROMPT_REFERENCE");
  }
  if (status === "saved" && (!projectId || !promptRecordId || !data.landingPage.prompt.trim())) {
    fail(400, "STRATEGY_FINALIZATION_REQUIRED");
  }
}

async function persistPromptProjectLink(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  uid: string,
  promptId: string | null,
  projectId: string | null,
) {
  if (!promptId || !projectId) return;
  const [prompt] = await tx.select().from(workRecords).where(and(
    eq(workRecords.userId, uid),
    eq(workRecords.id, promptId),
    eq(workRecords.kind, "prompt"),
  )).limit(1);
  if (!prompt) fail(400, "INVALID_PROMPT_REFERENCE");
  await tx.update(workRecords).set({
    payload: { ...prompt.payload, projectId },
    updatedAt: new Date(),
  }).where(and(eq(workRecords.userId, uid), eq(workRecords.id, promptId)));
}

router.get("/acquisition-strategies", async (req, res): Promise<void> => {
  const uid = userId(req);
  const rows = await db.select().from(acquisitionStrategies)
    .where(eq(acquisitionStrategies.userId, uid))
    .orderBy(desc(acquisitionStrategies.updatedAt));
  res.json(ListAcquisitionStrategiesResponse.parse(rows.map(toStrategy)));
});

router.post("/acquisition-strategies", async (req, res): Promise<void> => {
  const input = CreateAcquisitionStrategyBody.parse(req.body);
  const uid = userId(req);
  const status = input.status ?? "draft";
  const row = await db.transaction(async (tx) => {
    await userLock(tx, uid);
    await validateLinks(tx, uid, input.projectId, input.data, status);
    const now = new Date();
    const [saved] = await tx.insert(acquisitionStrategies).values({
      userId: uid,
      id: input.id,
      projectId: input.projectId,
      title: input.title.trim(),
      currentStep: input.currentStep,
      status,
      data: input.data,
      createdAt: now,
      updatedAt: now,
    }).onConflictDoUpdate({
      target: [acquisitionStrategies.userId, acquisitionStrategies.id],
      set: {
        projectId: input.projectId,
        title: input.title.trim(),
        currentStep: input.currentStep,
        status,
        data: input.data,
        updatedAt: now,
      },
    }).returning();
    await persistPromptProjectLink(tx, uid, input.data.landingPage.promptRecordId, input.projectId);
    return saved!;
  });
  res.status(201).json(CreateAcquisitionStrategyResponse.parse(toStrategy(row)));
});

router.get("/acquisition-strategies/:strategyId", async (req, res): Promise<void> => {
  const { strategyId } = GetAcquisitionStrategyParams.parse(req.params);
  const [row] = await db.select().from(acquisitionStrategies).where(and(
    eq(acquisitionStrategies.userId, userId(req)),
    eq(acquisitionStrategies.id, strategyId),
  )).limit(1);
  if (!row) fail(404, "NOT_FOUND");
  res.json(GetAcquisitionStrategyResponse.parse(toStrategy(row!)));
});

router.put("/acquisition-strategies/:strategyId", async (req, res): Promise<void> => {
  const { strategyId } = UpdateAcquisitionStrategyParams.parse(req.params);
  const input = UpdateAcquisitionStrategyBody.parse(req.body);
  const uid = userId(req);
  const row = await db.transaction(async (tx) => {
    await userLock(tx, uid);
    const [existing] = await tx.select().from(acquisitionStrategies).where(and(
      eq(acquisitionStrategies.userId, uid),
      eq(acquisitionStrategies.id, strategyId),
    )).limit(1);
    if (!existing) fail(404, "NOT_FOUND");
    const status = input.status ?? existing!.status as "draft" | "saved";
    await validateLinks(tx, uid, input.projectId, input.data, status);
    const now = new Date();
    const [updated] = await tx.update(acquisitionStrategies).set({
      projectId: input.projectId,
      title: input.title.trim(),
      currentStep: input.currentStep,
      status,
      data: input.data,
      updatedAt: now,
    }).where(and(
      eq(acquisitionStrategies.userId, uid),
      eq(acquisitionStrategies.id, strategyId),
    )).returning();
    await persistPromptProjectLink(tx, uid, input.data.landingPage.promptRecordId, input.projectId);
    return updated!;
  });
  res.json(UpdateAcquisitionStrategyResponse.parse(toStrategy(row)));
});

async function generate(
  uid: string,
  strategyId: string,
  nicheId: string,
  task: "analysis" | "offers",
  count: number,
) {
  if (!openAIProvider.configured()) fail(503, "OPENAI_NOT_CONFIGURED");
  const [row] = await db.select().from(acquisitionStrategies).where(and(
    eq(acquisitionStrategies.userId, uid),
    eq(acquisitionStrategies.id, strategyId),
  )).limit(1);
  if (!row) fail(404, "NOT_FOUND");
  const strategy = toStrategy(row);
  const niche = strategy.data.niches.find((candidate) => candidate.id === nicheId);
  if (!niche) fail(404, "NICHE_NOT_FOUND");
  if (niche.audienceEstimate != null && !niche.audienceSource?.trim()) {
    fail(400, "AUDIENCE_SOURCE_REQUIRED");
  }
  const prefs = await settings(uid);
  const model = getAiModel(prefs.model);
  if (!model) fail(400, "OPENAI_MODEL_UNAVAILABLE");
  const messages = buildAcquisitionMessages(task, {
    niche: niche.name,
    problems: strategy.data.selectedProblems,
    customProblem: strategy.data.customProblem,
    language: prefs.language === "es" ? "es" : "it",
    count,
    audienceEstimate: niche.audienceEstimate,
    audienceSource: niche.audienceSource,
    priorAnalysis: niche.analysis?.hypotheses.join("\n"),
  });
  const responseSchema = task === "analysis"
    ? acquisitionAnalysisResponseSchema
    : acquisitionOffersResponseSchema;
  const completion = await runMetered(uid, model.id, task === "analysis" ? 1024 : 2048, messages, {
    provider: "openai",
    tokenParameter: model.tokenParameter,
    timeoutMs: 25_000,
    responseSchema,
  });
  const responseLanguage = prefs.language === "es" ? "es" : "it";
  let update: StrategyData["niches"][number]["analysis"] | { offers: StrategyData["niches"][number]["offers"] };
  try {
    if (task === "analysis") {
      update = parseAcquisitionAnalysis(JSON.parse(validateStructuredOutput(responseSchema, completion.content)), responseLanguage);
    } else {
      update = {
        offers: parseAcquisitionOffers(
          JSON.parse(validateStructuredOutput(responseSchema, completion.content)),
          count,
          responseLanguage,
        ).map((offer) => ({ ...offer, id: randomUUID() })),
      };
    }
  } catch (error) {
    if (error instanceof Error && error.message === "AI_OUTPUT_LANGUAGE_INVALID") {
      fail(502, "AI_OUTPUT_LANGUAGE_INVALID");
    }
    fail(502, "AI_OUTPUT_SCHEMA_INVALID");
  }

  const updated = await db.transaction(async (tx) => {
    await userLock(tx, uid);
    const [latest] = await tx.select().from(acquisitionStrategies).where(and(
      eq(acquisitionStrategies.userId, uid),
      eq(acquisitionStrategies.id, strategyId),
    )).limit(1);
    if (!latest) fail(404, "NOT_FOUND");
    const latestStrategy = toStrategy(latest!);
    const targetIndex = latestStrategy.data.niches.findIndex((candidate) => candidate.id === nicheId);
    if (targetIndex < 0) fail(404, "NICHE_NOT_FOUND");
    const niches = [...latestStrategy.data.niches];
    niches[targetIndex] = task === "analysis"
      ? { ...niches[targetIndex]!, analysis: update as StrategyData["niches"][number]["analysis"] }
      : { ...niches[targetIndex]!, offers: (update as { offers: StrategyData["niches"][number]["offers"] }).offers };
    const nextData: StrategyData = { ...latestStrategy.data, niches };
    const now = new Date();
    const [saved] = await tx.update(acquisitionStrategies).set({ data: nextData, updatedAt: now }).where(and(
      eq(acquisitionStrategies.userId, uid),
      eq(acquisitionStrategies.id, strategyId),
    )).returning();
    return saved!;
  });

  return {
    strategy: toStrategy(updated),
    provider: "openai" as const,
    model: model.id,
    inputTokens: completion.inputTokens,
    outputTokens: completion.outputTokens,
  };
}

router.post("/acquisition-strategies/:strategyId/analyze", async (req, res): Promise<void> => {
  const { strategyId } = GetAcquisitionStrategyParams.parse(req.params);
  const input = AnalyzeAcquisitionNicheBody.parse(req.body);
  const result = await generate(userId(req), strategyId, input.nicheId, "analysis", 0);
  res.json(AnalyzeAcquisitionNicheResponse.parse(result));
});

router.post("/acquisition-strategies/:strategyId/offers", async (req, res): Promise<void> => {
  const { strategyId } = GetAcquisitionStrategyParams.parse(req.params);
  const input = GenerateAcquisitionOffersBody.parse(req.body);
  const result = await generate(userId(req), strategyId, input.nicheId, "offers", input.count);
  res.json(GenerateAcquisitionOffersResponse.parse(result));
});

export default router;
