-- ============================================
-- Migración 028: Sincronizar user_roles con users.role
-- ============================================
-- users.role es la autoridad para los guards de rutas (requireRoles).
-- user_roles es la fuente de requirePermission (RBAC granular).
-- Usuarios creados antes de este cambio no tenían fila en user_roles.
-- superadmin se mapea a la fila de rol 'admin' (no existe rol 'superadmin' en la tabla roles).
--
-- IMPORTANTE: hacer backup antes de ejecutar (constitución sec. 9):
--   mysqldump ... sat_acme > backups/sat_acme_antes_028.sql
-- Idempotente: se puede ejecutar más de una vez.
-- ============================================

-- Diagnóstico previo (opcional): usuarios sin su rol de sistema en user_roles
-- SELECT u.id, u.email, u.role FROM users u
--  JOIN roles r ON r.role_key = CASE WHEN u.role = 'superadmin' THEN 'admin' ELSE u.role END
--  WHERE NOT EXISTS (SELECT 1 FROM user_roles ur WHERE ur.user_id = u.id AND ur.role_id = r.id);

INSERT IGNORE INTO user_roles (user_id, role_id, is_active)
SELECT u.id, r.id, TRUE
FROM users u
-- COLLATE explícito: users.role y roles.role_key pueden tener cotejamientos distintos
JOIN roles r ON r.role_key COLLATE utf8mb4_unicode_ci =
  (CASE WHEN u.role = 'superadmin' THEN 'admin' ELSE u.role END) COLLATE utf8mb4_unicode_ci
WHERE u.role IN ('admin', 'employee', 'client', 'superadmin')
  AND NOT EXISTS (
    SELECT 1 FROM user_roles ur WHERE ur.user_id = u.id AND ur.role_id = r.id
  );

-- ============================================
-- FIN DE MIGRACIÓN 028
-- ============================================
