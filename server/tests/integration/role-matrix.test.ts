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
  { method: "get", path: "/api/board", allowed: STAFF },
  // Administración
  { method: "get", path: "/api/user-management/users", allowed: ADMIN },
  { method: "get", path: "/api/workspaces", allowed: ADMIN },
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
