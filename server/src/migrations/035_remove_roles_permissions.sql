-- ============================================
-- Migración 035: Eliminar el módulo de roles y permisos granulares
-- ============================================
-- El sistema usa solo users.role (superadmin, admin, employee, client) para
-- decidir el acceso (requireRoles en el backend, ROUTE_ROLES en el frontend).
-- Las tablas del RBAC granular (migración 011) no tenían efecto práctico:
-- crear un rol o asignar permisos no cambiaba lo que un usuario podía hacer.
--
-- IMPORTANTE: hacer backup antes de ejecutar (constitución sec. 9).
-- Idempotente: DROP TABLE IF EXISTS. Orden de hijos a padres por las FKs.
-- No toca users, clients_profiles ni ningún dato de clientes.
-- ============================================

SET FOREIGN_KEY_CHECKS = 0;

DROP TABLE IF EXISTS user_permissions;
DROP TABLE IF EXISTS role_permissions;
DROP TABLE IF EXISTS user_roles;
DROP TABLE IF EXISTS permissions;
DROP TABLE IF EXISTS roles;
DROP TABLE IF EXISTS system_actions;
DROP TABLE IF EXISTS system_pages;
DROP TABLE IF EXISTS access_audit_log;

SET FOREIGN_KEY_CHECKS = 1;

-- ============================================
-- FIN DE MIGRACIÓN 035
-- ============================================
