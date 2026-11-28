import { describe, it, expect } from "vitest";
import {
  buildConsolidatedReport,
  consolidatedFinanceSchema,
  resolveRange,
  defaultRange,
  ConsolidatedInput,
} from "../../src/controllers/consolidated-finance.controller";

const base = (): ConsolidatedInput => ({
  from: "2026-01",
  to: "2026-12",
  workspaces: [
    { id: 1, name: "A", slug: "a", color: "#111" },
    { id: 2, name: "B", slug: "b", color: "#222" },
  ],
  payments: [
    { workspace_id: 1, y: 2026, m: 1, total: 1000 },
    { workspace_id: 2, y: 2026, m: 2, total: 500 },
    { workspace_id: 99, y: 2026, m: 2, total: 777 }, // workspace inactivo/ajeno: se ignora
    { workspace_id: 1, y: 2025, m: 12, total: 333 }, // fuera de rango
  ],
  externalIncomes: [
    { workspace_id: 1, y: 2026, m: 3, total: 200 },
    { workspace_id: null, y: 2026, m: 3, total: 50 },
  ],
  expenses: [
    { workspace_id: 1, is_shared: 0, expense_type: "one_time", expense_year: 2026, expense_month: 1, amount: 100 },
    { workspace_id: 2, is_shared: 0, expense_type: "monthly_recurring", expense_year: 2026, expense_month: 11, amount: 10 },
    { workspace_id: 1, is_shared: 1, expense_type: "one_time", expense_year: 2026, expense_month: 5, amount: 300 },
    { workspace_id: null, is_shared: 0, expense_type: "one_time", expense_year: 2026, expense_month: 6, amount: 40 },
  ],
  operationalCosts: [{ workspace_id: 2, y: 2026, m: 2, total: 40 }],
  clientBalances: [{ workspace_id: 1, total: 25 }],
  receivables: [
    { workspace_id: 2, total: 80 },
    { workspace_id: null, total: 5 },
  ],
});

describe("buildConsolidatedReport", () => {
  it("cuadre: totals.gananciaNeta = sum(byWorkspace) + shared + unassigned", () => {
    const r = buildConsolidatedReport(base());
    const sumWs = r.byWorkspace.reduce((a, w) => a + w.gananciaNeta, 0);
    expect(Math.abs(r.totals.gananciaNeta - (sumWs + r.shared.gananciaNeta + r.unassigned.gananciaNeta))).toBeLessThan(0.01);
    // Ingresos: 1000 + 500 (el 777 del workspace ajeno y el 333 fuera de rango no cuentan)
    expect(r.totals.ingresos).toBe(1500);
    expect(r.byWorkspace.map((w) => w.workspace_id)).toEqual([1, 2]);
  });

  it("gasto compartido aparece una sola vez en shared y no en byWorkspace", () => {
    const r = buildConsolidatedReport(base());
    expect(r.shared.gastos).toBe(300);
    expect(r.byWorkspace.find((w) => w.workspace_id === 1)!.gastos).toBe(100);
  });

  it("recurrente cuenta cada mes desde su inicio (nov y dic)", () => {
    const r = buildConsolidatedReport(base());
    expect(r.byWorkspace.find((w) => w.workspace_id === 2)!.gastos).toBe(20);
    expect(r.totals.gastosRecurrentes).toBe(20);
  });

  it("sin workspace => unassigned", () => {
    const r = buildConsolidatedReport(base());
    expect(r.unassigned.ingresosExternos).toBe(50);
    expect(r.unassigned.gastos).toBe(40);
    expect(r.unassigned.porCobrar).toBe(5);
  });

  it("regresión costos: cobro 100 y costo operativo 40 => ganancia 60 (no 20)", () => {
    const r = buildConsolidatedReport({
      from: "2026-01", to: "2026-01",
      workspaces: [{ id: 1, name: "A", slug: "a", color: null }],
      payments: [{ workspace_id: 1, y: 2026, m: 1, total: 100 }],
      externalIncomes: [], expenses: [],
      operationalCosts: [{ workspace_id: 1, y: 2026, m: 1, total: 40 }],
      clientBalances: [], receivables: [],
    });
    expect(r.totals.gananciaNeta).toBe(60);
    expect(r.monthly[0].gananciaNeta).toBe(60);
  });

  it("serie mensual cubre todo el rango y suma igual que los totales", () => {
    const r = buildConsolidatedReport(base());
    expect(r.monthly).toHaveLength(12);
    const monthlyNet = r.monthly.reduce((a, m) => a + m.gananciaNeta, 0);
    expect(Math.abs(monthlyNet - r.totals.gananciaNeta)).toBeLessThan(0.01);
  });

  it("sin workspaces activos => byWorkspace vacío y totales en 0", () => {
    const r = buildConsolidatedReport({
      from: "2026-01", to: "2026-03", workspaces: [], payments: [{ workspace_id: 1, y: 2026, m: 1, total: 10 }],
      externalIncomes: [], expenses: [], operationalCosts: [], clientBalances: [], receivables: [],
    });
    expect(r.workspaces).toEqual([]);
    expect(r.totals.ingresos).toBe(0);
    expect(r.totals.gananciaNeta).toBe(0);
  });
});

describe("validación del rango", () => {
  const parse = (query: any) => consolidatedFinanceSchema.safeParse({ body: {}, params: {}, query });

  it("acepta rango válido y vacío (por defecto)", () => {
    expect(parse({ from: "2026-01", to: "2026-12" }).success).toBe(true);
    expect(parse({}).success).toBe(true);
  });

  it("rechaza from > to, más de 24 meses y formato inválido", () => {
    expect(parse({ from: "2026-05", to: "2026-01" }).success).toBe(false);
    expect(parse({ from: "2024-01", to: "2026-01" }).success).toBe(false); // 25 meses
    expect(parse({ from: "2024-02", to: "2026-01" }).success).toBe(true); // 24 meses
    expect(parse({ from: "2026-13", to: "2026-12" }).success).toBe(false);
    expect(parse({ from: "26-01" }).success).toBe(false);
  });

  it("rango por defecto: 12 meses incluido el actual", () => {
    expect(defaultRange(new Date(2026, 10, 28))).toEqual({ from: "2025-12", to: "2026-11" });
    expect(resolveRange({ to: "2026-03" })).toEqual({ from: "2025-04", to: "2026-03" });
  });
});
