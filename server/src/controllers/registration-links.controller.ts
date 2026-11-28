import { Request, Response } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { WorkspaceService } from "../services/workspace.service";
import { isSuperadmin } from "../middleware/rbac";
import { sha256Hex, randomUrlToken } from "../utils/encryption";
import { publicAppUrl } from "./auth.controller";

/**
 * Enlaces de registro de clientes (un solo uso).
 *
 * - El token es aleatorio (32 bytes, base64url => 43 caracteres) y se entrega en claro UNA sola vez.
 * - En BD solo se guarda su SHA-256 (token_hash). Nunca se registra el token ni el cuerpo en logs.
 * - El token solo sirve en /api/public/registration-links/{lookup,register}: no es un JWT, así que
 *   authenticateToken lo rechaza (401) en cualquier otra ruta.
 * - Toda cuenta creada por enlace queda PENDIENTE (users.is_active = 0) hasta que un admin la active.
 */

export const MAX_PENDING_LINKS_PER_WORKSPACE = 30;
export const INVALID_LINK_MESSAGE = "Enlace no válido o vencido";
export const GENERIC_REGISTER_ERROR =
  "No se pudo completar el registro. Revisa tus datos o contacta al despacho.";

const EXPIRES_IN_HOURS = { "24h": 24, "72h": 72, "7d": 168 } as const;

/** Formato exacto del token: 43 caracteres base64url. */
export const TOKEN_REGEX = /^[A-Za-z0-9_-]{43}$/;

// ---------------------------------------------------------------------------
// Esquemas (estrictos: cualquier campo no declarado => 400)
// ---------------------------------------------------------------------------

const noControlChars = (v: string) => !/[\u0000-\u001F\u007F]/.test(v);

export const CreateLinkSchema = z
  .object({
    workspaceId: z.number().int().positive(),
    label: z
      .string()
      .trim()
      .max(100, "La etiqueta admite como máximo 100 caracteres")
      .refine(noControlChars, "La etiqueta contiene caracteres no permitidos")
      .optional(),
    expiresIn: z.enum(["24h", "72h", "7d"]).default("72h"),
  })
  .strict();

export const ListLinksQuerySchema = z
  .object({ workspaceId: z.coerce.number().int().positive().optional() })
  .strict();

export const LookupSchema = z.object({ token: z.string().max(128) }).strict();

const emptyToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

export const RegisterSchema = z
  .object({
    token: z.string().max(128),
    fullName: z
      .string()
      .trim()
      .min(3, "El nombre debe tener al menos 3 caracteres")
      .max(120, "El nombre admite como máximo 120 caracteres")
      .regex(/^[\p{L}\p{M}][\p{L}\p{M} .'-]*$/u, "El nombre solo puede contener letras, espacios, punto, apóstrofe y guion")
      .transform((v) => v.replace(/\s+/g, " ")),
    nit: z
      .string()
      .trim()
      .min(4, "El NIT debe tener al menos 4 caracteres")
      .max(20, "El NIT admite como máximo 20 caracteres")
      .regex(/^[0-9]+(?:-?[0-9kK])?$/, "El NIT solo puede contener dígitos, un guion y la letra K final")
      .transform((v) => v.toUpperCase()),
    password: z
      .string()
      .min(8, "La contraseña debe tener al menos 8 caracteres")
      .refine((v) => Buffer.byteLength(v, "utf8") <= 72, "La contraseña es demasiado larga (máximo 72 bytes)"),
    email: z.preprocess(
      emptyToUndefined,
      z.string().trim().toLowerCase().max(254, "Correo demasiado largo").email("Correo electrónico inválido").optional()
    ),
    phoneNumber: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .trim()
        .min(8, "El teléfono debe tener al menos 8 caracteres")
        .max(20, "El teléfono admite como máximo 20 caracteres")
        .regex(/^\+?[0-9][0-9 -]*$/, "El teléfono solo puede contener dígitos, +, espacios y guiones")
        .optional()
    ),
  })
  .strict();

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Correo marcador para clientes registrados sin correo (no entregable). */
export function placeholderEmail(nit: string): string {
  return `cliente-${nit.toLowerCase()}@sin-correo.invalid`;
}

function invalidLink(res: Response) {
  return res.status(404).json({ message: INVALID_LINK_MESSAGE });
}

const STATUS_SQL = `CASE
    WHEN l.revoked_at IS NOT NULL THEN 'revoked'
    WHEN l.used_at IS NOT NULL THEN 'used'
    WHEN l.expires_at <= NOW() THEN 'expired'
    ELSE 'pending'
  END`;

// ---------------------------------------------------------------------------
// Administración (requireRoles('admin'): admin y superadmin)
// ---------------------------------------------------------------------------

/** POST /api/registration-links */
export async function createRegistrationLink(req: Request, res: Response) {
  const db = req.db!;
  const user = (req as any).user;
  const { workspaceId, label, expiresIn } = req.body as z.infer<typeof CreateLinkSchema>;

  // Primero la membresía (un admin no puede sondear qué workspaces existen), luego la existencia
  if (!isSuperadmin(user.role)) {
    const hasAccess = await new WorkspaceService(db).userHasAccessToWorkspace(user.id, workspaceId, user.role);
    if (!hasAccess) return res.status(403).json({ message: "No tienes acceso a este workspace" });
  }

  const [[workspace]]: any = await db.query(
    "SELECT id, name FROM workspaces WHERE id = ? AND is_active = TRUE LIMIT 1",
    [workspaceId]
  );
  if (!workspace) return res.status(404).json({ message: "Workspace no encontrado" });

  const [[pending]]: any = await db.query(
    `SELECT COUNT(*) AS pending FROM client_registration_links
      WHERE workspace_id = ? AND used_at IS NULL AND revoked_at IS NULL AND expires_at > NOW()`,
    [workspaceId]
  );
  if (Number(pending?.pending || 0) >= MAX_PENDING_LINKS_PER_WORKSPACE) {
    return res.status(409).json({
      message: `Este workspace ya tiene ${MAX_PENDING_LINKS_PER_WORKSPACE} enlaces pendientes. Revoca alguno antes de crear otro.`,
    });
  }

  const token = randomUrlToken(32);
  const hours = EXPIRES_IN_HOURS[expiresIn];
  const [result]: any = await db.query(
    `INSERT INTO client_registration_links (token_hash, workspace_id, label, created_by_user_id, expires_at)
     VALUES (?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL ? HOUR))`,
    [sha256Hex(token), workspaceId, label || null, user.id, hours]
  );
  const id = result.insertId;
  const [[row]]: any = await db.query("SELECT expires_at FROM client_registration_links WHERE id = ?", [id]);

  res.setHeader("Cache-Control", "no-store");
  // El token se devuelve en claro solo aquí; viaja en el fragmento (#t=) para que no llegue a logs de servidor.
  res.status(201).json({
    id,
    url: `${publicAppUrl()}/registro#t=${token}`,
    expiresAt: row?.expires_at ?? null,
  });
}

/** GET /api/registration-links?workspaceId= */
export async function listRegistrationLinks(req: Request, res: Response) {
  const db = req.db!;
  const user = (req as any).user;
  const parsed = ListLinksQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ message: "Parámetros inválidos" });
  const { workspaceId } = parsed.data;

  const service = new WorkspaceService(db);
  let ids: number[];
  if (workspaceId) {
    if (!(await service.userHasAccessToWorkspace(user.id, workspaceId, user.role))) {
      return res.status(403).json({ message: "No tienes acceso a este workspace" });
    }
    ids = [workspaceId];
  } else {
    ids = await service.getAccessibleWorkspaceIds(user.id, user.role);
  }
  if (ids.length === 0) return res.json([]);

  // Nunca se seleccionan token ni token_hash
  const [rows]: any = await db.query(
    `SELECT l.id, l.workspace_id, w.name AS workspace_name, l.label,
            l.created_at, l.expires_at, l.used_at, l.revoked_at,
            l.created_by_user_id, cu.full_name AS created_by_name,
            l.used_by_user_id, uu.full_name AS used_by_name,
            ${STATUS_SQL} AS status
       FROM client_registration_links l
       JOIN workspaces w ON w.id = l.workspace_id
       LEFT JOIN users cu ON cu.id = l.created_by_user_id
       LEFT JOIN users uu ON uu.id = l.used_by_user_id
      WHERE l.workspace_id IN (${ids.map(() => "?").join(",")})
      ORDER BY l.created_at DESC, l.id DESC
      LIMIT 200`,
    ids
  );
  res.setHeader("Cache-Control", "no-store");
  res.json(rows);
}

/** POST /api/registration-links/:id/revoke (idempotente) */
export async function revokeRegistrationLink(req: Request, res: Response) {
  const db = req.db!;
  const user = (req as any).user;
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: "Id inválido" });

  const [[link]]: any = await db.query(
    "SELECT id, workspace_id, used_at, revoked_at FROM client_registration_links WHERE id = ? LIMIT 1",
    [id]
  );
  if (!link) return res.status(404).json({ message: "Enlace no encontrado" });
  if (!(await new WorkspaceService(db).userHasAccessToWorkspace(user.id, link.workspace_id, user.role))) {
    return res.status(404).json({ message: "Enlace no encontrado" });
  }
  if (link.revoked_at) return res.json({ success: true, status: "revoked" });
  if (link.used_at) return res.status(409).json({ message: "El enlace ya fue utilizado y no se puede revocar" });

  await db.query(
    `UPDATE client_registration_links SET revoked_at = NOW(), revoked_by_user_id = ?
      WHERE id = ? AND revoked_at IS NULL AND used_at IS NULL`,
    [user.id, id]
  );
  res.json({ success: true, status: "revoked" });
}

// ---------------------------------------------------------------------------
// Público (sin JWT)
// ---------------------------------------------------------------------------

/** POST /api/public/registration-links/lookup — no consume el enlace */
export async function lookupRegistrationLink(req: Request, res: Response) {
  const db = req.db!;
  const { token } = req.body as z.infer<typeof LookupSchema>;
  if (!TOKEN_REGEX.test(token)) return invalidLink(res);

  const [rows]: any = await db.query(
    `SELECT l.id, w.name AS workspace_name
       FROM client_registration_links l
       JOIN workspaces w ON w.id = l.workspace_id
      WHERE l.token_hash = ? AND l.used_at IS NULL AND l.revoked_at IS NULL
        AND l.expires_at > NOW() AND w.is_active = TRUE
      LIMIT 1`,
    [sha256Hex(token)]
  );
  if (!rows || rows.length === 0) return invalidLink(res);

  res.json({
    workspaceName: rows[0].workspace_name,
    requiredFields: ["fullName", "nit", "password"],
    optionalFields: ["email", "phoneNumber"],
  });
}

/** POST /api/public/registration-links/register — consume el enlace y crea el cliente (pendiente) */
export async function registerWithLink(req: Request, res: Response) {
  const db = req.db!;
  const { token, fullName, nit, password, email, phoneNumber } = req.body as z.infer<typeof RegisterSchema>;
  if (!TOKEN_REGEX.test(token)) return invalidLink(res);
  const tokenHash = sha256Hex(token);

  const conn: any = await (db as any).getConnection();
  let committed = false;
  try {
    await conn.beginTransaction();

    // 1. Bloquear el enlace: debe estar sin usar, sin revocar y vigente
    const [links]: any = await conn.query(
      `SELECT l.id, l.workspace_id
         FROM client_registration_links l
        WHERE l.token_hash = ? AND l.used_at IS NULL AND l.revoked_at IS NULL AND l.expires_at > NOW()
        LIMIT 1
        FOR UPDATE`,
      [tokenHash]
    );
    if (!links || links.length === 0) {
      await conn.rollback();
      return invalidLink(res);
    }
    const link = links[0];

    const [[workspace]]: any = await conn.query(
      "SELECT id FROM workspaces WHERE id = ? AND is_active = TRUE LIMIT 1",
      [link.workspace_id]
    );
    if (!workspace) {
      await conn.rollback();
      return invalidLink(res);
    }

    // 2. NIT / correo únicos (dentro de la transacción); respuesta genérica para no revelar existencia
    const [dupNit]: any = await conn.query("SELECT id FROM users WHERE nit = ? LIMIT 1", [nit]);
    let duplicated = dupNit && dupNit.length > 0;
    if (!duplicated && email) {
      const [dupEmail]: any = await conn.query("SELECT id FROM users WHERE email = ? LIMIT 1", [email]);
      duplicated = dupEmail && dupEmail.length > 0;
    }
    if (duplicated) {
      await conn.rollback();
      return res.status(400).json({ message: GENERIC_REGISTER_ERROR });
    }

    // 3. Crear el cliente SIEMPRE pendiente de aprobación (is_active = 0).
    // users.email es NOT NULL y UNIQUE: sin correo se usa un marcador no entregable derivado del NIT
    // (dominio reservado .invalid, RFC 2606), único porque el NIT ya se comprobó único.
    const storedEmail = email ?? placeholderEmail(nit);
    const passwordHash = await bcrypt.hash(password, 12);
    const [userResult]: any = await conn.query(
      `INSERT INTO users (email, password_hash, full_name, nit, role, is_active)
       VALUES (?, ?, ?, ?, 'client', 0)`,
      [storedEmail, passwordHash, fullName, nit]
    );
    const userId = userResult.insertId;

    await conn.query(
      `INSERT INTO clients_profiles (user_id, workspace_id, overall_rating, phone_number)
       VALUES (?, ?, 5.00, ?)`,
      [userId, link.workspace_id, phoneNumber ?? null]
    );

    await conn.query(
      `INSERT INTO user_workspaces (user_id, workspace_id, role_in_workspace, is_primary)
       VALUES (?, ?, 'viewer', TRUE)`,
      [userId, link.workspace_id]
    );
    // Sin auto-asignación de servicios: cada servicio se asigna al cliente por separado.

    // 4. Consumir el enlace (condición repetida: garantiza un solo uso)
    const [upd]: any = await conn.query(
      `UPDATE client_registration_links
          SET used_at = NOW(), used_by_user_id = ?, used_ip = ?
        WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL`,
      [userId, String(req.ip || "").slice(0, 45) || null, link.id]
    );
    if (!upd || upd.affectedRows !== 1) {
      await conn.rollback();
      return invalidLink(res);
    }

    await conn.commit();
    committed = true;
    console.log(`[REGISTRATION-LINK] Enlace ${link.id} usado: cliente ${userId} creado (pendiente de aprobación)`);
    return res.status(201).json({
      success: true,
      pendingApproval: true,
      message: "Registro recibido. Tu cuenta está pendiente de aprobación por el despacho.",
    });
  } catch (e: any) {
    if (!committed) {
      try { await conn.rollback(); } catch { /* ignore */ }
    }
    // No se registra el error completo: podría contener datos del formulario
    console.error(`[REGISTRATION-LINK] Error al registrar: ${e?.code || "UNKNOWN"}`);
    if (e?.code === "ER_DUP_ENTRY") return res.status(400).json({ message: GENERIC_REGISTER_ERROR });
    return res.status(500).json({ message: "Error interno" });
  } finally {
    conn.release();
  }
}
