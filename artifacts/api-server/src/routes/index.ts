import { Router, type IRouter } from "express";
import healthRouter from "./health";
import recordsRouter from "./records";
import connectionsRouter from "./connections";
import backupRouter from "./backup";

const router: IRouter = Router();

router.use(healthRouter);
router.use(recordsRouter);
router.use(connectionsRouter);
router.use(backupRouter);

export default router;
