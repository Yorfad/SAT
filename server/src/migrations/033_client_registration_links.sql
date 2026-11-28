-- ============================================
-- Migración 033: Enlaces de registro de clientes (un solo uso)
-- ============================================
-- Único camino de alta pública de clientes. Un admin genera un enlace para un workspace;
-- el token (32 bytes aleatorios, base64url, 43 caracteres) se entrega en claro UNA sola vez y
-- aquí solo se guarda su SHA-256 en hexadecimal (token_hash, 64 caracteres).
-- Estado (calculado, no almacenado): revoked > used > expired > pending.
-- Toda cuenta creada por enlace queda pendiente (users.is_active = 0) hasta que un admin la active.
--
-- Idempotente (CREATE TABLE IF NOT EXISTS). Compatible con MySQL 8/9 y MariaDB.
-- Cotejamiento utf8mb4_general_ci (igual que users en producción). La tabla no compara cadenas
-- contra otras tablas; las uniones son por columnas INT.
--
-- IMPORTANTE: hacer backup antes de ejecutar (constitución sec. 9).
-- ============================================

CREATE TABLE IF NOT EXISTS client_registration_links (
  id INT AUTO_INCREMENT PRIMARY KEY,
  token_hash CHAR(64) NOT NULL COMMENT 'SHA-256 hex del token; el token en claro nunca se guarda',
  workspace_id INT NOT NULL COMMENT 'Workspace al que se asigna el cliente registrado',
  label VARCHAR(100) NULL COMMENT 'Etiqueta interna opcional (p. ej. nombre del cliente esperado)',
  created_by_user_id INT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME NOT NULL,
  used_at DATETIME NULL,
  used_by_user_id INT NULL COMMENT 'Cliente creado con el enlace',
  used_ip VARCHAR(45) NULL,
  revoked_at DATETIME NULL,
  revoked_by_user_id INT NULL,
  UNIQUE KEY uq_crl_token_hash (token_hash),
  INDEX idx_crl_workspace_created (workspace_id, created_at),
  INDEX idx_crl_expires (expires_at),
  CONSTRAINT fk_crl_workspace FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
  CONSTRAINT fk_crl_created_by FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_crl_used_by FOREIGN KEY (used_by_user_id) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_crl_revoked_by FOREIGN KEY (revoked_by_user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- Verificación:
-- SHOW CREATE TABLE client_registration_links;  -- sin columna con el token en claro

-- ============================================
-- FIN DE MIGRACIÓN 033
-- ============================================
