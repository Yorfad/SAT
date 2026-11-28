import { RequestHandler } from "express";
import { z } from "zod";

/**
 * Finanzas consolidadas de TODOS los workspaces activos del sistema.
 * Exclusivo de superadmin (ver consolidated-finance.routes.ts).
 *
 * Convenciones (fuente única de verdad):
 * - ingresos = SUM(client_payments.amount) por payment_date (montos efectivamente registrados como pagados).
 * - ingresosExternos = SUM(external_incomes.amount) por income_date. Sin workspace => "unassigned".
 * - gastosUnicos = expenses one_time activos del mes; gastosRecurrentes = monthly_recurring activos con inicio <= mes.
 *   Gastos compartidos (is_shared) van UNA sola vez al bucket "shared". Sin workspace => "unassigned".
 * - costosOperativos = SUM(service_operational_costs.cost_amount) (se restan una sola vez; profit_amount no se suma).
 * - saldosClientes / porCobrar = foto al momento de la consulta.
 * - gananciaNeta = ingresos + ingresosExternos - gastosUnicos - gastosRecurrentes - costosOperativos.
 * - totals = sum(byWorkspace) + shared + unassigned.
 */

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
export const MAX_RANGE_MONTHS = 24;

function monthIndex(ym: string): number {
  const [y, m] = ym.split("-").map(Number);
  return y * 12 + (m - 1);
}

function indexToYm(idx: number): { year: number; month: number; key: string } {
  const year = Math.floor(idx / 12);
  const month = (idx % 12) + 1;
  return { year, month, key: `${year}-${String(month).padStart(2, "0")}` };
}

/** Rango por defecto: últimos 12 meses incluido el actual. */
export function defaultRange(now: Date = new Date()): { from: string; to: string } {
  const toIdx = now.getFullYear() * 12 + now.getMonth();
  return { from: indexToYm(toIdx - 11).key, to: indexToYm(toIdx).key };
}

/** Esquema para validate(): ?from=YYYY-MM&to=YYYY-MM, from <= to, máximo 24 meses. */
export const consolidatedFinanceSchema = z.object({
  query: z
    .object({
      from: z.string().regex(MONTH_RE, "Formato esperado YYYY-MM").optional(),
      to: z.string().regex(MONTH_RE, "Formato esperado YYYY-MM").optional(),
    })
    .passthrough()
    .superRefine((q, ctx) => {
      const def = defaultRange();
      const from = q.from ?? (q.to ? indexToYm(monthIndex(q.to) - 11).key : def.from);
      const to = q.to ?? (q.from ? def.to : def.to);
      if (!MONTH_RE.test(from) || !MONTH_RE.test(to)) return;
      if (monthIndex(from) > monthIndex(to)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "from debe ser menor o igual que to", path: ["from"] });
      } else if (monthIndex(to) - monthIndex(from) + 1 > MAX_RANGE_MONTHS) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `El rango máximo es de ${MAX_RANGE_MONTHS} meses`, path: ["to"] });
      }
    }),
});

export function resolveRange(q: { from?: string; to?: string }, now: Date = new Date()): { from: string; to: string } {
  const def = defaultRange(now);
  if (q.from && q.to) return { from: q.from, to: q.to };
  if (q.to) return { from: indexToYm(monthIndex(q.to) - 11).key, to: q.to };
  if (q.from) return { from: q.from, to: def.to };
  return def;
}

// ---------- Agregación pura (testeable sin BD) ----------

export interface WorkspaceRow { id: number; name: string; slug: string; color: string | null }
export interface MonthAmountRow { workspace_id: number | null; y: number; m: number; total: number | string }
export interface ExpenseRow {
  workspace_id: number | null;
  is_shared: number | boolean;
  expense_type: "one_time" | "monthly_recurring";
  expense_year: number;
  expense_month: number;
  amount: number | string;
}
export interface SnapshotRow { workspace_id: number | null; total: number | string }

export interface ConsolidatedInput {
  from: string;
  to: string;
  workspaces: WorkspaceRow[];
  payments: MonthAmountRow[];
  externalIncomes: MonthAmountRow[];
  expenses: ExpenseRow[];
  operationalCosts: MonthAmountRow[];
  clientBalances: SnapshotRow[];
  receivables: SnapshotRow[];
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function buildConsolidatedReport(input: ConsolidatedInput) {
  const fromIdx = monthIndex(input.from);
  const toIdx = monthIndex(input.to);
  const wsIds = new Set(input.workspaces.map((w) => Number(w.id)));
  const inRange = (y: number, m: number) => {
    const i = Number(y) * 12 + (Number(m) - 1);
    return i >= fromIdx && i <= toIdx;
  };

  type Bucket = {
    ingresos: number; ingresosExternos: number; gastosUnicos: number; gastosRecurrentes: number;
    costosOperativos: number; saldosClientes: number; porCobrar: number;
  };
  const emptyBucket = (): Bucket => ({
    ingresos: 0, ingresosExternos: 0, gastosUnicos: 0, gastosRecurrentes: 0,
    costosOperativos: 0, saldosClientes: 0, porCobrar: 0,
  });
  const byWs = new Map<number, Bucket>();
  for (const id of wsIds) byWs.set(id, emptyBucket());
  const shared = emptyBucket();
  const unassigned = emptyBucket();

  const monthKeys: number[] = [];
  for (let i = fromIdx; i <= toIdx; i++) monthKeys.push(i);
  const monthly = new Map<number, { ingresos: number; ingresosExternos: number; gastos: number; costosOperativos: number }>();
  for (const i of monthKeys) monthly.set(i, { ingresos: 0, ingresosExternos: 0, gastos: 0, costosOperativos: 0 });

  // Bucket de un workspace: activo => su bucket; NULL => unassigned; inactivo/ajeno => se ignora
  const bucketFor = (wsId: number | null): Bucket | null => {
    if (wsId == null) return unassigned;
    return byWs.get(Number(wsId)) ?? null;
  };

  for (const r of input.payments) {
    if (!inRange(r.y, r.m)) continue;
    const b = r.workspace_id == null ? null : byWs.get(Number(r.workspace_id)) ?? null; // client_payments siempre tiene workspace
    if (!b) continue;
    const v = Number(r.total || 0);
    b.ingresos += v;
    monthly.get(Number(r.y) * 12 + Number(r.m) - 1)!.ingresos += v;
  }

  for (const r of input.externalIncomes) {
    if (!inRange(r.y, r.m)) continue;
    const b = bucketFor(r.workspace_id);
    if (!b) continue;
    const v = Number(r.total || 0);
    b.ingresosExternos += v;
    monthly.get(Number(r.y) * 12 + Number(r.m) - 1)!.ingresosExternos += v;
  }

  for (const e of input.expenses) {
    const isShared = e.is_shared === true || Number(e.is_shared) === 1;
    const b = isShared ? shared : bucketFor(e.workspace_id);
    if (!b) continue;
    const startIdx = Number(e.expense_year) * 12 + (Number(e.expense_month) - 1);
    const amount = Number(e.amount || 0);
    for (const i of monthKeys) {
      const applies = e.expense_type === "one_time" ? startIdx === i : startIdx <= i;
      if (!applies) continue;
      if (e.expense_type === "one_time") b.gastosUnicos += amount;
      else b.gastosRecurrentes += amount;
      monthly.get(i)!.gastos += amount;
    }
  }

  for (const r of input.operationalCosts) {
    if (!inRange(r.y, r.m)) continue;
    const b = bucketFor(r.workspace_id);
    if (!b) continue;
    const v = Number(r.total || 0);
    b.costosOperativos += v;
    monthly.get(Number(r.y) * 12 + Number(r.m) - 1)!.costosOperativos += v;
  }

  for (const r of input.clientBalances) {
    const b = bucketFor(r.workspace_id);
    if (b) b.saldosClientes += Number(r.total || 0);
  }
  for (const r of input.receivables) {
    const b = bucketFor(r.workspace_id);
    if (b) b.porCobrar += Number(r.total || 0);
  }

  const net = (b: Bucket) => b.ingresos + b.ingresosExternos - b.gastosUnicos - b.gastosRecurrentes - b.costosOperativos;

  const byWorkspace = input.workspaces.map((w) => {
    const b = byWs.get(Number(w.id))!;
    return {
      workspace_id: Number(w.id),
      name: w.name,
      color: w.color,
      ingresos: r2(b.ingresos),
      ingresosExternos: r2(b.ingresosExternos),
      gastos: r2(b.gastosUnicos + b.gastosRecurrentes),
      costosOperativos: r2(b.costosOperativos),
      gananciaNeta: r2(net(b)),
      saldosClientes: r2(b.saldosClientes),
      porCobrar: r2(b.porCobrar),
    };
  });

  const all = [...byWs.values(), shared, unassigned];
  const sum = (k: keyof Bucket) => all.reduce((acc, b) => acc + b[k], 0);
  const totals = {
    ingresos: r2(sum("ingresos")),
    ingresosExternos: r2(sum("ingresosExternos")),
    gastosUnicos: r2(sum("gastosUnicos")),
    gastosRecurrentes: r2(sum("gastosRecurrentes")),
    costosOperativos: r2(sum("costosOperativos")),
    gananciaNeta: r2(all.reduce((acc, b) => acc + net(b), 0)),
    saldosClientes: r2(sum("saldosClientes")),
    porCobrar: r2(sum("porCobrar")),
  };

  return {
    range: { from: input.from, to: input.to },
    workspaces: input.workspaces.map((w) => ({ id: Number(w.id), name: w.name, slug: w.slug, color: w.color })),
    totals,
    byWorkspace,
    shared: {
      gastos: r2(shared.gastosUnicos + shared.gastosRecurrentes),
      gananciaNeta: r2(net(shared)),
    },
    unassigned: {
      ingresosExternos: r2(unassigned.ingresosExternos),
      gastos: r2(unassigned.gastosUnicos + unassigned.gastosRecurrentes),
      costosOperativos: r2(unassigned.costosOperativos),
      saldosClientes: r2(unassigned.saldosClientes),
      porCobrar: r2(unassigned.porCobrar),
      gananciaNeta: r2(net(unassigned)),
    },
    monthly: monthKeys.map((i) => {
      const { year, month } = indexToYm(i);
      const mm = monthly.get(i)!;
      return {
        year,
        month,
        ingresos: r2(mm.ingresos),
        ingresosExternos: r2(mm.ingresosExternos),
        gastos: r2(mm.gastos),
        costosOperativos: r2(mm.costosOperativos),
        gananciaNeta: r2(mm.ingresos + mm.ingresosExternos - mm.gastos - mm.costosOperativos),
      };
    }),
  };
}

// ---------- Handler ----------

/**
 * GET /api/finance/consolidated?from=YYYY-MM&to=YYYY-MM
 * Agrega todos los workspaces activos (el header X-Workspace se ignora por diseño).
 */
export const getConsolidatedFinance: RequestHandler = async (req: any, res: any) => {
  const { from, to } = resolveRange({ from: req.query.from, to: req.query.to });
  const fromIdx = monthIndex(from);
  const toIdx = monthIndex(to);
  const startDate = `${from}-01`;
  const end = indexToYm(toIdx + 1);
  const endDate = `${end.key}-01`; // exclusivo
  const toYear = indexToYm(toIdx).year;
  const toMonth = indexToYm(toIdx).month;
  const db = req.db;

  const [workspaces]: any = await db.query(
    `SELECT id, name, slug, color FROM workspaces WHERE is_active = TRUE ORDER BY name ASC`
  );
  const ids: number[] = (workspaces || []).map((w: any) => Number(w.id));
  // Filtro: workspaces activos o sin workspace (unassigned). Nunca sin filtro.
  const inIds = ids.length > 0 ? `IN (${ids.map(() => "?").join(",")})` : "IN (NULL)";

  const [payments]: any = await db.query(
    `SELECT pay.workspace_id, YEAR(pay.payment_date) AS y, MONTH(pay.payment_date) AS m, SUM(pay.amount) AS total
       FROM client_payments pay
      WHERE pay.payment_date >= ? AND pay.payment_date < ? AND pay.workspace_id ${inIds}
      GROUP BY pay.workspace_id, YEAR(pay.payment_date), MONTH(pay.payment_date)`,
    [startDate, endDate, ...ids]
  );

  const [externalIncomes]: any = await db.query(
    `SELECT ei.workspace_id, YEAR(ei.income_date) AS y, MONTH(ei.income_date) AS m, SUM(ei.amount) AS total
       FROM external_incomes ei
      WHERE ei.income_date >= ? AND ei.income_date < ? AND (ei.workspace_id ${inIds} OR ei.workspace_id IS NULL)
      GROUP BY ei.workspace_id, YEAR(ei.income_date), MONTH(ei.income_date)`,
    [startDate, endDate, ...ids]
  );

  const [expenses]: any = await db.query(
    `SELECT e.workspace_id, e.is_shared, e.expense_type, e.expense_year, e.expense_month, e.amount
       FROM expenses e
      WHERE e.is_active = TRUE
        AND (e.workspace_id ${inIds} OR e.workspace_id IS NULL OR e.is_shared = TRUE)
        AND (
          (e.expense_type = 'one_time' AND (e.expense_year * 12 + e.expense_month - 1) BETWEEN ? AND ?)
          OR (e.expense_type = 'monthly_recurring' AND (e.expense_year < ? OR (e.expense_year = ? AND e.expense_month <= ?)))
        )`,
    [...ids, fromIdx, toIdx, toYear, toYear, toMonth]
  );

  const [operationalCosts]: any = await db.query(
    `SELECT COALESCE(soc.workspace_id, cps.workspace_id) AS workspace_id,
            YEAR(soc.cost_date) AS y, MONTH(soc.cost_date) AS m, SUM(soc.cost_amount) AS total
       FROM service_operational_costs soc
       LEFT JOIN clients_profiles cps ON cps.user_id = soc.client_user_id
      WHERE soc.cost_date >= ? AND soc.cost_date < ?
        AND (COALESCE(soc.workspace_id, cps.workspace_id) ${inIds} OR COALESCE(soc.workspace_id, cps.workspace_id) IS NULL)
      GROUP BY COALESCE(soc.workspace_id, cps.workspace_id), YEAR(soc.cost_date), MONTH(soc.cost_date)`,
    [startDate, endDate, ...ids, ...ids]
  );

  const [clientBalances]: any = await db.query(
    `SELECT cp.workspace_id, SUM(cp.account_balance) AS total
       FROM clients_profiles cp
       JOIN users u ON u.id = cp.user_id
      WHERE u.role = 'client' AND u.is_active = TRUE AND cp.account_balance > 0
        AND (cp.workspace_id ${inIds} OR cp.workspace_id IS NULL)
      GROUP BY cp.workspace_id`,
    [...ids]
  );

  const [receivables]: any = await db.query(
    `SELECT COALESCE(mi.workspace_id, cpw.workspace_id) AS workspace_id, SUM(mi.balance) AS total
       FROM monthly_invoices mi
       LEFT JOIN clients_profiles cpw ON cpw.user_id = mi.client_user_id
      WHERE mi.payment_status IN ('pending', 'partial', 'overdue')
        AND (COALESCE(mi.workspace_id, cpw.workspace_id) ${inIds} OR COALESCE(mi.workspace_id, cpw.workspace_id) IS NULL)
      GROUP BY COALESCE(mi.workspace_id, cpw.workspace_id)`,
    [...ids, ...ids]
  );

  res.json(
    buildConsolidatedReport({
      from,
      to,
      workspaces: workspaces || [],
      payments: payments || [],
      externalIncomes: externalIncomes || [],
      expenses: expenses || [],
      operationalCosts: operationalCosts || [],
      clientBalances: clientBalances || [],
      receivables: receivables || [],
    })
  );
};
