import { Request, Response } from "express";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import jwt, { Secret, SignOptions } from "jsonwebtoken";
import { env } from "../config/env";
import { sha256Hex } from "../utils/encryption";
import { WorkspaceService } from "../services/workspace.service";
import { PermissionService } from "../services/permission.service";
import { isAdminRole } from "../middleware/rbac";

/**
 * Build the session permission keys.
 * admin/superadmin -> ['*']; other roles -> granted keys (column is `is_granted`).
 */
export function buildPermissionKeys(
  role: string,
  rows: Array<{ permission_key: string; is_granted?: any }>
): string[] {
  if (isAdminRole(role)) return ["*"];
  const keys = rows
    .filter((p) => p.is_granted === true || p.is_granted === 1 || p.is_granted === "1")
    .map((p) => p.permission_key);
  return Array.from(new Set(keys));
}

// Función para generar token de reset (se guarda solo su SHA-256)
function generateResetToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

/** Public front-end base URL (no trailing slash), from server configuration only. */
export function publicAppUrl(): string {
  const base = process.env.APP_PUBLIC_URL || env.corsOrigin[0] || "http://localhost:5173";
  return base.trim().replace(/\/+$/, "");
}


export async function login(req: Request, res: Response) {
const db = req.db!;
const { email, password } = req.body;
const [rows] = await db.query(
`SELECT id, email, password_hash, full_name, role, is_active, deactivation_reason, deactivated_at FROM users WHERE email=? LIMIT 1`,
[email]
);
const u = (rows as any[])[0];

// Verificar que el usuario existe
if (!u) {
  console.warn(`[AUTH] Login fallido: email no encontrado - ${email}`);
  return res.status(400).json({ message: "Credenciales inválidas" });
}

// Verificar contraseña
const ok = await bcrypt.compare(password, u.password_hash);
if (!ok) {
  console.warn(`[AUTH] Login fallido: contraseña incorrecta - ${email}`);
  return res.status(400).json({ message: "Credenciales inválidas" });
}

// Verificar si el cliente está desactivado
if (!u.is_active) {
  return res.status(403).json({
    message: "Cuenta desactivada",
    reason: u.deactivation_reason || "No especificado",
    deactivated_at: u.deactivated_at
  });
}

const secret: Secret = env.jwtSecret;
const opts: SignOptions = { expiresIn: env.jwtExpiresIn };

// Obtener workspace primario del usuario
const workspaceService = new WorkspaceService(db);
const primaryWorkspace = await workspaceService.getPrimaryWorkspace(u.id);
const userWorkspaces = await workspaceService.getUserWorkspaces(u.id, u.role);

// Obtener permisos efectivos del usuario
const permissionService = new PermissionService(db);
let permissions: string[] = [];

// admin y superadmin tienen todos los permisos implícitamente ('*')
if (isAdminRole(u.role)) {
  permissions = buildPermissionKeys(u.role, []);
} else {
  const effectivePermissions = await permissionService.getUserEffectivePermissions(u.id);
  permissions = buildPermissionKeys(u.role, effectivePermissions);
}

const token = jwt.sign(
  {
    sub: u.id,
    role: u.role,
    name: u.full_name,
    tenant: req.tenantSlug,
    defaultWorkspace: primaryWorkspace?.slug || null
  },
  secret,
  opts
);
res.json({
  token,
  user: {
    id: u.id,
    full_name: u.full_name,
    email: u.email,
    role: u.role,
    is_active: u.is_active,
    default_workspace: primaryWorkspace,
    workspaces: userWorkspaces
  },
  permissions, // Lista de permisos efectivos
  tenant: req.tenantSlug
});
}


/**
 * Login para clientes móviles usando NIT + contraseña
 * Incluye verificación de contraseña temporal que debe cambiarse
 */
export async function clientLogin(req: Request, res: Response) {
  const db = req.db!;
  const { nit, password } = req.body;

  // Buscar usuario cliente por NIT
  const [rows] = await db.query(
    `SELECT u.id, u.email, u.password_hash, u.full_name, u.role, u.nit, u.is_active,
            u.deactivation_reason, u.deactivated_at,
            u.must_change_password, u.password_changed_at,
            cp.overall_rating, cp.phone_number
     FROM users u
     LEFT JOIN clients_profiles cp ON cp.user_id = u.id
     WHERE u.nit = ? AND u.role = 'client'
     LIMIT 1`,
    [nit]
  );
  const u = (rows as any[])[0];

  if (!u) {
    return res.status(401).json({ message: "NIT o contraseña incorrectos" });
  }

  // Verificar contraseña
  const ok = await bcrypt.compare(password, u.password_hash);
  if (!ok) {
    return res.status(401).json({ message: "NIT o contraseña incorrectos" });
  }

  // Verificar si está activo (registrado por enlace y aún sin aprobar: inactivo y nunca desactivado)
  if (!u.is_active && !u.deactivated_at) {
    return res.status(403).json({
      message: "Tu cuenta está pendiente de aprobación por el despacho",
      pending_approval: true
    });
  }
  if (!u.is_active) {
    return res.status(403).json({
      message: "Cuenta desactivada",
      reason: u.deactivation_reason || "Contacte al administrador",
      deactivated_at: u.deactivated_at
    });
  }

  const secret: Secret = env.jwtSecret;
  const opts: SignOptions = { expiresIn: env.jwtExpiresIn };

  // Obtener workspace del cliente
  const workspaceService = new WorkspaceService(db);
  const primaryWorkspace = await workspaceService.getPrimaryWorkspace(u.id);
  const clientPermissions = buildPermissionKeys(
    u.role,
    await new PermissionService(db).getUserEffectivePermissions(u.id)
  );

  const token = jwt.sign(
    {
      sub: u.id,
      role: u.role,
      name: u.full_name,
      tenant: req.tenantSlug,
      defaultWorkspace: primaryWorkspace?.slug || null
    },
    secret,
    opts
  );

  // Verificar si debe cambiar contraseña
  const mustChangePassword = u.must_change_password === 1 || u.must_change_password === true;

  res.json({
    token,
    user: {
      id: u.id,
      full_name: u.full_name,
      email: u.email,
      nit: u.nit,
      phone_number: u.phone_number,
      role: u.role,
      is_active: u.is_active,
      overall_rating: u.overall_rating,
      workspace: primaryWorkspace
    },
    permissions: clientPermissions,
    tenant: req.tenantSlug,
    // Indicadores de contraseña
    mustChangePassword: mustChangePassword,
    passwordNeverChanged: !u.password_changed_at,
    // Mensaje amigable si debe cambiar
    ...(mustChangePassword && {
      passwordMessage: "Tu contraseña es temporal. Por seguridad, debes crear una nueva contraseña personal."
    })
  });
}


/**
 * POST /auth/change-password
 * Permite al cliente autenticado cambiar su contraseña
 * Usado cuando must_change_password = true o cambio voluntario
 */
export async function changePassword(req: Request, res: Response) {
  const db = req.db!;
  const userId = (req as any).user?.sub;
  const { currentPassword, newPassword, confirmPassword } = req.body;

  if (!userId) {
    return res.status(401).json({ message: "No autenticado" });
  }

  // Validaciones
  if (!newPassword || newPassword.length < 6) {
    return res.status(400).json({
      message: "La nueva contraseña debe tener al menos 6 caracteres"
    });
  }

  if (newPassword !== confirmPassword) {
    return res.status(400).json({
      message: "Las contraseñas no coinciden"
    });
  }

  // Obtener usuario
  const [[user]]: any = await db.query(
    'SELECT id, nit, password_hash, must_change_password FROM users WHERE id = ?',
    [userId]
  );

  if (!user) {
    return res.status(404).json({ message: "Usuario no encontrado" });
  }

  // Si NO es cambio obligatorio, verificar contraseña actual
  if (!user.must_change_password && currentPassword) {
    const validPassword = await bcrypt.compare(currentPassword, user.password_hash);
    if (!validPassword) {
      return res.status(400).json({ message: "La contraseña actual es incorrecta" });
    }
  }

  // Validar que la nueva contraseña no sea igual al NIT
  if (newPassword === user.nit) {
    return res.status(400).json({
      message: "Por seguridad, tu contraseña no puede ser igual a tu NIT"
    });
  }

  // Hashear nueva contraseña
  const passwordHash = await bcrypt.hash(newPassword, 10);

  // Actualizar contraseña y quitar flag de temporal
  await db.query(
    `UPDATE users SET
      password_hash = ?,
      must_change_password = FALSE,
      password_changed_at = NOW()
     WHERE id = ?`,
    [passwordHash, userId]
  );

  // Registrar en historial
  const action = user.must_change_password ? 'first_login_change' : 'changed_by_user';
  await db.query(
    `INSERT INTO password_history (user_id, action, ip_address, user_agent)
     VALUES (?, ?, ?, ?)`,
    [userId, action, req.ip, req.headers['user-agent']]
  );

  console.log(`[PASSWORD-CHANGE] Usuario ${userId} cambió su contraseña`);

  res.json({
    success: true,
    message: "¡Contraseña actualizada exitosamente!",
    tips: [
      "Recuerda tu nueva contraseña",
      "No la compartas con nadie",
      "Si la olvidas, puedes restablecerla desde 'Olvidé mi contraseña'"
    ]
  });
}


/**
 * POST /auth/forgot-password
 * Solicita restablecimiento de contraseña por email
 * NO requiere autenticación
 */
export async function forgotPassword(req: Request, res: Response) {
  const db = req.db!;
  const { email, nit } = req.body;

  // Buscar usuario por email O nit (para clientes)
  let query = 'SELECT id, email, full_name, nit FROM users WHERE ';
  let params: any[] = [];

  if (email) {
    query += 'email = ?';
    params.push(email);
  } else if (nit) {
    query += 'nit = ? AND role = "client"';
    params.push(nit);
  } else {
    return res.status(400).json({
      message: "Ingresa tu correo electrónico o NIT"
    });
  }

  const [[user]]: any = await db.query(query, params);

  // SIEMPRE responder igual (seguridad: no revelar si existe)
  const successMessage = {
    success: true,
    message: "Si el correo/NIT está registrado, recibirás instrucciones para restablecer tu contraseña.",
    hint: "Revisa tu bandeja de entrada y spam"
  };

  if (!user || !user.email) {
    // Usuario no encontrado o sin email, pero no revelamos esto
    console.log(`[FORGOT-PASSWORD] Intento con ${email || nit} - no encontrado o sin email`);
    return res.json(successMessage);
  }

  // Generar token de reset
  const resetToken = generateResetToken();
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 horas

  // Guardar token en BD
  await db.query(
    `UPDATE users SET
      password_reset_token = ?,
      password_reset_expires = ?
     WHERE id = ?`,
    [sha256Hex(resetToken), expiresAt, user.id]
  );

  // Se envía el enlace por correo (pendiente de integrar). Nunca se registra el token en logs.
  // La URL se construye desde la configuración del servidor (APP_PUBLIC_URL o el primer CORS_ORIGIN),
  // nunca desde cabeceras de la petición (evita envenenamiento del enlace de restablecimiento).
  const resetUrl = `${publicAppUrl()}/reset-password?token=${resetToken}`;
  void resetUrl;
  console.log(`[FORGOT-PASSWORD] Solicitud de restablecimiento para el usuario ${user.id}`);

  // En producción, aquí iría el envío de email:
  // await sendResetPasswordEmail(user.email, user.full_name, resetUrl);

  res.json(successMessage);
}


/**
 * POST /auth/reset-password-with-token
 * Restablece la contraseña usando el token del email
 * NO requiere autenticación
 */
export async function resetPasswordWithToken(req: Request, res: Response) {
  const db = req.db!;
  const { token, newPassword, confirmPassword } = req.body;

  if (!token) {
    return res.status(400).json({ message: "Token de restablecimiento requerido" });
  }

  if (!newPassword || newPassword.length < 6) {
    return res.status(400).json({
      message: "La contraseña debe tener al menos 6 caracteres"
    });
  }

  if (newPassword !== confirmPassword) {
    return res.status(400).json({ message: "Las contraseñas no coinciden" });
  }

  // Buscar usuario con token válido
  const [[user]]: any = await db.query(
    `SELECT id, nit, password_reset_expires
     FROM users
     WHERE password_reset_token = ?`,
    [sha256Hex(String(token))]
  );

  if (!user) {
    return res.status(400).json({
      message: "El enlace de restablecimiento no es válido",
      expired: true
    });
  }

  // Verificar que no haya expirado
  if (new Date() > new Date(user.password_reset_expires)) {
    // Limpiar token expirado
    await db.query(
      'UPDATE users SET password_reset_token = NULL, password_reset_expires = NULL WHERE id = ?',
      [user.id]
    );
    return res.status(400).json({
      message: "El enlace de restablecimiento ha expirado. Solicita uno nuevo.",
      expired: true
    });
  }

  // Validar que no sea igual al NIT
  if (newPassword === user.nit) {
    return res.status(400).json({
      message: "Por seguridad, tu contraseña no puede ser igual a tu NIT"
    });
  }

  // Hashear nueva contraseña
  const passwordHash = await bcrypt.hash(newPassword, 10);

  // Actualizar contraseña y limpiar token
  await db.query(
    `UPDATE users SET
      password_hash = ?,
      password_reset_token = NULL,
      password_reset_expires = NULL,
      must_change_password = FALSE,
      password_changed_at = NOW()
     WHERE id = ?`,
    [passwordHash, user.id]
  );

  // Registrar en historial
  await db.query(
    `INSERT INTO password_history (user_id, action, ip_address, user_agent)
     VALUES (?, 'reset_by_email', ?, ?)`,
    [user.id, req.ip, req.headers['user-agent']]
  );

  console.log(`[PASSWORD-RESET-EMAIL] Usuario ${user.id} restableció su contraseña por email`);

  res.json({
    success: true,
    message: "¡Contraseña restablecida exitosamente!",
    nextStep: "Ahora puedes iniciar sesión con tu nueva contraseña"
  });
}


/**
 * GET /auth/verify-reset-token
 * Verifica si un token de reset es válido (antes de mostrar el form)
 */
export async function verifyResetToken(req: Request, res: Response) {
  const db = req.db!;
  const { token } = req.query;

  if (!token) {
    return res.status(400).json({ valid: false, message: "Token requerido" });
  }

  const [[user]]: any = await db.query(
    `SELECT id, full_name, password_reset_expires
     FROM users
     WHERE password_reset_token = ?`,
    [sha256Hex(String(token))]
  );

  if (!user) {
    return res.json({
      valid: false,
      message: "El enlace no es válido o ya fue utilizado"
    });
  }

  if (new Date() > new Date(user.password_reset_expires)) {
    return res.json({
      valid: false,
      message: "El enlace ha expirado. Solicita uno nuevo.",
      expired: true
    });
  }

  res.json({
    valid: true,
    userName: user.full_name
  });
}