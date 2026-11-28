import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";
import { fakeDb } from "../helpers/fake-db";
import { bearer, TestRole } from "../helpers/auth";

// La app usa un pool falso: ninguna prueba de este archivo abre conexión a MySQL.
vi.mock("../../src/config/database", () => ({ getPool: () => fakeDb }));

import app from "../../src/app";

type Method = "get" | "post" | "patch" | "put" | "delete";
type Row = { method: Method; path: string; allowed: TestRole[]; body?: any };

const ROLES: TestRole[] = ["superadmin", "admin", "employee", "client"];
const ADMIN: TestRole[] = ["superadmin", "admin"];
const STAFF: TestRole[] = ["superadmin", "admin", "employee"];
const FINANCE: TestRole[] = ["superadmin"];

// Matriz de roles (backend). "allowed" incluye superadmin donde se permite admin.
const MATRIX: Row[] = [
  // Finanzas: exclusivo de superadmin
  { method: "get", path: "/api/admin/dashboard/summary", allowed: FINANCE },
  { method: "get", path: "/api/admin/dashboard/projections", allowed: FINANCE },
  { method: "get", path: "/api/admin/dashboard/financial-overview", allowed: FINANCE },
  { method: "get", path: "/api/admin/dashboard/caja-personal", allowed: FINANCE },
  { method: "get", path: "/api/admin/dashboard/balance-general", allowed: FINANCE },
  { method: "get", path: "/api/admin/dashboard/metricas-financieras", allowed: FINANCE },
  { method: "get", path: "/api/finance/consolidated", allowed: FINANCE },
  { method: "get", path: "/api/expenses", allowed: FINANCE },
  { method: "get", path: "/api/expenses/summary", allowed: FINANCE },
  { method: "get", path: "/api/expenses/categories", allowed: FINANCE },
  { method: "get", path: "/api/expense-categories", allowed: FINANCE },
  { method: "get", path: "/api/external-incomes", allowed: FINANCE },
  { method: "get", path: "/api/external-incomes/summary", allowed: FINANCE },
  { method: "get", path: "/api/operational-costs/summary", allowed: FINANCE },
  { method: "get", path: "/api/cash-payments/summary", allowed: FINANCE },
  // Operativo: cobros y tareas (admin y employee)
  { method: "get", path: "/api/cash-payments/clients", allowed: STAFF },
  { method: "get", path: "/api/payments/pending", allowed: STAFF },
  { method: "get", path: "/api/operational-costs", allowed: STAFF },
  { method: "get", path: "/api/stats", allowed: STAFF },
  // Administración
  { method: "get", path: "/api/user-management/users", allowed: ADMIN },
  { method: "get", path: "/api/workspaces", allowed: ADMIN },
  { method: "get", path: "/api/registration-links", allowed: ADMIN },
  { method: "get", path: "/api/workspaces/1/available-users", allowed: ADMIN },
];

function send(row: Row, auth?: string) {
  let r = (request(app) as any)[row.method](row.path).set("X-Workspace", "all");
  if (auth) r = r.set("Authorization", auth);
  return row.body ? r.send(row.body) : r;
}

beforeEach(() => fakeDb.reset());

describe("matriz de roles del backend", () => {
  for (const row of MATRIX) {
    describe(`${row.method.toUpperCase()} ${row.path}`, () => {
      it("sin token => 401", async () => {
        const res = await send(row);
        expect(res.status).toBe(401);
      });

      for (const role of ROLES) {
        if (row.allowed.includes(role)) {
          it(`${role} => permitido (no 401/403/500)`, async () => {
            const res = await send(row, bearer(role));
            expect([401, 403, 500]).not.toContain(res.status);
          });
        } else {
          it(`${role} => 403`, async () => {
            const res = await send(row, bearer(role));
            expect(res.status).toBe(403);
          });
        }
      }
    });
  }
});

describe("stats: revenueThisMonth solo para superadmin", () => {
  it("admin y employee no reciben revenueThisMonth", async () => {
    for (const role of ["admin", "employee"] as TestRole[]) {
      const res = await request(app).get("/api/stats").set("X-Workspace", "all").set("Authorization", bearer(role));
      expect(res.status).toBe(200);
      expect(res.body).not.toHaveProperty("revenueThisMonth");
    }
  });

  it("superadmin sí lo recibe", async () => {
    const res = await request(app).get("/api/stats").set("X-Workspace", "all").set("Authorization", bearer("superadmin"));
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty("revenueThisMonth");
  });
});

describe("workspace consolidado viejo eliminado", () => {
  it("GET /api/workspaces/dashboard/consolidated ya no existe", async () => {
    const res = await request(app).get("/api/workspaces/dashboard/consolidated").set("Authorization", bearer("admin"));
    expect(res.status).toBe(404);
  });
});

describe("operational-costs: ingreso y ganancia solo para superadmin (F2)", () => {
  const listSql = () => fakeDb.sqlMatching(/FROM service_operational_costs soc/).map((c) => c.sql).join("\n");

  it("admin y employee: el SQL no selecciona revenue_amount ni profit_amount", async () => {
    for (const role of ["admin", "employee"] as TestRole[]) {
      fakeDb.reset();
      fakeDb.on(/FROM service_operational_costs soc/, [[{ id: 1, cost_amount: 10 }], []]);
      const res = await request(app).get("/api/operational-costs").set("X-Workspace", "all").set("Authorization", bearer(role));
      expect(res.status).toBe(200);
      expect(listSql()).not.toMatch(/revenue_amount|profit_amount/);
      const svc = await request(app).get("/api/operational-costs/service/1").set("X-Workspace", "all").set("Authorization", bearer(role));
      expect(svc.status).toBe(200);
      expect(listSql()).not.toMatch(/revenue_amount|profit_amount/);
    }
  });

  it("superadmin sí recibe revenue_amount y profit_amount", async () => {
    await request(app).get("/api/operational-costs").set("X-Workspace", "all").set("Authorization", bearer("superadmin"));
    expect(listSql()).toMatch(/soc\.revenue_amount, soc\.profit_amount/);
  });

  it("admin/employee no pueden enviar revenueAmount (400); sin él se crea con el precio del servicio", async () => {
    const body = { serviceId: 1, clientUserId: 4, costAmount: 5, costDate: "2026-01-01" };
    const denied = await request(app).post("/api/operational-costs").set("X-Workspace", "all").set("Authorization", bearer("admin"))
      .send({ ...body, revenueAmount: 100 });
    expect(denied.status).toBe(400);
    fakeDb.on(/AS price/, [[{ price: 250 }], []]);
    const ok = await request(app).post("/api/operational-costs").set("X-Workspace", "all").set("Authorization", bearer("employee")).send(body);
    expect(ok.status).toBe(200);
    expect(fakeDb.sqlMatching(/INSERT INTO service_operational_costs/)[0].params[4]).toBe(250);
    const patch = await request(app).patch("/api/operational-costs/1").set("X-Workspace", "all").set("Authorization", bearer("admin"))
      .send({ revenueAmount: 1 });
    expect(patch.status).toBe(400);
  });
});

describe("Usuarios y Clientes visibles para superadmin (D1-D3)", () => {
  it("GET /api/user-management/users incluye al superadmin", async () => {
    await request(app).get("/api/user-management/users").set("X-Workspace", "all").set("Authorization", bearer("superadmin"));
    const sql = fakeDb.sqlMatching(/FROM users u\s+WHERE u\.role IN/)[0].sql;
    expect(sql).toMatch(/u\.role IN \('superadmin', 'admin', 'employee'\)/);
  });

  it("GET /api/workspaces/my como superadmin devuelve todos los workspaces activos (sin depender de membresías)", async () => {
    fakeDb.on(/LEFT JOIN user_workspaces uw ON uw\.workspace_id = w\.id AND uw\.user_id = \?/, [[
      { id: 1, name: "General", role_in_workspace: "owner" },
      { id: 3, name: "PROVIAL", role_in_workspace: "owner" },
    ], []]);
    const res = await request(app).get("/api/workspaces/my").set("Authorization", bearer("superadmin"));
    expect(res.status).toBe(200);
    expect(res.body.map((w: any) => w.id)).toEqual([1, 3]);
    const sql = fakeDb.sqlMatching(/FROM workspaces w/)[0].sql;
    expect(sql).not.toMatch(/INNER JOIN user_workspaces/);
  });

  it("admin: /api/workspaces/my sigue usando solo sus membresías", async () => {
    await request(app).get("/api/workspaces/my").set("Authorization", bearer("admin"));
    expect(fakeDb.sqlMatching(/INNER JOIN user_workspaces uw ON uw\.workspace_id = w\.id/)).toHaveLength(1);
  });

  it("superadmin sin X-Workspace en /api/client-management => consulta consolidada de todos los workspaces activos", async () => {
    fakeDb.on(/SELECT id FROM workspaces WHERE is_active = TRUE/, [[{ id: 1 }, { id: 3 }, { id: 4 }], []]);
    fakeDb.on(/FROM users u\s+LEFT JOIN users assigned_user/, (_sql, p) => [[...p.map((id: number) => ({ id }))], []]);
    const res = await request(app).get("/api/client-management").set("Authorization", bearer("superadmin"));
    expect(res.status).toBe(200);
    const sql = fakeDb.sqlMatching(/FROM users u\s+LEFT JOIN users assigned_user/)[0];
    expect(sql.sql).toMatch(/cp\.workspace_id IN \(\?,\?,\?\)/);
    expect(sql.params).toEqual([1, 3, 4]);
    expect(sql.sql).toMatch(/pending_approval/);
  });
});
