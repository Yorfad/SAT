-- ============================================
-- Migración 032: Eliminar invitaciones y códigos de registro de workspace
-- ============================================
-- Decisión del usuario: el ÚNICO camino de alta pública de clientes es el enlace de registro
-- de un solo uso (migración 033, tabla client_registration_links).
--
-- Elimina:
--   - users.registered_via_invitation_id (+ su FOREIGN KEY hacia invitation_codes)
--   - users.registration_ip (creada por la 014 para el registro por invitación; sin uso en el código)
--   - tablas invitation_code_uses, invitation_codes
--   - workspaces.registration_code (código de 4 dígitos) y workspaces.auto_approve_registration
--   - permisos invitations:* y la página 'invitations'
--
-- Compatible con MySQL 8/9 y MariaDB: cada DROP COLUMN / DROP FOREIGN KEY se ejecuta solo si
-- existe (consulta a information_schema + PREPARE). Idempotente.
-- Se aplica con un cliente que admita varias sentencias (mysql CLI o mysql2 con multipleStatements).
--
-- IMPORTANTE: hacer backup antes de ejecutar (constitución sec. 9):
--   mysqldump ... <base> > backups/<base>_antes_032.sql
-- Los códigos de 4 dígitos ya compartidos (p. ej. 1001, 1002) dejan de funcionar.
-- ============================================

-- Diagnóstico previo (opcional):
-- SELECT COUNT(*) FROM invitation_codes; SELECT COUNT(*) FROM invitation_code_uses;
-- SELECT id, name, registration_code, auto_approve_registration FROM workspaces;

-- 1. FOREIGN KEY(s) de users hacia invitation_codes (cualquier nombre; normalmente fk_user_invitation)
SET @fk := (
  SELECT CONSTRAINT_NAME FROM information_schema.KEY_COLUMN_USAGE
   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND REFERENCED_TABLE_NAME = 'invitation_codes'
   LIMIT 1
);
SET @sql := IF(@fk IS NULL, 'SELECT 1', CONCAT('ALTER TABLE users DROP FOREIGN KEY `', @fk, '`'));
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 2. Columnas de users
SET @sql := IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'registered_via_invitation_id') > 0,
  'ALTER TABLE users DROP COLUMN registered_via_invitation_id', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'registration_ip') > 0,
  'ALTER TABLE users DROP COLUMN registration_ip', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 3. Tablas de invitaciones (hija primero)
DROP TABLE IF EXISTS invitation_code_uses;
DROP TABLE IF EXISTS invitation_codes;

-- 4. Código de registro de 4 dígitos y auto-aprobación por workspace
SET @sql := IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'workspaces' AND COLUMN_NAME = 'registration_code') > 0,
  'ALTER TABLE workspaces DROP COLUMN registration_code', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'workspaces' AND COLUMN_NAME = 'auto_approve_registration') > 0,
  'ALTER TABLE workspaces DROP COLUMN auto_approve_registration', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 5. Permisos y página 'invitations'
SET @page_id := (SELECT id FROM system_pages WHERE page_key = 'invitations' LIMIT 1);

DELETE rp FROM role_permissions rp
  JOIN permissions p ON p.id = rp.permission_id
 WHERE p.permission_key LIKE 'invitations:%' OR p.page_id = @page_id;

DELETE up FROM user_permissions up
  JOIN permissions p ON p.id = up.permission_id
 WHERE p.permission_key LIKE 'invitations:%' OR p.page_id = @page_id;

DELETE FROM permissions WHERE permission_key LIKE 'invitations:%' OR page_id = @page_id;

UPDATE system_pages SET parent_page_id = NULL WHERE @page_id IS NOT NULL AND parent_page_id = @page_id;
DELETE FROM system_pages WHERE page_key = 'invitations';

-- Verificación (debe devolver 0 filas / 0):
-- SHOW TABLES LIKE '%invitation%';
-- SELECT COUNT(*) FROM system_pages WHERE page_key IN ('bundles', 'invitations');
-- SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
--   AND ((TABLE_NAME = 'workspaces' AND COLUMN_NAME IN ('registration_code', 'auto_approve_registration'))
--     OR (TABLE_NAME = 'users' AND COLUMN_NAME IN ('registered_via_invitation_id', 'registration_ip')));

-- ============================================
-- FIN DE MIGRACIÓN 032
-- ============================================
