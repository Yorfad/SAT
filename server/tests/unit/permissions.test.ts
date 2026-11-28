import { describe, it, expect, vi } from "vitest";
import { buildPermissionKeys } from "../../src/controllers/auth.controller";
import { PermissionService } from "../../src/services/permission.service";
import { requirePermission } from "../../src/middleware/permissions";

describe("buildPermissionKeys (permisos de sesión)", () => {
  it("admin y superadmin => ['*']", () => {
    expect(buildPermissionKeys("admin", [])).toEqual(["*"]);
    expect(buildPermissionKeys("superadmin", [{ permission_key: "x", is_granted: 0 }])).toEqual(["*"]);
  });

  it("filtra por is_granted (antes usaba p.granted y siempre devolvía [])", () => {
    const rows = [
      { permission_key: "my-clients:view", is_granted: 1 },
      { permission_key: "infractions:resolve", is_granted: true },
      { permission_key: "users:manage", is_granted: 0 },
      { permission_key: "my-clients:view", is_granted: 1 },
    ];
    expect(buildPermissionKeys("employee", rows)).toEqual(["my-clients:view", "infractions:resolve"]);
  });
});

describe("PermissionService.hasPermission (pool stub)", () => {
  it("mapea has_permission y pasa usuario/permiso a la consulta", async () => {
    const execute = vi.fn(async () => [[{ has_permission: 1 }], []]);
    const svc = new PermissionService({ execute } as any);
    expect(await svc.hasPermission(9, "roles:manage")).toBe(true);
    expect((execute.mock.calls[0] as any[])[1]).toEqual([9, "roles:manage", 9, "roles:manage"]);
  });

  it("override directo en FALSE gana sobre el rol (COALESCE devuelve el primero no nulo)", async () => {
    const execute = vi.fn(async () => [[{ has_permission: 0 }], []]);
    const svc = new PermissionService({ execute } as any);
    expect(await svc.hasPermission(9, "roles:manage")).toBe(false);
    const sql = String((execute.mock.calls[0] as any[])[0]);
    expect(sql.indexOf("user_permissions")).toBeLessThan(sql.indexOf("role_permissions"));
  });

  it("error de BD => false", async () => {
    const svc = new PermissionService({ execute: async () => { throw new Error("x"); } } as any);
    expect(await svc.hasPermission(1, "a:b")).toBe(false);
  });
});

describe("requirePermission: admin y superadmin tienen todos los permisos", () => {
  for (const role of ["admin", "superadmin"]) {
    it(`${role} pasa sin consultar la BD`, async () => {
      const hasPermission = vi.fn();
      const req: any = { user: { id: 1, role }, permissionService: { hasPermission }, db: { execute: vi.fn() } };
      const next = vi.fn();
      await requirePermission("roles:manage")(req, {} as any, next);
      expect(next).toHaveBeenCalled();
      expect(hasPermission).not.toHaveBeenCalled();
    });
  }

  it("employee sin permiso => 403", async () => {
    const req: any = {
      user: { id: 3, role: "employee" },
      permissionService: { hasPermission: vi.fn(async () => false) },
      db: { execute: vi.fn(async () => [{}]) },
      headers: {},
      ip: "127.0.0.1",
      get: () => "",
    };
    const res: any = { status: vi.fn(() => res), json: vi.fn(() => res) };
    const next = vi.fn();
    await requirePermission("roles:manage")(req, res, next);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();
  });
});
