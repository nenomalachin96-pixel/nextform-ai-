import { Router, type IRouter } from "express";
import healthRouter from "./health";
import authRouter from "./auth";
import recordsRouter from "./records";
import opportunitiesRouter from "./opportunities";
import activitiesRouter from "./activities";
import leadInboxRouter from "./lead-inbox";
import connectionsRouter from "./connections";
import promptLabRouter from "./prompt-lab";
import promptTestsRouter from "./prompt-tests";
import promptCasesRouter from "./prompt-cases";
import aiDiagnosticsRouter from "./ai-diagnostics";
import backupRouter from "./backup";
import agentChatRouter from "./agent-chat";
import socialRouter from "./social";
import documentsRouter from "./documents";
import integrationHubRouter from "./integration-hub";
import integrationOAuthRouter from "./integration-oauth";
import integrationCalendarRouter from "./integration-calendar";
import outlookSendRouter from "./outlook-send";
import integrationAutomationsRouter from "./integration-automations";
import { developerApiRouter, externalApiRouter } from "./developer-api";
import acquisitionStrategiesRouter from "./acquisition-strategies";
import businessScraperRouter from "./business-scraper";
import testDataRouter from "./test-data";
import { websiteLeadSourcesRouter, websiteLeadsRouter } from "./website-leads";
import instagramWebhookRouter from "./instagram-webhook";
import whatsappWebhookRouter from "./whatsapp-webhook";

const router: IRouter = Router();

router.use(healthRouter);
router.use(authRouter);
// Meta calls this endpoint without a user session; the route verifies Meta's
// challenge/signature and resolves ownership only from saved authorized accounts.
router.use(instagramWebhookRouter);
router.use(whatsappWebhookRouter);
// API-key endpoints authenticate themselves with Bearer tokens and must run
// before routers whose session middleware rejects unmatched requests.
router.use(externalApiRouter);
router.use(websiteLeadsRouter);
router.use(testDataRouter);
router.use(recordsRouter);
router.use(opportunitiesRouter);
router.use(activitiesRouter);
router.use(leadInboxRouter);
router.use(connectionsRouter);
router.use(promptLabRouter);
router.use(promptTestsRouter);
router.use(promptCasesRouter);
router.use(aiDiagnosticsRouter);
router.use(backupRouter);
router.use(agentChatRouter);
router.use(socialRouter);
router.use(documentsRouter);
router.use(integrationHubRouter);
router.use(integrationOAuthRouter);
router.use(outlookSendRouter);
router.use(integrationCalendarRouter);
router.use(integrationAutomationsRouter);
router.use(acquisitionStrategiesRouter);
router.use(businessScraperRouter);
router.use(developerApiRouter);
router.use(websiteLeadSourcesRouter);

export default router;
