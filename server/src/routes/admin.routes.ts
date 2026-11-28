import { Router } from "express";
import { authenticateToken } from "../middleware/auth";
import { requireRoles } from "../middleware/rbac";
import { resolveWorkspace, loadWorkspaceId } from "../middleware/resolveWorkspace";
import {
  getDashboardSummary,
  getFinancialOverview,
  getFinancialProjections,
  getCajaPersonal,
  getBalanceGeneral,
  getMetricasFinancieras
} from "../controllers/admin-dashboard.controller";

const router = Router();
router.use(authenticateToken);
router.use(resolveWorkspace);
router.use(loadWorkspaceId);

// Finanzas: exclusivo de superadmin (admin normal y employee reciben 403)
// Dashboard summary con ganancias reales
router.get(
  "/dashboard/summary",
  requireRoles("superadmin"),
  getDashboardSummary
);

// Proyecciones financieras basadas en clientes activos
router.get(
  "/dashboard/projections",
  requireRoles("superadmin"),
  getFinancialProjections
);

// Vista financiera detallada
router.get(
  "/dashboard/financial-overview",
  requireRoles("superadmin"),
  getFinancialOverview
);

// Caja Personal: efectivo disponible, comprometido, por cobrar
router.get(
  "/dashboard/caja-personal",
  requireRoles("superadmin"),
  getCajaPersonal
);

// Balance General Simplificado
router.get(
  "/dashboard/balance-general",
  requireRoles("superadmin"),
  getBalanceGeneral
);

// Métricas de Salud Financiera
router.get(
  "/dashboard/metricas-financieras",
  requireRoles("superadmin"),
  getMetricasFinancieras
);

export default router;
