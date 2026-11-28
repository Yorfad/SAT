-- ============================================
-- Migración 031: Eliminar la funcionalidad de bundles (paquetes de servicios)
-- ============================================
-- Decisión del usuario: cada servicio se asigna a cada cliente por separado (client_services).
-- La facturación mensual (scheduler) ya sale de client_services y no usa bundles.
--
-- Elimina:
--   - permisos bundles:* (role_permissions, user_permissions, permissions) y la página 'bundles'
--   - tablas client_bundles, bundle_services, service_bundles
-- NO toca los datos de client_services. Si existe una FOREIGN KEY de client_services.bundle_id
-- hacia service_bundles (entornos locales creados con la migración 010), se elimina SOLO la
-- restricción para poder borrar la tabla; la columna bundle_id se conserva (queda sin uso).
--
-- Compatible con MySQL 8/9 y MariaDB (no usa DROP ... IF EXISTS sobre columnas/FK).
-- Idempotente: se puede ejecutar más de una vez.
-- Se aplica con un cliente que admita varias sentencias (mysql CLI o mysql2 con multipleStatements).
--
-- IMPORTANTE: hacer backup antes de ejecutar (constitución sec. 9):
--   mysqldump ... <base> > backups/<base>_antes_031.sql
-- ============================================

-- Diagnóstico previo (opcional):
-- SELECT COUNT(*) FROM service_bundles; SELECT COUNT(*) FROM bundle_services; SELECT COUNT(*) FROM client_bundles;
-- SELECT permission_key FROM permissions WHERE permission_key LIKE 'bundles:%';

-- 1. Permisos de la página 'bundles' (id en variable: evita el error 1093 de subconsultas sobre la misma tabla)
SET @page_id := (SELECT id FROM system_pages WHERE page_key = 'bundles' LIMIT 1);

DELETE rp FROM role_permissions rp
  JOIN permissions p ON p.id = rp.permission_id
 WHERE p.permission_key LIKE 'bundles:%'
    OR p.page_id = @page_id;

DELETE up FROM user_permissions up
  JOIN permissions p ON p.id = up.permission_id
 WHERE p.permission_key LIKE 'bundles:%'
    OR p.page_id = @page_id;

DELETE FROM permissions
 WHERE permission_key LIKE 'bundles:%'
    OR page_id = @page_id;

-- 2. Página del sistema (subpáginas que colgaran de ella pasan a la raíz)
UPDATE system_pages SET parent_page_id = NULL
 WHERE @page_id IS NOT NULL AND parent_page_id = @page_id;
DELETE FROM system_pages WHERE page_key = 'bundles';

-- 3. FOREIGN KEY de client_services hacia service_bundles (solo si existe)
SET @fk := (
  SELECT CONSTRAINT_NAME FROM information_schema.KEY_COLUMN_USAGE
   WHERE TABLE_SCHEMA = DATABASE()
     AND TABLE_NAME = 'client_services'
     AND REFERENCED_TABLE_NAME = 'service_bundles'
   LIMIT 1
);
SET @sql := IF(@fk IS NULL, 'SELECT 1', CONCAT('ALTER TABLE client_services DROP FOREIGN KEY `', @fk, '`'));
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 4. Tablas (hijas primero)
DROP TABLE IF EXISTS client_bundles;
DROP TABLE IF EXISTS bundle_services;
DROP TABLE IF EXISTS service_bundles;

-- Verificación (debe devolver 0 filas / 0):
-- SHOW TABLES LIKE '%bundle%';
-- SELECT COUNT(*) FROM system_pages WHERE page_key = 'bundles';

-- ============================================
-- FIN DE MIGRACIÓN 031
-- ============================================
