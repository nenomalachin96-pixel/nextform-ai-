import { Router, type IRouter } from "express";
import healthRouter from "./health";
import recordsRouter from "./records";
import connectionsRouter from "./connections";
import backupRouter from "./backup";
import agentChatRouter from "./agent-chat";
import socialRouter from "./social";
import openclawRouter from "./openclaw";

const router: IRouter = Router();

router.use(healthRouter);
router.use(recordsRouter);
router.use(connectionsRouter);
router.use(backupRouter);
router.use(agentChatRouter);
router.use(socialRouter);
router.use(openclawRouter);

export default router;
