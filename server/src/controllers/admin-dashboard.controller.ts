import { RequestHandler } from "express";
import { getScopeWorkspaceIds } from "../middleware/resolveWorkspace";

/**
 * Convenciones financieras (fuente única de verdad):
 * - Ingresos = montos efectivamente registrados como pagados en `client_payments` (por payment_date).
 *   monthly_invoices.amount_paid es un valor derivado y NO se suma a los ingresos.
 * - Costos operativos (service_operational_costs.cost_amount) se restan una sola vez (pasivos).
 * - Gastos recurrentes activos cuentan en cada mes desde su inicio.
 */

/**
 * Helper para construir filtro de workspace para queries.
 * Alcance vacío (consolidado sin workspaces o sin workspace resuelto) => AND 1=0 (nunca sin filtro).
 * `columnExpr` permite usar una expresión completa (p.ej. COALESCE(mi.workspace_id, cpw.workspace_id)).
 */
export function getWorkspaceFilterSQL(
  isConsolidated: boolean | undefined,
  workspaceId: number | null | undefined,
  accessibleIds: number[] | undefined,
  tableAlias: string = '',
  includeShared: boolean = false,
  columnExpr?: string
): { sql: string; params: any[] } {
  const prefix = tableAlias ? `${tableAlias}.` : '';
  const col = columnExpr || `${prefix}workspace_id`;

  if (!isConsolidated && workspaceId) {
    if (includeShared) {
      // Incluir items del workspace actual + items compartidos (is_shared = TRUE)
      return { sql: `AND (${col} = ? OR ${prefix}is_shared = TRUE)`, params: [workspaceId] };
    }
    return { sql: `AND ${col} = ?`, params: [workspaceId] };
  }

  if (isConsolidated && accessibleIds && accessibleIds.length > 0) {
    const placeholders = accessibleIds.map(() => '?').join(',');
    if (includeShared) {
      return { sql: `AND (${col} IN (${placeholders}) OR ${prefix}is_shared = TRUE)`, params: accessibleIds };
    }
    return { sql: `AND ${col} IN (${placeholders})`, params: accessibleIds };
  }

  return { sql: 'AND 1=0', params: [] };
}

/** Workspace efectivo de una factura (las generadas por el scheduler pueden no tener workspace_id). */
const INVOICE_WS = 'COALESCE(mi.workspace_id, cpw.workspace_id)';
const INVOICE_WS_JOIN = 'LEFT JOIN clients_profiles cpw ON cpw.user_id = mi.client_user_id';
/** Workspace efectivo de un costo operativo (filas antiguas sin workspace_id usan el del cliente). */
const SOC_WS = 'COALESCE(soc.workspace_id, cps.workspace_id)';
const SOC_WS_JOIN = 'LEFT JOIN clients_profiles cps ON cps.user_id = soc.client_user_id';

/** Lista de los 12 meses consecutivos que terminan en (year, month). */
export function lastTwelveMonths(year: number, month: number): Array<{ year: number; month: number; key: string }> {
  const out: Array<{ year: number; month: number; key: string }> = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(Date.UTC(year, month - 1 - i, 1));
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth() + 1;
    out.push({ year: y, month: m, key: `${y}-${String(m).padStart(2, '0')}` });
  }
  return out;
}

/** Primer día (YYYY-MM-DD) del mes indicado; acepta meses fuera de rango (se normalizan). */
export function firstDayOf(year: number, month: number): string {
  const d = new Date(Date.UTC(year, month - 1, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

function parsePeriod(req: any): { year: number; month: number } {
  const now = new Date();
  const y = parseInt(req.query.year);
  const m = parseInt(req.query.month);
  return {
    year: Number.isFinite(y) && y > 1999 ? y : now.getFullYear(),
    month: Number.isFinite(m) && m >= 1 && m <= 12 ? m : now.getMonth() + 1,
  };
}

function todayISO(): string {
  return new Date().toISOString().split('T')[0];
}

/**
 * GET /api/admin/dashboard/summary
 * Resumen del periodo: ingresos (client_payments) + externos - gastos - costos operativos.
 */
export const getDashboardSummary: RequestHandler = async (req: any, res: any) => {
  const { year: currentYear, month: currentMonth } = parsePeriod(req);

  const isConsolidated = req.isConsolidatedView;
  const workspaceId = req.workspaceId;
  const accessibleIds: number[] = isConsolidated ? await getScopeWorkspaceIds(req) : [];

  const wsFilterPayments = getWorkspaceFilterSQL(isConsolidated, workspaceId, accessibleIds, 'pay');
  const wsFilterInvoices = getWorkspaceFilterSQL(isConsolidated, workspaceId, accessibleIds, '', false, INVOICE_WS);
  const wsFilterExpenses = getWorkspaceFilterSQL(isConsolidated, workspaceId, accessibleIds, '', true); // Incluir gastos compartidos
  const wsFilterSOC = getWorkspaceFilterSQL(isConsolidated, workspaceId, accessibleIds, '', false, SOC_WS);
  const wsFilterUsers = getWorkspaceFilterSQL(isConsolidated, workspaceId, accessibleIds, 'cp');
  const wsFilterInfractions = getWorkspaceFilterSQL(isConsolidated, workspaceId, accessibleIds, '');
  const wsFilterExternal = getWorkspaceFilterSQL(isConsolidated, workspaceId, accessibleIds, 'ei');

  const periodStart = firstDayOf(currentYear, currentMonth);
  const periodEnd = firstDayOf(currentYear, currentMonth + 1);

  try {
    // ========== ACTIVOS (INGRESOS REALES) ==========

    // 1. Ingresos por pagos registrados en el mes (fuente única: client_payments)
    const [paidServices]: any = await req.db.query(
      `SELECT COALESCE(SUM(pay.amount), 0) as total_paid
       FROM client_payments pay
       WHERE pay.payment_date >= ? AND pay.payment_date < ?
       ${wsFilterPayments.sql}`,
      [periodStart, periodEnd, ...wsFilterPayments.params]
    );

    // 2. Ingresos externos (otros negocios, inversiones, etc.)
    const [externalIncomes]: any = await req.db.query(
      `SELECT
        COALESCE(SUM(ei.amount), 0) as total_external
       FROM external_incomes ei
       WHERE ei.income_date >= ? AND ei.income_date < ?
       ${wsFilterExternal.sql}`,
      [periodStart, periodEnd, ...wsFilterExternal.params]
    );

    const totalActivos = Number(paidServices[0].total_paid || 0) + Number(externalIncomes[0].total_external || 0);

    // ========== PASIVOS (GASTOS) ==========

    // 1. Gastos únicos del mes
    const [oneTimeExpenses]: any = await req.db.query(
      `SELECT
        COALESCE(SUM(amount), 0) as total
       FROM expenses
       WHERE expense_year = ? AND expense_month = ?
       AND expense_type = 'one_time'
       AND is_active = TRUE
       ${wsFilterExpenses.sql}`,
      [currentYear, currentMonth, ...wsFilterExpenses.params]
    );

    // 2. Gastos recurrentes activos (se cuentan cada mes)
    const [recurringExpenses]: any = await req.db.query(
      `SELECT
        COALESCE(SUM(amount), 0) as total
       FROM expenses
       WHERE expense_type = 'monthly_recurring'
       AND is_active = TRUE
       AND (expense_year < ? OR (expense_year = ? AND expense_month <= ?))
       ${wsFilterExpenses.sql}`,
      [currentYear, currentYear, currentMonth, ...wsFilterExpenses.params]
    );

    // 3. Costos operativos de servicios (se restan una sola vez)
    const [operationalCosts]: any = await req.db.query(
      `SELECT
        COALESCE(SUM(soc.cost_amount), 0) as total_costs
       FROM service_operational_costs soc ${SOC_WS_JOIN}
       WHERE soc.cost_date >= ? AND soc.cost_date < ?
       ${wsFilterSOC.sql}`,
      [periodStart, periodEnd, ...wsFilterSOC.params]
    );

    const totalPasivos = Number(oneTimeExpenses[0].total || 0) + Number(recurringExpenses[0].total || 0) + Number(operationalCosts[0].total_costs || 0);

    // ========== GANANCIA NETA ==========
    const gananciaNeta = totalActivos - totalPasivos;

    // ========== DEUDAS PENDIENTES ==========
    const [pendingDebts]: any = await req.db.query(
      `SELECT
        COALESCE(SUM(mi.balance), 0) as total_debt
       FROM monthly_invoices mi
       ${INVOICE_WS_JOIN}
       WHERE mi.payment_status IN ('pending', 'partial', 'overdue', 'deferred_next_month')
       ${wsFilterInvoices.sql}`,
      [...wsFilterInvoices.params]
    );

    // ========== CLIENTES AL DÍA ==========
    const [clientsUpToDate]: any = await req.db.query(
      `SELECT
        COUNT(DISTINCT mi.client_user_id) as count
       FROM monthly_invoices mi
       ${INVOICE_WS_JOIN}
       WHERE mi.invoice_year = ? AND mi.invoice_month = ?
       AND mi.payment_status = 'paid'
       ${wsFilterInvoices.sql}`,
      [currentYear, currentMonth, ...wsFilterInvoices.params]
    );

    // ========== TOTAL CLIENTES ACTIVOS ==========
    const [totalClients]: any = await req.db.query(
      `SELECT
        COUNT(*) as count
       FROM users u
       LEFT JOIN clients_profiles cp ON cp.user_id = u.id
       WHERE u.role = 'client'
       AND u.is_active = TRUE
       AND u.services_disabled_by_infractions = FALSE
       ${wsFilterUsers.sql}`,
      [...wsFilterUsers.params]
    );

    // ========== INFRACCIONES ACTIVAS ==========
    const [activeInfractions]: any = await req.db.query(
      `SELECT
        COUNT(*) as count
       FROM client_infractions
       WHERE is_active = TRUE
       ${wsFilterInfractions.sql}`,
      [...wsFilterInfractions.params]
    );

    // ========== SALDOS A FAVOR DE CLIENTES (CAPITAL COMPROMETIDO) ==========
    const [clientBalances]: any = await req.db.query(
      `SELECT
        COALESCE(SUM(cp.account_balance), 0) as total_balances
       FROM clients_profiles cp
       JOIN users u ON u.id = cp.user_id
       WHERE u.role = 'client'
       AND u.is_active = TRUE
       AND cp.account_balance > 0
       ${wsFilterUsers.sql}`,
      [...wsFilterUsers.params]
    );

    // ========== INGRESOS POR MES (12 meses que terminan en el periodo) ==========
    const months = lastTwelveMonths(currentYear, currentMonth);
    const [incomeRows]: any = await req.db.query(
      `SELECT YEAR(pay.payment_date) as y, MONTH(pay.payment_date) as m, COALESCE(SUM(pay.amount), 0) as income
       FROM client_payments pay
       WHERE pay.payment_date >= ? AND pay.payment_date < ?
       ${wsFilterPayments.sql}
       GROUP BY YEAR(pay.payment_date), MONTH(pay.payment_date)`,
      [firstDayOf(months[0].year, months[0].month), periodEnd, ...wsFilterPayments.params]
    );
    const incomeMap = new Map<string, number>();
    for (const r of incomeRows || []) {
      incomeMap.set(`${r.y}-${String(r.m).padStart(2, '0')}`, Number(r.income || 0));
    }
    const incomeByMonth = months.map((mm) => ({ month: mm.key, income: incomeMap.get(mm.key) || 0 }));

    // ========== RESUMEN POR CATEGORÍA DE GASTOS (mismo criterio que los totales) ==========
    const [expensesByCategory] = await req.db.query(
      `SELECT
        COALESCE(category, 'Sin categoría') as category,
        SUM(amount) as total
       FROM expenses
       WHERE is_active = TRUE
       AND (
         (expense_type = 'one_time' AND expense_year = ? AND expense_month = ?)
         OR (expense_type = 'monthly_recurring' AND (expense_year < ? OR (expense_year = ? AND expense_month <= ?)))
       )
       ${wsFilterExpenses.sql}
       GROUP BY COALESCE(category, 'Sin categoría')
       ORDER BY total DESC
       LIMIT 5`,
      [currentYear, currentMonth, currentYear, currentYear, currentMonth, ...wsFilterExpenses.params]
    );

    // ========== RESPUESTA ==========
    res.json({
      period: {
        year: currentYear,
        month: currentMonth
      },
      totals: {
        activos: parseFloat(totalActivos.toFixed(2)),
        pasivos: parseFloat(totalPasivos.toFixed(2)),
        gananciaNeta: parseFloat(gananciaNeta.toFixed(2)),
        deudas: parseFloat(Number(pendingDebts[0].total_debt || 0).toFixed(2)),
        saldosClientes: parseFloat(Number(clientBalances[0].total_balances || 0).toFixed(2)),
        clientesAlDia: Number(clientsUpToDate[0].count || 0),
        clientes: Number(totalClients[0].count || 0),
        infraccionesActivas: Number(activeInfractions[0].count || 0)
      },
      breakdown: {
        activos: {
          serviciosPagados: Number(paidServices[0].total_paid || 0),
          ingresosExternos: Number(externalIncomes[0].total_external || 0)
        },
        pasivos: {
          gastosUnicos: Number(oneTimeExpenses[0].total || 0),
          gastosRecurrentes: Number(recurringExpenses[0].total || 0),
          costosOperacionales: Number(operationalCosts[0].total_costs || 0)
        }
      },
      incomeByMonth,
      expensesByCategory
    });
  } catch (error) {
    console.error('Error obteniendo resumen del dashboard:', error);
    res.status(500).json({ error: 'Error al obtener resumen del dashboard' });
  }
};

/**
 * GET /api/admin/dashboard/projections
 * Obtener proyecciones financieras basadas en clientes activos y sus servicios
 */
export const getFinancialProjections: RequestHandler = async (req: any, res: any) => {
  const { year, month } = req.query;
  const currentYear = year ? parseInt(year) : new Date().getFullYear();
  const currentMonth = month ? parseInt(month) : new Date().getMonth() + 1;

  // Obtener filtro de workspace
  const isConsolidated = req.isConsolidatedView;
  const workspaceId = req.workspaceId;
  const accessibleIds: number[] = isConsolidated ? await getScopeWorkspaceIds(req) : [];

  // Filtros para diferentes tablas
  const wsFilterCP = getWorkspaceFilterSQL(isConsolidated, workspaceId, accessibleIds, 'cp');
  const wsFilterExpenses = getWorkspaceFilterSQL(isConsolidated, workspaceId, accessibleIds, '', true);

  try {
    // ========== INGRESOS PROYECTADOS ==========

    // 1. Ingresos de servicios individuales activos
    const [individualServices]: any = await req.db.query(
      `SELECT
        COALESCE(SUM(COALESCE(cs.custom_price, s.default_price)), 0) as total_income
       FROM client_services cs
       INNER JOIN services s ON s.id = cs.service_id
       INNER JOIN users u ON u.id = cs.client_user_id
       LEFT JOIN clients_profiles cp ON cp.user_id = u.id
       WHERE cs.status = 'active'
       AND u.is_active = TRUE
       AND u.services_disabled_by_infractions = FALSE
       ${wsFilterCP.sql}`,
      [...wsFilterCP.params]
    );

    // 2. Ingresos de bundles activos (clientes con bundles asignados)
    const [bundleIncome]: any = await req.db.query(
      `SELECT
        COALESCE(SUM(COALESCE(cb.custom_price, sb.bundle_price)), 0) as total_income
       FROM client_bundles cb
       INNER JOIN service_bundles sb ON sb.id = cb.bundle_id
       INNER JOIN users u ON u.id = cb.client_user_id
       LEFT JOIN clients_profiles cp ON cp.user_id = u.id
       WHERE cb.status = 'active'
       AND sb.is_active = TRUE
       AND u.is_active = TRUE
       AND u.services_disabled_by_infractions = FALSE
       ${wsFilterCP.sql}`,
      [...wsFilterCP.params]
    );

    const totalIngresosProyectados = Number(individualServices[0].total_income || 0) + Number(bundleIncome[0].total_income || 0);

    // ========== GASTOS PROYECTADOS ==========

    // 1. Gastos operativos de servicios con costos operativos
    const [bundleOperationalCosts]: any = await req.db.query(
      `SELECT
        COALESCE(SUM(s.operational_cost_amount), 0) as total_costs
       FROM client_services cs
       INNER JOIN services s ON s.id = cs.service_id
       INNER JOIN users u ON u.id = cs.client_user_id
       LEFT JOIN clients_profiles cp ON cp.user_id = u.id
       WHERE cs.status = 'active'
       AND s.has_operational_cost = TRUE
       AND u.is_active = TRUE
       AND u.services_disabled_by_infractions = FALSE
       ${wsFilterCP.sql}`,
      [...wsFilterCP.params]
    );

    // 2. Gastos recurrentes mensuales activos
    const [recurringExpenses]: any = await req.db.query(
      `SELECT
        COALESCE(SUM(amount), 0) as total
       FROM expenses
       WHERE expense_type = 'monthly_recurring'
       AND is_active = TRUE
       AND (expense_year < ? OR (expense_year = ? AND expense_month <= ?))
       ${wsFilterExpenses.sql}`,
      [currentYear, currentYear, currentMonth, ...wsFilterExpenses.params]
    );

    // 3. Gastos únicos del mes
    const [oneTimeExpenses]: any = await req.db.query(
      `SELECT
        COALESCE(SUM(amount), 0) as total
       FROM expenses
       WHERE expense_year = ? AND expense_month = ?
       AND expense_type = 'one_time'
       AND is_active = TRUE
       ${wsFilterExpenses.sql}`,
      [currentYear, currentMonth, ...wsFilterExpenses.params]
    );

    const totalGastosProyectados =
      Number(bundleOperationalCosts[0].total_costs || 0) +
      Number(recurringExpenses[0].total || 0) +
      Number(oneTimeExpenses[0].total || 0);

    // ========== GANANCIA PROYECTADA ==========
    const gananciaProyectada = totalIngresosProyectados - totalGastosProyectados;

    // ========== DESGLOSE DE CLIENTES Y SERVICIOS ==========
    // Subconsultas agregadas por cliente (evita el fan-out de JOIN servicios x bundles)
    const [clientBreakdown] = await req.db.query(
      `SELECT
        u.id,
        u.full_name,
        COALESCE(svc.services_count, 0) as services_count,
        COALESCE(bnd.bundles_count, 0) as bundles_count,
        COALESCE(svc.income, 0) as individual_services_income,
        COALESCE(bnd.income, 0) as bundle_income,
        COALESCE(svc.op_costs, 0) as bundle_costs
       FROM users u
       LEFT JOIN clients_profiles cp ON cp.user_id = u.id
       LEFT JOIN (
         SELECT cs.client_user_id,
                COUNT(*) as services_count,
                SUM(COALESCE(cs.custom_price, s.default_price)) as income,
                SUM(CASE WHEN s.has_operational_cost = TRUE THEN COALESCE(s.operational_cost_amount, 0) ELSE 0 END) as op_costs
           FROM client_services cs
           JOIN services s ON s.id = cs.service_id
          WHERE cs.status = 'active'
          GROUP BY cs.client_user_id
       ) svc ON svc.client_user_id = u.id
       LEFT JOIN (
         SELECT cb.client_user_id,
                COUNT(*) as bundles_count,
                SUM(COALESCE(cb.custom_price, sb.bundle_price)) as income
           FROM client_bundles cb
           JOIN service_bundles sb ON sb.id = cb.bundle_id AND sb.is_active = TRUE
          WHERE cb.status = 'active'
          GROUP BY cb.client_user_id
       ) bnd ON bnd.client_user_id = u.id
       WHERE u.role = 'client'
       AND u.is_active = TRUE
       AND u.services_disabled_by_infractions = FALSE
       ${wsFilterCP.sql}
       ORDER BY u.full_name ASC`,
      [...wsFilterCP.params]
    );

    res.json({
      period: {
        year: currentYear,
        month: currentMonth
      },
      projections: {
        totalIngresos: parseFloat(totalIngresosProyectados.toFixed(2)),
        totalGastos: parseFloat(totalGastosProyectados.toFixed(2)),
        gananciaProyectada: parseFloat(gananciaProyectada.toFixed(2))
      },
      breakdown: {
        ingresos: {
          serviciosIndividuales: Number(individualServices[0].total_income || 0),
          bundles: Number(bundleIncome[0].total_income || 0)
        },
        gastos: {
          costosOperacionalesBundles: Number(bundleOperationalCosts[0].total_costs || 0),
          gastosRecurrentes: Number(recurringExpenses[0].total || 0),
          gastosUnicos: Number(oneTimeExpenses[0].total || 0)
        }
      },
      clientBreakdown
    });
  } catch (error) {
    console.error('Error obteniendo proyecciones financieras:', error);
    res.status(500).json({ error: 'Error al obtener proyecciones financieras' });
  }
};

/**
 * GET /api/admin/dashboard/financial-overview
 * Vista financiera mensual (ingresos desde client_payments; gastos con recurrentes por mes)
 */
export const getFinancialOverview: RequestHandler = async (req: any, res: any) => {
  const { startYear, startMonth, endYear, endMonth } = req.query;

  const isConsolidated = req.isConsolidatedView;
  const workspaceId = req.workspaceId;
  const accessibleIds: number[] = isConsolidated ? await getScopeWorkspaceIds(req) : [];

  const wsFilterPayments = getWorkspaceFilterSQL(isConsolidated, workspaceId, accessibleIds, 'pay');
  const wsFilterExpenses = getWorkspaceFilterSQL(isConsolidated, workspaceId, accessibleIds, '', true);

  try {
    // Por defecto, últimos 12 meses
    const end = new Date();
    const start = new Date(end.getFullYear(), end.getMonth() - 11, 1);

    const sYear = startYear ? parseInt(startYear) : start.getFullYear();
    const sMonth = startMonth ? parseInt(startMonth) : start.getMonth() + 1;
    const eYear = endYear ? parseInt(endYear) : end.getFullYear();
    const eMonth = endMonth ? parseInt(endMonth) : end.getMonth() + 1;

    const [monthlyIncome] = await req.db.query(
      `SELECT
        YEAR(pay.payment_date) as year,
        MONTH(pay.payment_date) as month,
        COALESCE(SUM(pay.amount), 0) as income
       FROM client_payments pay
       WHERE pay.payment_date >= ? AND pay.payment_date < ?
       ${wsFilterPayments.sql}
       GROUP BY YEAR(pay.payment_date), MONTH(pay.payment_date)
       ORDER BY year ASC, month ASC`,
      [firstDayOf(sYear, sMonth), firstDayOf(eYear, eMonth + 1), ...wsFilterPayments.params]
    );

    // Gastos: únicos por su mes + recurrentes activos en cada mes desde su inicio
    const [expenseRows]: any = await req.db.query(
      `SELECT expense_type, expense_year, expense_month, amount
       FROM expenses
       WHERE is_active = TRUE
       AND (expense_year < ? OR (expense_year = ? AND expense_month <= ?))
       ${wsFilterExpenses.sql}`,
      [eYear, eYear, eMonth, ...wsFilterExpenses.params]
    );
    const monthlyExpenses: Array<{ year: number; month: number; expenses: number }> = [];
    const startIdx = sYear * 12 + (sMonth - 1);
    const endIdx = eYear * 12 + (eMonth - 1);
    for (let idx = startIdx; idx <= endIdx; idx++) {
      const y = Math.floor(idx / 12);
      const m = (idx % 12) + 1;
      let total = 0;
      for (const e of expenseRows || []) {
        const eIdx = Number(e.expense_year) * 12 + (Number(e.expense_month) - 1);
        if (e.expense_type === 'one_time' ? eIdx === idx : eIdx <= idx) total += Number(e.amount || 0);
      }
      if (total !== 0) monthlyExpenses.push({ year: y, month: m, expenses: parseFloat(total.toFixed(2)) });
    }

    res.json({
      period: {
        start: { year: sYear, month: sMonth },
        end: { year: eYear, month: eMonth }
      },
      monthlyIncome,
      monthlyExpenses
    });
  } catch (error) {
    console.error('Error obteniendo vista financiera:', error);
    res.status(500).json({ error: 'Error al obtener vista financiera' });
  }
};

/** Expresión SQL: total histórico de un gasto (recurrente = monto x meses transcurridos desde su inicio). */
const EXPENSE_HISTORIC_TOTAL = `CASE
  WHEN expense_type = 'monthly_recurring'
    THEN amount * GREATEST(0, (YEAR(CURDATE()) * 12 + MONTH(CURDATE())) - (expense_year * 12 + expense_month) + 1)
  ELSE amount END`;

/**
 * GET /api/admin/dashboard/caja-personal
 * Vista de Caja Personal (HISTÓRICA al día de hoy, no depende del periodo seleccionado)
 */
export const getCajaPersonal: RequestHandler = async (req: any, res: any) => {
  const isConsolidated = req.isConsolidatedView;
  const workspaceId = req.workspaceId;
  const accessibleIds: number[] = isConsolidated ? await getScopeWorkspaceIds(req) : [];

  const wsFilterPayments = getWorkspaceFilterSQL(isConsolidated, workspaceId, accessibleIds, 'pay');
  const wsFilterExpenses = getWorkspaceFilterSQL(isConsolidated, workspaceId, accessibleIds, '', true);
  const wsFilterInvoices = getWorkspaceFilterSQL(isConsolidated, workspaceId, accessibleIds, '', false, INVOICE_WS);
  const wsFilterBalances = getWorkspaceFilterSQL(isConsolidated, workspaceId, accessibleIds, 'cp');
  const wsFilterExternal = getWorkspaceFilterSQL(isConsolidated, workspaceId, accessibleIds, 'ei');
  const wsFilterSOC = getWorkspaceFilterSQL(isConsolidated, workspaceId, accessibleIds, '', false, SOC_WS);

  try {
    // ========== ENTRADAS DE EFECTIVO (histórico total) ==========
    const [totalPayments]: any = await req.db.query(`
      SELECT COALESCE(SUM(pay.amount), 0) as total
      FROM client_payments pay
      WHERE pay.payment_date <= CURDATE() ${wsFilterPayments.sql}
    `, [...wsFilterPayments.params]);

    const [totalExternalIncomes]: any = await req.db.query(`
      SELECT COALESCE(SUM(amount), 0) as total
      FROM external_incomes ei
      WHERE ei.income_date <= CURDATE() ${wsFilterExternal.sql}
    `, [...wsFilterExternal.params]);

    // ========== SALIDAS DE EFECTIVO ==========
    const [totalExpenses]: any = await req.db.query(`
      SELECT COALESCE(SUM(${EXPENSE_HISTORIC_TOTAL}), 0) as total
      FROM expenses
      WHERE is_active = TRUE ${wsFilterExpenses.sql}
    `, [...wsFilterExpenses.params]);

    const [totalOpCosts]: any = await req.db.query(`
      SELECT COALESCE(SUM(soc.cost_amount), 0) as total
      FROM service_operational_costs soc ${SOC_WS_JOIN}
      WHERE soc.cost_date <= CURDATE() ${wsFilterSOC.sql}
    `, [...wsFilterSOC.params]);

    // ========== COMPROMETIDO (saldos a favor de clientes) ==========
    const [clientBalances]: any = await req.db.query(`
      SELECT COALESCE(SUM(cp.account_balance), 0) as total
      FROM clients_profiles cp
      JOIN users u ON u.id = cp.user_id
      WHERE u.role = 'client' AND cp.account_balance > 0
      ${wsFilterBalances.sql}
    `, [...wsFilterBalances.params]);

    // ========== POR COBRAR (facturas pendientes) ==========
    const [pendingInvoices]: any = await req.db.query(`
      SELECT
        COALESCE(SUM(mi.balance), 0) as total,
        COUNT(*) as count
      FROM monthly_invoices mi
      ${INVOICE_WS_JOIN}
      WHERE mi.payment_status IN ('pending', 'partial', 'overdue')
      ${wsFilterInvoices.sql}
    `, [...wsFilterInvoices.params]);

    // ========== CÁLCULOS ==========
    const entradas = Number(totalPayments[0].total) + Number(totalExternalIncomes[0].total);
    const gastos = Number(totalExpenses[0].total);
    const costosOperativos = Number(totalOpCosts[0].total);
    const salidas = gastos + costosOperativos;
    const comprometido = Number(clientBalances[0].total);
    const porCobrar = Number(pendingInvoices[0].total);

    // Efectivo total = lo que físicamente tienes; disponible = total - comprometido
    const efectivoTotal = entradas - salidas;
    const efectivoDisponible = efectivoTotal - comprometido;

    res.json({
      historico: true,
      asOf: todayISO(),
      resumen: {
        efectivoTotal: parseFloat(efectivoTotal.toFixed(2)),
        efectivoDisponible: parseFloat(efectivoDisponible.toFixed(2)),
        comprometido: parseFloat(comprometido.toFixed(2)),
        porCobrar: parseFloat(porCobrar.toFixed(2)),
        facturasPendientes: Number(pendingInvoices[0].count)
      },
      detalle: {
        entradas: {
          pagosClientes: parseFloat(Number(totalPayments[0].total).toFixed(2)),
          ingresosExternos: parseFloat(Number(totalExternalIncomes[0].total).toFixed(2)),
          total: parseFloat(entradas.toFixed(2))
        },
        salidas: {
          gastos: parseFloat(gastos.toFixed(2)),
          costosOperativos: parseFloat(costosOperativos.toFixed(2)),
          total: parseFloat(salidas.toFixed(2))
        }
      }
    });
  } catch (error) {
    console.error('Error obteniendo caja personal:', error);
    res.status(500).json({ error: 'Error al obtener caja personal' });
  }
};

/**
 * GET /api/admin/dashboard/balance-general
 * Balance General Simplificado (HISTÓRICO al día de hoy): Activos - Pasivos = Patrimonio
 */
export const getBalanceGeneral: RequestHandler = async (req: any, res: any) => {
  const isConsolidated = req.isConsolidatedView;
  const workspaceId = req.workspaceId;
  const accessibleIds: number[] = isConsolidated ? await getScopeWorkspaceIds(req) : [];

  const wsFilterPayments = getWorkspaceFilterSQL(isConsolidated, workspaceId, accessibleIds, 'pay');
  const wsFilterExpenses = getWorkspaceFilterSQL(isConsolidated, workspaceId, accessibleIds, '', true);
  const wsFilterInvoices = getWorkspaceFilterSQL(isConsolidated, workspaceId, accessibleIds, '', false, INVOICE_WS);
  const wsFilterBalances = getWorkspaceFilterSQL(isConsolidated, workspaceId, accessibleIds, 'cp');
  const wsFilterExternal = getWorkspaceFilterSQL(isConsolidated, workspaceId, accessibleIds, 'ei');
  const wsFilterSOC = getWorkspaceFilterSQL(isConsolidated, workspaceId, accessibleIds, '', false, SOC_WS);

  try {
    // ========== ACTIVOS ==========
    const [payments]: any = await req.db.query(`
      SELECT COALESCE(SUM(pay.amount), 0) as total FROM client_payments pay
      WHERE pay.payment_date <= CURDATE() ${wsFilterPayments.sql}
    `, [...wsFilterPayments.params]);

    const [externalInc]: any = await req.db.query(`
      SELECT COALESCE(SUM(amount), 0) as total FROM external_incomes ei
      WHERE ei.income_date <= CURDATE() ${wsFilterExternal.sql}
    `, [...wsFilterExternal.params]);

    const [expenses]: any = await req.db.query(`
      SELECT COALESCE(SUM(${EXPENSE_HISTORIC_TOTAL}), 0) as total FROM expenses WHERE is_active = TRUE ${wsFilterExpenses.sql}
    `, [...wsFilterExpenses.params]);

    const [opCosts]: any = await req.db.query(`
      SELECT COALESCE(SUM(soc.cost_amount), 0) as total FROM service_operational_costs soc ${SOC_WS_JOIN}
      WHERE soc.cost_date <= CURDATE() ${wsFilterSOC.sql}
    `, [...wsFilterSOC.params]);

    const efectivo = Number(payments[0].total) + Number(externalInc[0].total) - Number(expenses[0].total) - Number(opCosts[0].total);

    // Cuentas por cobrar (facturas pendientes)
    const [receivables]: any = await req.db.query(`
      SELECT COALESCE(SUM(mi.balance), 0) as total FROM monthly_invoices mi
      ${INVOICE_WS_JOIN}
      WHERE mi.payment_status IN ('pending', 'partial', 'overdue') ${wsFilterInvoices.sql}
    `, [...wsFilterInvoices.params]);

    const cuentasPorCobrar = Number(receivables[0].total);
    const totalActivos = efectivo + cuentasPorCobrar;

    // ========== PASIVOS ==========
    const [clientBal]: any = await req.db.query(`
      SELECT COALESCE(SUM(cp.account_balance), 0) as total
      FROM clients_profiles cp
      JOIN users u ON u.id = cp.user_id
      WHERE u.role = 'client' AND cp.account_balance > 0 ${wsFilterBalances.sql}
    `, [...wsFilterBalances.params]);

    const saldosClientes = Number(clientBal[0].total);
    const totalPasivos = saldosClientes;

    // ========== PATRIMONIO ==========
    const patrimonio = totalActivos - totalPasivos;

    res.json({
      historico: true,
      asOf: todayISO(),
      activos: {
        efectivo: parseFloat(efectivo.toFixed(2)),
        cuentasPorCobrar: parseFloat(cuentasPorCobrar.toFixed(2)),
        total: parseFloat(totalActivos.toFixed(2))
      },
      pasivos: {
        saldosClientesPrepagados: parseFloat(saldosClientes.toFixed(2)),
        total: parseFloat(totalPasivos.toFixed(2))
      },
      patrimonio: parseFloat(patrimonio.toFixed(2)),
      ecuacion: `Activos (${totalActivos.toFixed(2)}) - Pasivos (${totalPasivos.toFixed(2)}) = Patrimonio (${patrimonio.toFixed(2)})`
    });
  } catch (error) {
    console.error('Error obteniendo balance general:', error);
    res.status(500).json({ error: 'Error al obtener balance general' });
  }
};

/**
 * GET /api/admin/dashboard/metricas-financieras?year=&month=
 * Métricas de Salud Financiera del periodo seleccionado.
 * El aging de cuentas por cobrar es una foto al día de hoy (asOf).
 */
export const getMetricasFinancieras: RequestHandler = async (req: any, res: any) => {
  const { year: pYear, month: pMonth } = parsePeriod(req);
  const isConsolidated = req.isConsolidatedView;
  const workspaceId = req.workspaceId;
  const accessibleIds: number[] = isConsolidated ? await getScopeWorkspaceIds(req) : [];

  const wsFilterInvoices = getWorkspaceFilterSQL(isConsolidated, workspaceId, accessibleIds, '', false, INVOICE_WS);
  const wsFilterPayments = getWorkspaceFilterSQL(isConsolidated, workspaceId, accessibleIds, 'pay');
  const wsFilterExternal = getWorkspaceFilterSQL(isConsolidated, workspaceId, accessibleIds, 'ei');
  const wsFilterExpenses = getWorkspaceFilterSQL(isConsolidated, workspaceId, accessibleIds, '', true);
  const wsFilterSOC = getWorkspaceFilterSQL(isConsolidated, workspaceId, accessibleIds, '', false, SOC_WS);

  const periodStart = firstDayOf(pYear, pMonth);
  const periodEnd = firstDayOf(pYear, pMonth + 1);
  const months = lastTwelveMonths(pYear, pMonth);

  try {
    // ========== RATIO DE COBRANZA (facturas del periodo) ==========
    const [invoiceTotals]: any = await req.db.query(`
      SELECT
        COALESCE(SUM(mi.total_due), 0) as facturado,
        COALESCE(SUM(mi.amount_paid), 0) as cobrado
      FROM monthly_invoices mi
      ${INVOICE_WS_JOIN}
      WHERE mi.invoice_year = ? AND mi.invoice_month = ? ${wsFilterInvoices.sql}
    `, [pYear, pMonth, ...wsFilterInvoices.params]);

    const facturado = Number(invoiceTotals[0].facturado);
    const cobrado = Number(invoiceTotals[0].cobrado);
    const ratioCobranza = facturado > 0 ? (cobrado / facturado) * 100 : 0;

    // ========== DÍAS PROMEDIO DE COBRO (facturas del periodo pagadas) ==========
    const [avgDays]: any = await req.db.query(`
      SELECT AVG(DATEDIFF(mi.payment_registered_at, mi.created_at)) as promedio
      FROM monthly_invoices mi
      ${INVOICE_WS_JOIN}
      WHERE mi.payment_status = 'paid'
      AND mi.payment_registered_at IS NOT NULL
      AND mi.invoice_year = ? AND mi.invoice_month = ?
      ${wsFilterInvoices.sql}
    `, [pYear, pMonth, ...wsFilterInvoices.params]);

    const diasPromedioCobro = Math.round(Number(avgDays[0].promedio || 0));

    // ========== CLIENTES MOROSOS VS AL DÍA (periodo) ==========
    const [clientStatus]: any = await req.db.query(`
      SELECT
        COUNT(DISTINCT CASE WHEN mi.payment_status IN ('pending', 'partial', 'overdue') THEN mi.client_user_id END) as morosos,
        COUNT(DISTINCT CASE WHEN mi.payment_status = 'paid' THEN mi.client_user_id END) as al_dia
      FROM monthly_invoices mi
      ${INVOICE_WS_JOIN}
      WHERE mi.invoice_year = ? AND mi.invoice_month = ?
      ${wsFilterInvoices.sql}
    `, [pYear, pMonth, ...wsFilterInvoices.params]);

    // ========== MARGEN DE GANANCIA (periodo, mismas fórmulas que el resumen) ==========
    const [income]: any = await req.db.query(`
      SELECT COALESCE(SUM(pay.amount), 0) as total
      FROM client_payments pay
      WHERE pay.payment_date >= ? AND pay.payment_date < ? ${wsFilterPayments.sql}
    `, [periodStart, periodEnd, ...wsFilterPayments.params]);

    const [external]: any = await req.db.query(`
      SELECT COALESCE(SUM(ei.amount), 0) as total
      FROM external_incomes ei
      WHERE ei.income_date >= ? AND ei.income_date < ? ${wsFilterExternal.sql}
    `, [periodStart, periodEnd, ...wsFilterExternal.params]);

    const [expense]: any = await req.db.query(`
      SELECT COALESCE(SUM(amount), 0) as total
      FROM expenses
      WHERE is_active = TRUE
      AND (
        (expense_type = 'one_time' AND expense_year = ? AND expense_month = ?)
        OR (expense_type = 'monthly_recurring' AND (expense_year < ? OR (expense_year = ? AND expense_month <= ?)))
      )
      ${wsFilterExpenses.sql}
    `, [pYear, pMonth, pYear, pYear, pMonth, ...wsFilterExpenses.params]);

    const [opCosts]: any = await req.db.query(`
      SELECT COALESCE(SUM(soc.cost_amount), 0) as total
      FROM service_operational_costs soc ${SOC_WS_JOIN}
      WHERE soc.cost_date >= ? AND soc.cost_date < ? ${wsFilterSOC.sql}
    `, [periodStart, periodEnd, ...wsFilterSOC.params]);

    const ingresos = Number(income[0].total) + Number(external[0].total);
    const gastos = Number(expense[0].total) + Number(opCosts[0].total);
    const margenGanancia = ingresos > 0 ? ((ingresos - gastos) / ingresos) * 100 : 0;

    // ========== TASA DE RETENCIÓN (12 meses que terminan en el periodo) ==========
    const fromKey = months[0].year * 100 + months[0].month;
    const toKey = pYear * 100 + pMonth;
    const [retention]: any = await req.db.query(`
      SELECT
        COUNT(DISTINCT mi.client_user_id) as clientes_con_facturas,
        COUNT(DISTINCT CASE WHEN mi.payment_status = 'paid' THEN mi.client_user_id END) as clientes_que_pagan
      FROM monthly_invoices mi
      ${INVOICE_WS_JOIN}
      WHERE (mi.invoice_year * 100 + mi.invoice_month) BETWEEN ? AND ?
      ${wsFilterInvoices.sql}
    `, [fromKey, toKey, ...wsFilterInvoices.params]);

    const clientesConFacturas = Number(retention[0].clientes_con_facturas);
    const clientesQuePagan = Number(retention[0].clientes_que_pagan);
    const tasaRetencion = clientesConFacturas > 0 ? (clientesQuePagan / clientesConFacturas) * 100 : 0;

    // ========== AGING DE CUENTAS POR COBRAR (foto al día de hoy) ==========
    const [aging]: any = await req.db.query(`
      SELECT
        SUM(CASE WHEN DATEDIFF(CURDATE(), mi.due_date) <= 30 THEN mi.balance ELSE 0 END) as dias_0_30,
        SUM(CASE WHEN DATEDIFF(CURDATE(), mi.due_date) BETWEEN 31 AND 60 THEN mi.balance ELSE 0 END) as dias_31_60,
        SUM(CASE WHEN DATEDIFF(CURDATE(), mi.due_date) BETWEEN 61 AND 90 THEN mi.balance ELSE 0 END) as dias_61_90,
        SUM(CASE WHEN DATEDIFF(CURDATE(), mi.due_date) > 90 THEN mi.balance ELSE 0 END) as dias_90_plus
      FROM monthly_invoices mi
      ${INVOICE_WS_JOIN}
      WHERE mi.payment_status IN ('pending', 'partial', 'overdue')
      ${wsFilterInvoices.sql}
    `, [...wsFilterInvoices.params]);

    res.json({
      period: { year: pYear, month: pMonth },
      asOf: todayISO(),
      cobranza: {
        ratioCobranza: parseFloat(ratioCobranza.toFixed(1)),
        diasPromedioCobro,
        totalFacturado: parseFloat(facturado.toFixed(2)),
        totalCobrado: parseFloat(cobrado.toFixed(2)),
        pendiente: parseFloat((facturado - cobrado).toFixed(2))
      },
      clientes: {
        morosos: Number(clientStatus[0].morosos || 0),
        alDia: Number(clientStatus[0].al_dia || 0),
        tasaRetencion: parseFloat(tasaRetencion.toFixed(1))
      },
      rentabilidad: {
        ingresos: parseFloat(ingresos.toFixed(2)),
        gastos: parseFloat(gastos.toFixed(2)),
        ganancia: parseFloat((ingresos - gastos).toFixed(2)),
        margenGanancia: parseFloat(margenGanancia.toFixed(1))
      },
      agingCuentasPorCobrar: {
        dias_0_30: parseFloat(Number(aging[0].dias_0_30 || 0).toFixed(2)),
        dias_31_60: parseFloat(Number(aging[0].dias_31_60 || 0).toFixed(2)),
        dias_61_90: parseFloat(Number(aging[0].dias_61_90 || 0).toFixed(2)),
        dias_90_plus: parseFloat(Number(aging[0].dias_90_plus || 0).toFixed(2))
      }
    });
  } catch (error) {
    console.error('Error obteniendo métricas financieras:', error);
    res.status(500).json({ error: 'Error al obtener métricas financieras' });
  }
};
