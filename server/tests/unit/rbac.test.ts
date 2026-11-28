import { describe, it, expect, vi } from "vitest";
import { requireRoles, roleSatisfies, isAdminRole, isSuperadmin } from "../../src/middleware/rbac";
import { requireRoles as requireRolesFromAuth } from "../../src/middleware/auth";

function run(mw: any, user?: any) {
  const req: any = { user };
  const res: any = { statusCode: 200, body: undefined };
  res.status = vi.fn((c: number) => { res.statusCode = c; return res; });
  res.json = vi.fn((b: any) => { res.body = b; return res; });
  const next = vi.fn();
  mw(req, res, next);
  return { res, next };
}

describe("requireRoles (implementación única)", () => {
  it("auth.ts re-exporta la misma función de rbac.ts", () => {
    expect(requireRolesFromAuth).toBe(requireRoles);
  });

  it("sin usuario autenticado => 401", () => {
    const { res, next } = run(requireRoles("admin"));
    expect(res.statusCode).toBe(401);
    expect(next).not.toHaveBeenCalled();
  });

  it("admin pasa una ruta de admin; employee y client reciben 403", () => {
    expect(run(requireRoles("admin"), { role: "admin" }).next).toHaveBeenCalled();
    expect(run(requireRoles("admin"), { role: "employee" }).res.statusCode).toBe(403);
    expect(run(requireRoles("admin"), { role: "client" }).res.statusCode).toBe(403);
  });

  it("superadmin pasa cualquier guard que incluya admin", () => {
    expect(run(requireRoles("admin"), { role: "superadmin" }).next).toHaveBeenCalled();
    expect(run(requireRoles("admin", "employee"), { role: "superadmin" }).next).toHaveBeenCalled();
  });

  it("rutas de finanzas (solo superadmin): admin, employee y client => 403", () => {
    const guard = requireRoles("superadmin");
    expect(run(guard, { role: "superadmin" }).next).toHaveBeenCalled();
    for (const role of ["admin", "employee", "client"]) {
      expect(run(guard, { role }).res.statusCode).toBe(403);
    }
  });

  it("superadmin NO pasa una ruta exclusiva de employee/client", () => {
    expect(run(requireRoles("client"), { role: "superadmin" }).res.statusCode).toBe(403);
    expect(run(requireRoles("employee"), { role: "superadmin" }).res.statusCode).toBe(403);
  });

  it("helpers de rol", () => {
    expect(roleSatisfies(undefined, ["admin"])).toBe(false);
    expect(roleSatisfies("superadmin", ["admin"])).toBe(true);
    expect(isAdminRole("admin")).toBe(true);
    expect(isAdminRole("superadmin")).toBe(true);
    expect(isAdminRole("employee")).toBe(false);
    expect(isSuperadmin("admin")).toBe(false);
    expect(isSuperadmin("superadmin")).toBe(true);
  });
});
