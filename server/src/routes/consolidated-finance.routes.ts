import { Router } from "express";
import { authenticateToken } from "../middleware/auth";
import { requireRoles } from "../middleware/rbac";
import { validate } from "../middleware/validate";
import { consolidatedFinanceSchema, getConsolidatedFinance } from "../controllers/consolidated-finance.controller";

/**
 * Finanzas consolidadas de todos los workspaces activos.
 * Exclusivo de superadmin. Sin resolveWorkspace: el header X-Workspace se ignora por diseño.
 */
const router = Router();
router.use(authenticateToken);

router.get("/", requireRoles("superadmin"), validate(consolidatedFinanceSchema), getConsolidatedFinance);

export default router;
