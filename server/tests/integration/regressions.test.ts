import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";
import express from "express";
import { fakeDb } from "../helpers/fake-db";
import { bearer, USER_IDS } from "../helpers/auth";

vi.mock("../../src/config/database", () => ({ getPool: () => fakeDb }));

import app from "../../src/app";
import { errorHandler } from "../../src/middleware/error";

beforeEach(() => fakeDb.reset());

describe("C1: caminos antiguos de registro eliminados (solo existe el enlace de registro)", () => {
  const removed: Array<["get" | "post", string]> = [
    ["post", "/api/auth/register"],
    ["post", "/api/auth/client/register"],
    ["post", "/api/public/register-with-code"],
    ["post", "/api/public/validate-code"],
    ["get", "/api/invitations"],
    ["get", "/api/bundles"],
    ["get", "/api/board"],
  ];

  for (const [method, path] of removed) {
    it(`${method.toUpperCase()} ${path} sin token => 404`, async () => {
      const res = await (request(app) as any)[method](path).send({
        email: "x@test.local", password: "password123", full_name: "Atacante", nit: "12345", role: "admin", code: "1001",
      });
      expect(res.status).toBe(404);
      expect(fakeDb.sqlMatching(/INSERT INTO users/)).toHaveLength(0);
    });
  }

  it("rutas de Brigada eliminadas también con token de staff => 404", async () => {
    for (const path of ["/api/board", "/api/board/checklist/1", "/api/board/invoice/1/observations"]) {
      const req = path === "/api/board" ? request(app).get(path) : request(app).patch(path).send({});
      const res = await req.set("Authorization", bearer("admin"));
      expect(res.status).toBe(404);
    }
  });
});

describe("C2: path traversal en /api/services/files", () => {
  it("..%2F..%2F.env => 400/404 y no devuelve el .env", async () => {
    const res = await request(app).get("/api/services/files/..%2F..%2F.env").set("Authorization", bearer("admin"));
    expect([400, 404]).toContain(res.status);
    expect(res.text).not.toMatch(/DB_PASSWORD|JWT_SECRET/);
  });
});

describe("C3: IDOR en items/artefactos de facturas", () => {
  const otherClientInvoice = () =>
    fakeDb.on(/FROM monthly_invoices mi\s+LEFT JOIN clients_profiles cp/, [[{ id: 50, client_user_id: 999, workspace_id: 1 }], []]);

  it("client A pidiendo items de factura de client B => 403", async () => {
    otherClientInvoice();
    const res = await request(app).get("/api/invoices/50/items").set("Authorization", bearer("client"));
    expect(res.status).toBe(403);
  });

  it("client A pidiendo artefactos de factura de client B => 403", async () => {
    otherClientInvoice();
    const res = await request(app).get("/api/invoices/50/artifacts").set("Authorization", bearer("client"));
    expect(res.status).toBe(403);
  });

  it("client dueño de la factura => 200", async () => {
    fakeDb.on(/FROM monthly_invoices mi\s+LEFT JOIN clients_profiles cp/, [[{ id: 51, client_user_id: USER_IDS.client, workspace_id: 1 }], []]);
    fakeDb.on(/FROM invoice_service_items/, [[], []]);
    const res = await request(app).get("/api/invoices/51/items").set("Authorization", bearer("client"));
    expect(res.status).toBe(200);
  });

  it("staff de otro workspace => 404", async () => {
    fakeDb.on(/FROM workspaces WHERE slug/, [[{ id: 2, slug: "b", is_active: 1 }], []]);
    fakeDb.on(/FROM user_workspaces\s+WHERE user_id = \? AND workspace_id = \?/, [[{ count: 1 }], []]);
    otherClientInvoice(); // factura del workspace 1
    const res = await request(app).get("/api/invoices/50/items").set("X-Workspace", "b").set("Authorization", bearer("employee"));
    expect(res.status).toBe(404);
  });
});

describe("A2: alcance vacío no devuelve datos de todos los workspaces", () => {
  it("superadmin sin workspaces activos: summary consolidado => totales 0 y SQL con 1=0", async () => {
    fakeDb.on(/SELECT id FROM workspaces WHERE is_active = TRUE/, [[], []]);
    const res = await request(app).get("/api/admin/dashboard/summary").set("X-Workspace", "all").set("Authorization", bearer("superadmin"));
    expect(res.status).toBe(200);
    const scoped = fakeDb.sqlMatching(/client_payments|external_incomes|FROM expenses|service_operational_costs|clients_profiles cp/);
    expect(scoped.length).toBeGreaterThan(0);
    for (const c of scoped) expect(c.sql).toContain("1=0");
  });

  it("admin sin membresías: /api/stats => totalClients consultado con 1=0", async () => {
    fakeDb.on(/SELECT uw\.workspace_id\s+FROM user_workspaces uw/, [[], []]);
    fakeDb.on(/COUNT\(DISTINCT u\.id\) as total/, (sql) => [[{ total: sql.includes("1=0") ? 0 : 42 }], []]);
    const res = await request(app).get("/api/stats").set("X-Workspace", "all").set("Authorization", bearer("admin"));
    expect(res.status).toBe(200);
    expect(res.body.totalClients).toBe(0);
  });

  it("superadmin sin workspaces: /api/finance/consolidated => workspaces [] y totales 0", async () => {
    fakeDb.on(/FROM workspaces WHERE is_active = TRUE ORDER BY name/, [[], []]);
    fakeDb.on(/GROUP BY|FROM expenses e/, [[], []]);
    const res = await request(app).get("/api/finance/consolidated").set("Authorization", bearer("superadmin"));
    expect(res.status).toBe(200);
    expect(res.body.workspaces).toEqual([]);
    expect(Object.values(res.body.totals).every((v) => v === 0)).toBe(true);
  });
});

describe("A3: mutaciones fuera del workspace => 404", () => {
  const asWorkspaceA = () => {
    fakeDb.on(/FROM workspaces WHERE slug/, [[{ id: 1, slug: "a", is_active: 1 }], []]);
    fakeDb.on(/FROM user_workspaces\s+WHERE user_id = \? AND workspace_id = \?/, [[{ count: 1 }], []]);
    fakeDb.on(/SELECT uw\.workspace_id\s+FROM user_workspaces uw/, [[{ workspace_id: 1 }], []]);
    fakeDb.on(/SELECT id FROM workspaces WHERE is_active = TRUE/, [[{ id: 1 }, { id: 2 }], []]);
    // Gasto del workspace B: el UPDATE/DELETE con filtro de workspace no afecta filas
    fakeDb.on(/^\s*(UPDATE|DELETE FROM) expenses/, [{ affectedRows: 0 }, []]);
  };

  it("PATCH /api/expenses/:id de otro workspace => 404 y el SQL filtra por workspace", async () => {
    asWorkspaceA();
    const res = await request(app).patch("/api/expenses/77").set("X-Workspace", "a").set("Authorization", bearer("superadmin"))
      .send({ amount: 10 });
    expect(res.status).toBe(404);
    const upd = fakeDb.sqlMatching(/^\s*UPDATE expenses/)[0];
    expect(upd.sql).toMatch(/workspace_id IN/);
    expect(upd.params).toContain(1);
  });

  it("DELETE /api/expenses/:id de otro workspace => 404", async () => {
    asWorkspaceA();
    const res = await request(app).delete("/api/expenses/77").set("X-Workspace", "a").set("Authorization", bearer("superadmin"));
    expect(res.status).toBe(404);
  });

  it("DELETE /api/operational-costs/:id fuera de alcance => 404", async () => {
    asWorkspaceA();
    fakeDb.on(/^\s*DELETE soc FROM service_operational_costs/, [{ affectedRows: 0 }, []]);
    const res = await request(app).delete("/api/operational-costs/5").set("X-Workspace", "a").set("Authorization", bearer("admin"));
    expect(res.status).toBe(404);
  });

  it("DELETE /api/infractions/:id fuera de alcance => 404", async () => {
    asWorkspaceA();
    fakeDb.on(/FROM client_infractions ci/, [[], []]);
    const res = await request(app).delete("/api/infractions/5").set("X-Workspace", "a").set("Authorization", bearer("admin"));
    expect(res.status).toBe(404);
  });
});

describe("dashboard summary: convenciones financieras", () => {
  it("cobro 100 y costo operativo 40 => ganancia neta 60 (no 20)", async () => {
    fakeDb.on(/SELECT id FROM workspaces WHERE is_active = TRUE/, [[{ id: 1 }], []]);
    fakeDb.on(/total_paid/, [[{ total_paid: 100 }], []]);
    fakeDb.on(/total_costs/, [[{ total_costs: 40 }], []]);
    fakeDb.on(/total_external/, [[{ total_external: 0 }], []]);
    fakeDb.on(/FROM expenses/, [[{ total: 0 }], []]);
    const res = await request(app).get("/api/admin/dashboard/summary?year=2026&month=1")
      .set("X-Workspace", "all").set("Authorization", bearer("superadmin"));
    expect(res.status).toBe(200);
    expect(res.body.totals.gananciaNeta).toBe(60);
    expect(res.body.breakdown.activos).not.toHaveProperty("gananciaOperacional");
    // Ingresos desde client_payments (fuente única), no desde monthly_invoices.amount_paid
    expect(fakeDb.sqlMatching(/SUM\(mi\.amount_paid\)/)).toHaveLength(0);
  });

  it("incomeByMonth: 12 meses consecutivos que terminan en el mes pedido, con ceros", async () => {
    fakeDb.on(/SELECT id FROM workspaces WHERE is_active = TRUE/, [[{ id: 1 }], []]);
    fakeDb.on(/GROUP BY YEAR\(pay\.payment_date\)/, [[{ y: 2026, m: 1, income: 50 }], []]);
    const res = await request(app).get("/api/admin/dashboard/summary?year=2026&month=3")
      .set("X-Workspace", "all").set("Authorization", bearer("superadmin"));
    expect(res.status).toBe(200);
    const months = res.body.incomeByMonth.map((r: any) => r.month);
    expect(months).toHaveLength(12);
    expect(months[0]).toBe("2025-04");
    expect(months[11]).toBe("2026-03");
    expect(res.body.incomeByMonth.find((r: any) => r.month === "2026-01").income).toBe(50);
    expect(res.body.incomeByMonth.find((r: any) => r.month === "2026-02").income).toBe(0);
  });
});

describe("GET /api/finance/consolidated (solo superadmin)", () => {
  const seed = () => {
    fakeDb.on(/FROM workspaces WHERE is_active = TRUE ORDER BY name/, [[
      { id: 1, name: "A", slug: "a", color: "#111" },
      { id: 2, name: "B", slug: "b", color: "#222" },
    ], []]);
    fakeDb.on(/FROM client_payments pay/, [[
      { workspace_id: 1, y: 2026, m: 1, total: 1000 },
      { workspace_id: 2, y: 2026, m: 2, total: 400 },
    ], []]);
    fakeDb.on(/FROM external_incomes ei/, [[{ workspace_id: null, y: 2026, m: 3, total: 20 }], []]);
    fakeDb.on(/FROM expenses e/, [[
      { workspace_id: 1, is_shared: 1, expense_type: "one_time", expense_year: 2026, expense_month: 4, amount: 90 },
      { workspace_id: 2, is_shared: 0, expense_type: "one_time", expense_year: 2026, expense_month: 4, amount: 10 },
    ], []]);
    fakeDb.on(/FROM service_operational_costs soc/, [[{ workspace_id: 1, y: 2026, m: 1, total: 40 }], []]);
    fakeDb.on(/FROM clients_profiles cp\s+JOIN users u/, [[], []]);
    fakeDb.on(/FROM monthly_invoices mi/, [[], []]);
  };

  it("superadmin => 200 con todos los workspaces y cuadre de totales", async () => {
    seed();
    const res = await request(app).get("/api/finance/consolidated?from=2026-01&to=2026-12")
      .set("X-Workspace", "a") // se ignora por diseño
      .set("Authorization", bearer("superadmin"));
    expect(res.status).toBe(200);
    expect(res.body.workspaces.map((w: any) => w.id)).toEqual([1, 2]);
    const sum = res.body.byWorkspace.reduce((a: number, w: any) => a + w.gananciaNeta, 0)
      + res.body.shared.gananciaNeta + res.body.unassigned.gananciaNeta;
    expect(Math.abs(res.body.totals.gananciaNeta - sum)).toBeLessThan(0.01);
    expect(res.body.shared.gastos).toBe(90);
    expect(res.body.totals.gananciaNeta).toBe(1000 + 400 + 20 - 90 - 10 - 40);
  });

  it("admin, employee y client => 403; sin token => 401", async () => {
    for (const role of ["admin", "employee", "client"] as const) {
      const res = await request(app).get("/api/finance/consolidated").set("Authorization", bearer(role));
      expect(res.status).toBe(403);
    }
    expect((await request(app).get("/api/finance/consolidated")).status).toBe(401);
  });

  it("400 para from > to, rango > 24 meses y formato inválido", async () => {
    for (const qs of ["from=2026-05&to=2026-01", "from=2023-01&to=2026-01", "from=2026-1&to=2026-12", "to=abc"]) {
      const res = await request(app).get(`/api/finance/consolidated?${qs}`).set("Authorization", bearer("superadmin"));
      expect(res.status).toBe(400);
    }
  });
});

describe("superadmin protegido en user-management", () => {
  beforeEach(() => {
    fakeDb.on(/FROM users WHERE id = \?/, [[{ id: 1, role: "superadmin", is_active: 1 }], []]);
  });

  it("admin no puede borrar, desactivar, degradar ni cambiar la contraseña del superadmin", async () => {
    const a = bearer("admin");
    expect((await request(app).delete("/api/user-management/users/1").set("Authorization", a)).status).toBe(403);
    expect((await request(app).patch("/api/user-management/users/1/status").set("Authorization", a).send({ is_active: false })).status).toBe(403);
    expect((await request(app).put("/api/user-management/users/1").set("Authorization", a).send({ role: "employee" })).status).toBe(403);
    expect((await request(app).patch("/api/user-management/users/1/password").set("Authorization", a).send({ password: "nueva123" })).status).toBe(403);
    expect(fakeDb.sqlMatching(/^\s*(DELETE FROM users|UPDATE users)/)).toHaveLength(0);
  });

  it("nadie puede crear ni asignar el rol superadmin", async () => {
    const a = bearer("admin");
    const created = await request(app).post("/api/user-management/users").set("Authorization", a)
      .send({ email: "n@test.local", password: "secret123", full_name: "Nuevo", role: "superadmin" });
    expect(created.status).toBe(400);
    fakeDb.on(/FROM users WHERE id = \?/, [[{ id: 5, role: "employee", is_active: 1 }], []]);
    const upd = await request(app).put("/api/user-management/users/5").set("Authorization", a).send({ role: "superadmin" });
    expect(upd.status).toBe(403);
  });

  it("crear usuario ya no escribe en tablas de roles granulares", async () => {
    fakeDb.on(/SELECT id FROM users WHERE email = \?/, [[], []]);
    const res = await request(app).post("/api/user-management/users").set("Authorization", bearer("admin"))
      .send({ email: "e@test.local", password: "secret123", full_name: "Empleado", role: "employee" });
    expect(res.status).toBe(201);
    expect(fakeDb.sqlMatching(/user_roles|role_permissions|user_permissions/)).toHaveLength(0);
  });

  it("el módulo de roles y permisos ya no existe (404)", async () => {
    const a = bearer("admin");
    for (const path of ["/api/roles-permissions/roles", "/api/user-management/roles"]) {
      const r = await request(app).get(path).set("Authorization", a);
      expect(r.status).toBe(404);
    }
    const r2 = await request(app).put("/api/user-management/users/5/roles").set("Authorization", a).send({ role_ids: [1] });
    expect(r2.status).toBe(404);
  });
});

describe("regresión async-errors: un throw en handler async responde 500 JSON y el proceso sigue vivo", () => {
  it("responde 500 y atiende la siguiente petición", async () => {
    await import("../../src/config/async-errors");
    const t = express();
    t.get("/boom", async () => { throw new Error("fallo de prueba"); });
    t.get("/ok", (_req, res) => { res.json({ ok: true }); });
    t.use(errorHandler);
    const r1 = await request(t).get("/boom");
    expect(r1.status).toBe(500);
    expect(r1.body).toEqual({ message: "fallo de prueba" });
    const r2 = await request(t).get("/ok");
    expect(r2.status).toBe(200);
  });
});
