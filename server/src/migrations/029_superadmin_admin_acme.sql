-- ============================================
-- Migración 029: Asignar superadmin a admin@acme.com
-- ============================================
-- Dos niveles de administración:
--   superadmin: nivel más alto, un único usuario (admin@acme.com). Único con acceso a finanzas.
--   admin:      administrador de workspace (alcance por membresía en user_workspaces).
--
-- La migración 017 marca como superadmin al usuario id = 1. No se pudo verificar contra la BD
-- si id = 1 es admin@acme.com, por eso esta migración asigna el rol por email.
-- El resto de usuarios se deja como está.
--
-- IMPORTANTE: hacer backup antes de ejecutar (constitución sec. 9).
-- Idempotente.
-- ============================================

-- Diagnóstico previo (ejecutar y revisar):
-- SELECT id, email, role, is_active FROM users WHERE id = 1 OR email = 'admin@acme.com' OR role = 'superadmin';
-- Si aparece más de un superadmin (p.ej. id = 1 distinto de admin@acme.com), decidir manualmente
-- si ese otro usuario debe volver a 'admin':
--   UPDATE users SET role = 'admin' WHERE role = 'superadmin' AND email <> 'admin@acme.com';

-- Asegurar que el ENUM incluye superadmin (ya lo hace la 017; se repite por seguridad)
ALTER TABLE users MODIFY COLUMN role ENUM('client', 'admin', 'employee', 'superadmin') NOT NULL;

UPDATE users SET role = 'superadmin' WHERE email = 'admin@acme.com';

-- Sincronizar su fila de rol de sistema (superadmin => rol 'admin' en la tabla roles)
INSERT IGNORE INTO user_roles (user_id, role_id, is_active)
SELECT u.id, r.id, TRUE
FROM users u
JOIN roles r ON r.role_key = 'admin'
WHERE u.email = 'admin@acme.com';

-- ============================================
-- FIN DE MIGRACIÓN 029
-- ============================================
