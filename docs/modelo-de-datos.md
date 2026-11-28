# Modelo de datos

Una sola base MySQL (`sat_acme` en local; base de Railway en producción). Esquema creado por las
migraciones `server/src/migrations/001-034` (no hay tabla de control: ver [despliegue-railway.md](despliegue-railway.md)).

## Cotejamientos

Producción mezcla `utf8mb4_general_ci` (p. ej. `users`) y `utf8mb4_unicode_ci` (p. ej. `workspaces`, `roles`).
Al comparar texto **entre tablas** usar `COLLATE` explícito (la 028 falló por "Illegal mix of collations").
Las tablas nuevas usan `utf8mb4_general_ci` (igual que `users`) y se unen por columnas `INT`.

## Núcleo

| Tabla | Contenido | Notas |
|---|---|---|
| `users` | Todas las cuentas (`role`: superadmin, admin, employee, client). | `email` NOT NULL UNIQUE; `nit` (login de clientes; UNIQUE opcional con la 034); `is_active`; `deactivated_at` (NULL + inactivo = pendiente de aprobación); `password_reset_token` guarda el **SHA-256** del token. |
| `clients_profiles` | Perfil del cliente (1:1 con `users`). | `workspace_id`, teléfono, contrato, `sat_password_encrypted` (AES-256-GCM), rating, saldo. |
| `workspaces` | Sedes/grupos del despacho. | Ya **no** tiene `registration_code` ni `auto_approve_registration` (032). |
| `user_workspaces` | Membresías (`role_in_workspace`: owner, admin, member, viewer; `is_primary`). | Los clientes registrados por enlace entran como `viewer`, primario. |
| `client_registration_links` | Enlaces de registro de un solo uso (033). | Ver abajo. |

### `client_registration_links` (033)

| Columna | Tipo | Notas |
|---|---|---|
| `id` | INT PK AI | |
| `token_hash` | CHAR(64) UNIQUE | SHA-256 hex del token. **El token en claro nunca se guarda.** |
| `workspace_id` | INT FK workspaces (CASCADE) | Workspace del cliente que se registre. |
| `label` | VARCHAR(100) NULL | Etiqueta interna. |
| `created_by_user_id` | INT FK users | |
| `created_at` | TIMESTAMP | |
| `expires_at` | DATETIME | `DATE_ADD(NOW(), INTERVAL 24/72/168 HOUR)` (misma zona horaria que `NOW()` en las comparaciones). |
| `used_at`, `used_by_user_id` (FK SET NULL), `used_ip` | | Se rellenan en la misma transacción que crea el cliente. |
| `revoked_at`, `revoked_by_user_id` (FK SET NULL) | | |

Índices: `uq_crl_token_hash`, `(workspace_id, created_at)`, `(expires_at)`. Estado calculado:
`revoked` > `used` > `expired` (`expires_at <= NOW()`) > `pending`.

## Servicios y facturación

| Tabla | Contenido |
|---|---|
| `services` | Catálogo (precio, recurrencia, costo operativo, `assignment_type`). |
| `client_services` | **Servicio asignado a un cliente** (cada servicio por separado): precio personalizado, `status`, `workspace_id`. Origen de la facturación mensual. Puede conservar una columna `bundle_id` heredada en entornos antiguos (sin uso). |
| `monthly_invoices`, `invoice_service_items`, `invoice_artifacts`, `invoice_files` | Factura mensual por cliente, sus líneas, artefactos esperados y archivos subidos. |
| `monthly_service_checklist` | Tareas mensuales por factura/servicio (`status`: pending, completed, not_applicable). |
| `client_payments` | **Fuente única de ingresos**. `monthly_invoices.amount_paid` es derivado. |
| `service_operational_costs` | Costos operativos (`revenue_amount`, `profit_amount` generado). Ingreso/ganancia solo visibles para superadmin. |
| `expenses`, `expense_categories`, `external_incomes` | Finanzas internas (solo superadmin). |

## Operación

`task_observations`, `client_service_priorities`, `client_pool`, `client_infractions`, `client_omisos`,
`task_omisos`, `service_activities`, `service_upload_slots`, `service_client_form_fields`,
`task_activity_progress`, `task_client_form_responses`, `task_uploaded_files`, `service_requests`,
`service_subscription_requests`, `client_profile_fields/columns`, `client_custom_values`.

## RBAC (eliminado)

Las tablas `roles`, `user_roles`, `system_pages`, `system_actions`, `permissions`, `role_permissions`,
`user_permissions` y `access_audit_log` se borran en la migración `035`. El acceso depende solo de `users.role`.

## Tablas eliminadas

| Tabla / columna | Migración |
|---|---|
| `service_bundles`, `bundle_services`, `client_bundles` | 031 |
| `invitation_codes`, `invitation_code_uses`, `users.registered_via_invitation_id` (+ FK `fk_user_invitation`), `users.registration_ip` | 032 |
| `workspaces.registration_code`, `workspaces.auto_approve_registration` | 032 |
| `roles`, `user_roles`, `system_pages`, `system_actions`, `permissions`, `role_permissions`, `user_permissions`, `access_audit_log` | 035 |

## Migraciones recientes

| # | Archivo | Qué hace | Idempotente |
|---|---|---|---|
| 028 | `028_sync_user_roles.sql` | Backfill de `user_roles` (con COLLATE explícito). | Sí |
| 029 | `029_superadmin_admin_acme.sql` | `admin@acme.com` pasa a `superadmin`. | Sí |
| 030 | `030_backfill_client_payments.sql` | Backfill de `client_payments`. | Sí |
| 031 | `031_remove_bundles.sql` | Borra permisos/página `bundles` y tablas de bundles; suelta la FK `client_services -> service_bundles` si existe. | Sí |
| 032 | `032_remove_invitation_codes.sql` | Borra invitaciones, columnas de registro en `users`/`workspaces`, permisos/página `invitations`. | Sí (information_schema + PREPARE) |
| 033 | `033_client_registration_links.sql` | Crea `client_registration_links`. | Sí |
| 034 | `034_unique_users_nit.sql` | Índice UNIQUE en `users.nit` **solo si no hay duplicados** (si los hay, no hace nada). | Sí |
| 035 | `035_remove_roles_permissions.sql` | Borra las tablas del RBAC granular y `access_audit_log`. | Sí (`DROP TABLE IF EXISTS`) |
