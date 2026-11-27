import { Request, Response, NextFunction } from "express";
import { getPool } from "../config/database";
import { PermissionService } from "../services/permission.service";

// Identificador interno fijo: el sistema es una instancia aislada (no multi-tenant).
// Debe coincidir con el valor ya almacenado en filas existentes (p.ej. external_incomes.tenant).
const INSTANCE_SLUG = "acme";

declare global {
  namespace Express {
    interface Request {
      db?: ReturnType<typeof getPool>;
      tenantSlug?: string;
      tenantSettings?: { branding: any; features: string[] };
      permissionService?: PermissionService;
    }
  }
}

/**
 * Adjunta la conexión a la base de datos a cada request.
 * El sistema es una instancia aislada: no hay selección de tenant por
 * header/subdominio/JWT, siempre se usa la misma base de datos.
 */
export function resolveTenant(req: Request, res: Response, next: NextFunction) {
  req.db = getPool();
  req.tenantSlug = INSTANCE_SLUG;
  req.permissionService = new PermissionService(req.db);
  next();
}
