import { Router, type IRouter } from "express";
import healthRouter from "./health";
import authRouter from "./auth";
import recordsRouter from "./records";
import opportunitiesRouter from "./opportunities";
import activitiesRouter from "./activities";
import connectionsRouter from "./connections";
import backupRouter from "./backup";
import agentChatRouter from "./agent-chat";
import socialRouter from "./social";
import openclawRouter from "./openclaw";
import documentsRouter from "./documents";

const router: IRouter = Router();

router.use(healthRouter);
router.use(authRouter);
router.use(recordsRouter);
router.use(opportunitiesRouter);
router.use(activitiesRouter);
router.use(connectionsRouter);
router.use(backupRouter);
router.use(agentChatRouter);
router.use(socialRouter);
router.use(openclawRouter);
router.use(documentsRouter);

export default router;
