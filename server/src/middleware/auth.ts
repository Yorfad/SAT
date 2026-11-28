import jwt, { TokenExpiredError, JsonWebTokenError } from "jsonwebtoken";
import { Request, Response, NextFunction } from "express";
import { env } from "../config/env";
import { getPool } from "../config/database";


/**
 * Valida el JWT y, en cada petición, consulta el estado real del usuario en BD:
 * - usuario inexistente o desactivado (is_active = 0) => 401, aunque el JWT siga vigente;
 * - el rol efectivo es el de la BD (users.role), no el del JWT (un cambio de rol aplica de inmediato).
 * Los tokens que no son JWT (p. ej. el token de un enlace de registro) fallan en jwt.verify => 401.
 */
export async function authenticateToken(req: Request, res: Response, next: NextFunction) {
  const hdr = req.headers.authorization || "";
  const token = hdr.startsWith("Bearer ") ? hdr.slice(7) : null;

  if (!token) {
    return res.status(401).json({ message: "Sin token" });
  }

  try {
    const payload = jwt.verify(token, env.jwtSecret) as any;

    const db: any = (req as any).db || getPool();
    const [rows]: any = await db.query(
      "SELECT u.role, u.is_active FROM users u WHERE u.id = ? LIMIT 1",
      [payload.sub]
    );
    const current = rows && rows[0];
    const active = current && (current.is_active === 1 || current.is_active === true || current.is_active === "1");
    if (!current || !active || typeof current.role !== "string" || !current.role) {
      return res.status(401).json({ message: "Cuenta inactiva o inexistente", code: "ACCOUNT_INACTIVE" });
    }

    // Map 'sub' to 'id' for easier access in controllers; rol efectivo desde la BD
    (req as any).user = { ...payload, id: payload.sub, role: current.role };
    next();
  } catch (err) {
    if (err instanceof TokenExpiredError) {
      console.warn(`[AUTH] Token expirado: exp=${err.expiredAt}`);
      return res.status(401).json({ message: "Token expirado", code: "TOKEN_EXPIRED" });
    }
    if (err instanceof JsonWebTokenError) {
      console.warn(`[AUTH] Token inválido: ${err.message}`);
      return res.status(401).json({ message: "Token inválido", code: "TOKEN_INVALID" });
    }
    console.error(`[AUTH] Error inesperado:`, err);
    res.status(401).json({ message: "Error de autenticación" });
  }
}

// Single implementation lives in rbac.ts (includes superadmin as superset of admin)
export { requireRoles } from "./rbac";
