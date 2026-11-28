-- ============================================
-- Migración 034 (opcional, separada): índice UNIQUE en users.nit
-- ============================================
-- El login de clientes es por NIT y el registro por enlace rechaza NIT repetidos; un índice
-- UNIQUE lo garantiza también ante registros concurrentes. Varios NULL siguen permitidos.
--
-- Seguridad: SOLO crea el índice si (a) no existe ya un índice único sobre users.nit y
-- (b) no hay NIT duplicados (comparación con el cotejamiento de la columna, sin espacios finales).
-- Si hay duplicados no hace nada: listarlos con la consulta de diagnóstico, corregirlos y
-- volver a ejecutar. Idempotente.
--
-- Comprobado sobre el respaldo backups/railway_antes_028_20261128.sql: 302 usuarios,
-- 1 NIT NULL y 0 duplicados (también normalizando mayúsculas/espacios).
--
-- IMPORTANTE: hacer backup antes de ejecutar (constitución sec. 9).
-- ============================================

-- Diagnóstico (debe devolver 0 filas):
-- SELECT TRIM(nit) AS nit, COUNT(*) AS n FROM users WHERE nit IS NOT NULL GROUP BY TRIM(nit) HAVING n > 1;

SET @dups := (
  SELECT COUNT(*) FROM (
    SELECT TRIM(nit) AS k FROM users WHERE nit IS NOT NULL GROUP BY TRIM(nit) HAVING COUNT(*) > 1
  ) d
);
SET @has_unique := (
  SELECT COUNT(*) FROM information_schema.STATISTICS
   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'nit' AND NON_UNIQUE = 0
);
SET @sql := CASE
  WHEN @has_unique > 0 THEN 'SELECT ''034: users.nit ya tiene indice unico'' AS info'
  WHEN @dups > 0 THEN 'SELECT ''034: hay NIT duplicados, no se crea el indice'' AS info'
  ELSE 'ALTER TABLE users ADD UNIQUE KEY uq_users_nit (nit)'
END;
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- ============================================
-- FIN DE MIGRACIÓN 034
-- ============================================
