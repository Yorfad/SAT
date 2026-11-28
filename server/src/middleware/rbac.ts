import { Request, Response, NextFunction } from "express";

/**
 * System roles (users.role). Two admin levels:
 * - superadmin: highest level, single system owner. Passes every admin guard.
 * - admin: workspace administrator (scope by membership in user_workspaces).
 */
export type AppRole = "superadmin" | "admin" | "employee" | "client";

export const ADMIN_ROLES: AppRole[] = ["admin", "superadmin"];

export function isSuperadmin(role: unknown): boolean {
  return role === "superadmin";
}

export function isAdminRole(role: unknown): boolean {
  return role === "admin" || role === "superadmin";
}

/**
 * Returns true when `userRole` satisfies the allowed list.
 * superadmin satisfies any list that contains "admin" (it is a superset of admin).
 */
export function roleSatisfies(userRole: unknown, allowed: readonly string[]): boolean {
  if (typeof userRole !== "string" || !userRole) return false;
  if (allowed.includes(userRole)) return true;
  if (userRole === "superadmin" && allowed.includes("admin")) return true;
  return false;
}

/**
 * Single role guard for the whole API (auth.ts re-exports this one).
 * 401 when there is no authenticated user, 403 when the role is not allowed.
 */
export function requireRoles(...roles: AppRole[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    const user = (req as any).user;
    if (!user) return res.status(401).json({ message: "No autenticado" });
    if (!roleSatisfies(user.role, roles)) return res.status(403).json({ message: "Acceso denegado" });
    next();
  };
}
