# Resumen de Cambios Implementados

## Roles y Permisos eliminados; limpieza de datos de prueba en producción (2026-11-28)

### Roles y permisos granulares
- Eliminado el módulo RBAC: página `/admin/roles`, `/api/roles-permissions`, `GET /api/user-management/roles`,
  `PUT /api/user-management/users/:id/roles`, `middleware/permissions.ts` (`requirePermission`), `PermissionService`,
  modelos de rol/permiso y el campo `permissions` del login. Crear un rol no tenía efecto práctico.
- El acceso queda definido solo por `users.role` (`requireRoles` / `ROUTE_ROLES`). En el front, `hasPermission`
  se sustituyó por comprobaciones de rol (registrar infracciones: admin/superadmin; resolver: personal).
- Migración `035_remove_roles_permissions.sql`: borra `roles`, `user_roles`, `system_pages`, `system_actions`,
  `permissions`, `role_permissions`, `user_permissions` y `access_audit_log`.

### Limpieza de producción (con respaldo `backups/railway_antes_limpieza_20261128.sql`)
- Queda solo el workspace **PROVIAL** (por defecto) con sus 301 clientes y el superadmin.
- Borrados: workspaces General y Test Workspace, pagos, gastos, ingresos externos, facturas mensuales y checklist de
  prueba, infracciones, pool de tareas, el servicio "Servicio Prueba Auto" y sus asignaciones, categorías de gasto de
  prueba y campos de perfil de los workspaces borrados. Saldos a favor y contadores de infracciones a 0.
- Se conservan los 4 servicios del catálogo (Facturación, Verificador Integrado, Apertura y Pago de Libros).

## Bundles, invitaciones y Brigada eliminados; enlace de registro de clientes; Usuarios/Clientes visibles (2026-11-28)

Documentación detallada: [`docs/README.md`](docs/README.md) (nueva carpeta de documentación del proyecto).

### Eliminado
- **Bundles**: controlador, rutas (`/api/bundles`), modelo, página `/admin/bundles`, permisos/página `bundles`, tablas
  `service_bundles`, `bundle_services`, `client_bundles` (migración `031`). Cada servicio se asigna a cada cliente por
  separado (`client_services`). Proyecciones del dashboard: sin `breakdown.ingresos.bundles`; `costosOperacionalesBundles`
  => `costosOperacionalesServicios`; en `clientBreakdown` `bundle_costs` => `service_op_costs` (sin `bundles_count`/`bundle_income`).
- **Invitaciones y códigos de 4 dígitos**: `/api/invitations`, `POST /api/public/validate-code`, `POST /api/public/register-with-code`,
  `POST /api/auth/client/register`, `POST /api/auth/register`, página `/admin/invitations`, `invitation_codes`,
  `invitation_code_uses`, `users.registered_via_invitation_id`/`registration_ip`, `workspaces.registration_code`/`auto_approve_registration`,
  permisos/página `invitations` (migración `032`). Todas responden 404.
- **Brigada**: `/admin/brigade`, `BoardPage.tsx`, `useBrigade.ts`, `BrigadeRow`, `/api/board` (`board.routes.ts`, `board.controller.ts`).
  Sus funciones existen en Mis Clientes, Tareas, Gestión Clientes y Cobros (tabla de equivalencias en `docs/arquitectura.md`).
  Las tablas `monthly_service_checklist`, `invoice_artifacts` y `monthly_invoices` se conservan.

### Nuevo: enlace de registro de un solo uso (`docs/registro-clientes.md`)
- Tabla `client_registration_links` (migración `033`): solo `token_hash` (SHA-256); token de 32 bytes base64url (43 caracteres).
- Admin: `POST/GET /api/registration-links`, `POST /api/registration-links/:id/revoke` (`requireRoles("admin")`; admin solo en sus
  workspaces; máximo 30 pendientes por workspace). Página **Administración → Enlaces de registro** (`/admin/registration-links`):
  la URL se muestra una vez con botón Copiar; listado con estado y Revocar.
- Público: `POST /api/public/registration-links/lookup` y `/register`: esquemas Zod `.strict()` (`validateBody` reemplaza `req.body`),
  cuerpo máximo 10 kb, rate limit 30 y 10 por 15 min por IP, `Cache-Control: no-store`, cualquier fallo de token => 404
  "Enlace no válido o vencido", duplicados => 400 genérico, consumo atómico (`FOR UPDATE` + `UPDATE ... used_at IS NULL`).
- La cuenta creada queda **siempre pendiente** (`is_active = 0`), sin servicios auto-asignados y sin login automático.
- Front: `/registro#t=<token>` (lee y borra el fragmento; sin token no hace peticiones). `/client/register` redirige a `/client/login`;
  el login de clientes ya no ofrece "Regístrate".
- **Gestión Clientes**: estado "Pendiente de aprobación", aviso con contador, filtro "Ver solo pendientes" y botón ✅ para activar.

### Usuarios y Clientes vacíos (causa y corrección)
- Usuarios: `listUsers` excluía `superadmin` (único no-cliente en producción tras la 029). Ahora lo incluye; el front lo muestra como
  "Superadministrador" en solo lectura.
- Clientes: el superadmin entraba por defecto al workspace "General" (0 clientes; los 301 están en PROVIAL) y el selector anulaba la
  vista consolidada. Ahora `GET /api/workspaces/my` le devuelve todos los workspaces activos, arranca en vista consolidada (se migra una
  vez su preferencia guardada) y el selector ofrece "Todos los workspaces".
- `superadmin` incluido en listas de staff: empleados para asignación (`bulk-assignment`, `client-management`), ranking del pool,
  destinatarios del scheduler y reglas de "último administrador".

### Seguridad y regresiones
- `trust proxy = 1` (antes `true`: el rate limit se saltaba con `X-Forwarded-For`).
- `authenticateToken` consulta `users.is_active` y `users.role` en cada petición (cuenta inactiva => 401; rol efectivo de la BD).
- Costos operativos: `revenue_amount`/`profit_amount` solo para superadmin; `revenueAmount` opcional y prohibido (400) para admin/employee
  (si se omite, se usa el precio del servicio del cliente).
- `POST /api/clients/:id/services`: alcance de workspace, guarda `workspace_id`, rechaza duplicado activo (409);
  `PATCH /client-services/:csId/deactivate`, `POST /:id/activate|deactivate` con alcance.
- Checklist (`/api/invoices/:id/checklist/default`, `/api/invoices/checklist/:taskId`) con alcance de workspace.
- `GET /api/workspaces/:id/available-users` solo admin.
- Restablecimiento de contraseña: se guarda el SHA-256 del token, ya no se imprime en consola y la URL sale de `APP_PUBLIC_URL`/`CORS_ORIGIN`.
- `InvoicesPage`: superadmin tratado como staff.

### Migraciones (pendientes de aplicar en producción, en orden y con respaldo; ver `docs/despliegue-railway.md`)
`031_remove_bundles.sql`, `032_remove_invitation_codes.sql`, `033_client_registration_links.sql` y, opcional, `034_unique_users_nit.sql`
(índice UNIQUE en `users.nit` solo si no hay duplicados). Idempotentes y compatibles con MySQL 9 (information_schema + PREPARE).

### Scripts y Docker
- `server/scripts/apply-bundles-migration.js` eliminado; `reset-database.sql` y `docker/mysql/init/02/03` sin bundles;
  Docker crea `client_registration_links`.

### Pruebas
- Nuevas: `server/tests/integration/registration-links.test.ts`, `front/src/test/ClientRegisterPage.test.tsx`; ampliadas
  `role-matrix`, `regressions`, `navigation`, `AppLayout`, `Protected`. `fake-db` simula el usuario autenticado y registra transacciones.

## Roles, permisos, navbar, dashboards y Finanzas Consolidadas (2026-11-28)

### Dos niveles de administración
- **superadmin**: nivel más alto, un único usuario (`admin@acme.com`, migración `029`). Pasa todo guard que admita `admin`, ve todos los workspaces activos y es el **único con acceso a finanzas**. Protegido: no se puede borrar, desactivar, degradar ni cambiar su contraseña desde user-management; nadie puede crear ni asignar el rol `superadmin`.
- **admin**: administra su(s) workspace(s) por membresía. **Sin finanzas** (403).
- `requireRoles` tiene una sola implementación (`server/src/middleware/rbac.ts`, re-exportada por `auth.ts`): sin usuario => 401, rol no permitido => 403, `superadmin` satisface listas con `admin`.
- `requirePermission` y variantes: `admin` y `superadmin` pasan sin consultar la BD (equivale a `permissions: ['*']`).
- `users.role` es la autoridad para rutas; `user_roles` se sincroniza al crear/cambiar rol (`syncSystemRole`) y con la migración `028` (backfill).
- Permisos de sesión corregidos (`buildPermissionKeys`): se filtraba por `p.granted` (inexistente) y siempre devolvía `[]`; ahora usa `is_granted`. El login de clientes también devuelve `permissions`.

### Matriz de roles (backend)

| Grupo | Roles |
|---|---|
| `/api/admin/dashboard/*` (summary, projections, financial-overview, caja-personal, balance-general, metricas-financieras) | superadmin |
| `/api/finance/consolidated` (NUEVO) | superadmin |
| `/api/expenses` (todo), `/api/expense-categories` (todo), `/api/external-incomes` (todo) | superadmin |
| `/api/operational-costs/summary`, `/api/cash-payments/summary` | superadmin |
| `/api/stats` | admin, employee (`revenueThisMonth` solo se incluye para superadmin) |
| `/api/cash-payments` (clients, history, POST), `/api/payments` | admin, employee (registro operativo de cobros) |
| `/api/operational-costs` (lista, POST, PATCH, service/:id) | admin, employee; DELETE admin |
| `/api/board` | admin, employee |
| `/api/user-management/*`, `/api/workspaces` (GET/POST) | admin |
| `/api/auth/register` (público) | solo crea `client` (se ignoran `role` y `workspace_id` del body) |
| `/api/workspaces/dashboard/consolidated` | ELIMINADO (reemplazado por `/api/finance/consolidated`) |

### Seguridad corregida
- **C1** registro público ya no acepta `role` admin/employee.
- **C2** `GET /api/services/files/:filename` sanitiza el nombre (solo nombre base dentro de `uploads/`) => 400 ante `../`. `resolveUploadPath` devuelve `null` si la ruta sale del directorio.
- **C3** `GET /api/invoices/:id/items` y `/artifacts`: un cliente solo ve sus facturas (403); el staff solo las de su alcance de workspace (404).
- **A2** alcance vacío (consolidado sin workspaces) => filtro `1=0`, nunca "todos" (`buildWorkspaceFilter`, `getWorkspaceFilterSQL` y ~20 controladores).
- **A3** UPDATE/DELETE verifican el workspace: gastos, costos operativos, infracciones, observaciones, prioridades y pool (404 si está fuera de alcance). `observations` y `priorities` ahora usan `resolveWorkspace`/`loadWorkspaceId`.
- ACL por recurso (`permission.service.ts`) corregida a `users.assigned_to_user_id` y `monthly_invoices.client_user_id`.

### Regla de gastos compartidos (`is_shared`)
Un gasto compartido se muestra si pertenece a un workspace accesible del usuario, si no tiene workspace o si lo creó el propio usuario. En el consolidado de finanzas se cuenta **una sola vez** en el bucket "Compartidos".

### Fuente única de ingresos
- Ingreso = monto efectivamente registrado como pagado en **`client_payments`** (por `payment_date`).
- Todo registro de pago (`POST /api/cash-payments`, `PATCH /api/invoices/:id/payments`, `POST /api/payments/register/:id`) inserta en `client_payments` y deriva `monthly_invoices.amount_paid/balance/payment_status` en la misma transacción (`recordInvoicePayment`, `withTransaction` en `invoice.controller.ts`). Una corrección a la baja genera un pago negativo.
- Todos los dashboards (summary, incomeByMonth, financial-overview, caja, balance, métricas, `revenueThisMonth`) y el consolidado calculan ingresos desde `client_payments`; nunca se suman ambas tablas.
- Histórico: migración `030_backfill_client_payments.sql` (pendiente) y diagnóstico `server/scripts/diagnose-income-consistency.sql`.

### Dashboards corregidos (`admin-dashboard.controller.ts`)
- Costos operativos: se restan una sola vez (pasivos). Se eliminó `gananciaOperacional` de activos (antes la contribución neta era revenue - 2·cost). Activos = pagos registrados + ingresos externos.
- `incomeByMonth`: exactamente los 12 meses que terminan en el periodo seleccionado, con ceros.
- `expensesByCategory`: mismo criterio que los totales (únicos del mes + recurrentes activos).
- `clientBreakdown` de proyecciones: subconsultas agregadas (sin fan-out ni `SUM(DISTINCT)`).
- Métricas financieras: usan `year`/`month`; el aging es foto al día (`asOf`).
- Caja y Balance: históricos al día (`historico: true`, `asOf`); los recurrentes cuentan cada mes transcurrido y se restan costos operativos.
- Facturas y costos sin `workspace_id` (p.ej. generadas por el scheduler) usan el workspace del perfil del cliente.
- `POST /api/operational-costs` ahora guarda `workspace_id`.

### Finanzas Consolidadas (superadmin)
`GET /api/finance/consolidated?from=YYYY-MM&to=YYYY-MM` (por defecto, últimos 12 meses; máximo 24; 400 si `from > to` o formato inválido). Agrega **todos los workspaces activos**; el header `X-Workspace` se ignora.

Respuesta: `range`, `workspaces`, `totals` (ingresos, ingresosExternos, gastosUnicos, gastosRecurrentes, costosOperativos, gananciaNeta, saldosClientes, porCobrar), `byWorkspace[]`, `shared`, `unassigned`, `monthly[]`.

Fórmulas: `gananciaNeta = ingresos + ingresosExternos - gastosUnicos - gastosRecurrentes - costosOperativos`; `totals = Σ byWorkspace + shared + unassigned`. Saldos a favor y por cobrar son foto al momento de la consulta. Página: `/admin/finance-consolidated`.

### Frontend
- `front/src/config/navigation.ts`: `ROUTE_ROLES` (guards de `main.tsx`) y `NAV_SECTIONS`.
- Navbar por secciones: **Administración** (admin/superadmin) con subsección **Finanzas** solo para superadmin (Dashboard Financiero, Gestión Financiera, Finanzas Consolidadas) + Gestión Clientes, Servicios, Bundles, Invitaciones, Campos de Cliente, Workspaces, Usuarios, Roles y Permisos; **Usuario** (admin/employee): Mis Clientes, Tareas Pendientes, Historial Tareas, Brigada, Cobros; **Usuario** (client): Mi Panel.
- `/admin/dashboard` y `/admin/finance-consolidated`: solo superadmin. `/admin/financial`: admin/employee ven solo "Cobros" sin totales; las pestañas Ingresos y Gastos son solo para superadmin. `/admin/brigade` ahora tiene guard.
- Inicio por rol: superadmin => `/admin/dashboard`; admin/employee => `/admin/tasks`; client => `/client/dashboard`.
- Al cambiar de workspace se invalidan todas las consultas; las claves del dashboard incluyen el workspace. La lógica de vista consolidada vive en `WorkspaceContext` (sin `setTimeout`).

### Pruebas
- server: `npm test` (Vitest + Supertest) — unitarias y matriz de roles/regresiones con BD falsa; pruebas de BD real en `tests/integration/db/` (requieren `sat_test` y `RUN_DB_TESTS=1`).
- front: `npm test` (Vitest + Testing Library): `navigation.test.ts`, `AppLayout.test.tsx`, `Protected.test.tsx`.

### Migraciones nuevas (NO ejecutadas; hacer backup antes)
- `028_sync_user_roles.sql` — backfill de `user_roles`.
- `029_superadmin_admin_acme.sql` — `admin@acme.com` => `superadmin`.
- `030_backfill_client_payments.sql` — pagos históricos sin `client_payments`.

---

## 🚀 Sistema de Recurrencia de Servicios (2025-01-02)

### **Vista Previa de Archivos Mejorada**
- ✅ Imágenes se muestran en tamaño completo (antes tenían restricción de 300x300px)
- ✅ PDFs se muestran en un iframe embebido (600px de altura)
- ✅ Vista previa real en lugar de solo iconos

### **Sistema Dinámico de Recurrencia de Servicios**

#### **Nueva Configuración de Servicios**
Se agregaron los siguientes campos configurables a la tabla `services`:

- `recurrence_type`: Tipo de recurrencia
  - `monthly`: Mensual (cada mes)
  - `bimonthly`: Bimensual (cada 2 meses)
  - `quarterly`: Trimestral (cada 3 meses)
  - `annual`: Anual (cada año)
  - `custom`: Personalizado (días específicos)
  - `one_time`: Una sola vez

- `recurrence_days`: Número de días para recurrencia personalizada

- `activation_day`: Día del mes en que se activa la tarea (1-31)
  - Por defecto: día 25

- `activation_window_days`: Ventana de activación (días antes del activation_day)
  - Por defecto: 7 días
  - Ejemplo: Si activation_day=25 y window=7, la tarea se activa entre los días 18-25

- `completion_determines_next`: Si la próxima ejecución se determina al completar
  - `true`: Como "Libros al Día" - la fecha se especifica al completar
  - `false`: Usa activation_day y recurrence_type

- `requires_file`: Si requiere subir archivo al completar

- `is_active`: Si el servicio está activo

#### **Migración de Base de Datos**
Creada migración `005_services_recurrence.sql`:
- Agrega campos de recurrencia a tabla `services`
- Agrega `service_id` a `monthly_service_checklist`
- Actualiza servicios existentes con configuración por defecto
- Crea índices para optimizar consultas

#### **Sistema de Generación Automática de Tareas**
**Archivo: `server/src/jobs/generate-monthly-tasks.ts`**
- Se ejecuta el día 1 de cada mes a la 1 AM
- Genera automáticamente:
  - Facturas mensuales para todos los clientes con servicios activos
  - Tareas para cada servicio asignado al cliente
- Completamente dinámico basado en relaciones `client_services`
- Evita duplicados verificando si ya existen facturas/tareas

#### **Sistema de Activación Automática de Tareas**
**Archivo: `server/src/jobs/tasks-scheduler.ts`** (completamente refactorizado)
- Se ejecuta diariamente a las 2 AM
- Activa tareas según configuración del servicio:
  - **Mensuales**: Ventana de activación configurable (ej: días 18-25 si activation_day=25)
  - **Bimensuales**: Solo en meses impares (1, 3, 5, 7, 9, 11)
  - **Trimestrales**: Solo en meses 1, 4, 7, 10
  - **Anuales**: Solo en enero
  - **Personalizados**: Cada X días según `recurrence_days`
  - **Determinados al completar**: Activa según `next_payment_date` cuando está dentro de la ventana

- Maneja ventanas que cruzan meses (ej: activation_day=5, window=7 comienza día 28 del mes anterior)
- Envía recordatorios para servicios con fechas determinadas al completar

#### **API de Administración de Servicios**
**Archivo: `server/src/controllers/service.controller.ts`** (completamente reescrito)

Nuevos endpoints:
- `GET /api/services` - Listar todos los servicios
- `GET /api/services/:id` - Obtener servicio específico
- `POST /api/services` - Crear nuevo servicio
- `PUT /api/services/:id` - Actualizar servicio completo
- `PATCH /api/services/:id/status` - Activar/desactivar servicio
- `DELETE /api/services/:id` - Eliminar servicio (solo si no tiene tareas/clientes)

Validaciones implementadas:
- `completion_determines_next=true` requiere `activation_day=null`
- `recurrence_type='custom'` requiere `recurrence_days`
- No se puede eliminar servicio con tareas o clientes asociados
- Validación de rangos (activation_day: 1-31, activation_window_days: 1-30)

#### **Interfaz de Administración de Servicios**
**Archivo: `front/src/pages/admin/ServicesPage.tsx`** (nuevo)

Características:
- Tabla con todos los servicios y su configuración
- Columnas: Nombre, Descripción, Precio, Recurrencia, Día Activación, Ventana, Estado
- Botones: Crear, Editar, Activar/Desactivar, Eliminar
- Modal de creación/edición con formulario completo:
  - Campos básicos: nombre, descripción, precio
  - Configuración de recurrencia: tipo, días personalizados
  - Configuración de activación: día, ventana
  - Checkbox: requiere archivo, determina próxima al completar, activo
  - Validaciones en frontend
- Estados visuales con badges (Activo/Inactivo)
- Confirmaciones para operaciones destructivas

Ruta agregada:
- `/admin/services` - Solo accesible para rol `admin`
- Link agregado en navegación del sidebar

#### **Script de Reset Actualizado**
**Archivo: `server/scripts/reset-database.sql`**
- Actualizado con nuevos campos en tabla `services`
- Servicios de ejemplo con configuraciones realistas:
  - Declaración de SAT: mensual, día 25, ventana 7 días
  - Factura: mensual, día 25, ventana 7 días
  - Rectificador: mensual, día 25, ventana 7 días
  - Libros al Día: mensual, determina próxima al completar, ventana 60 días
  - Omisos: una vez, día 1, ventana 30 días

### **Archivos Creados/Modificados**

#### Backend:
- ✅ `server/src/migrations/005_services_recurrence.sql` - Nueva migración
- ✅ `server/src/jobs/generate-monthly-tasks.ts` - Nuevo job de generación
- ✅ `server/src/jobs/tasks-scheduler.ts` - Completamente refactorizado
- ✅ `server/src/controllers/service.controller.ts` - Completamente reescrito
- ✅ `server/src/routes/services.routes.ts` - Actualizado con nuevos endpoints
- ✅ `server/scripts/reset-database.sql` - Actualizado con nuevos campos

#### Frontend:
- ✅ `front/src/pages/admin/ServicesPage.tsx` - Nueva página de administración
- ✅ `front/src/pages/admin/TaskDetailPage.tsx` - Mejorada vista previa de archivos
- ✅ `front/src/main.tsx` - Agregada ruta `/admin/services`
- ✅ `front/src/ui/AppLayout.tsx` - Agregado link "Servicios" en navegación

### **Cómo Usar el Nuevo Sistema**

#### 1. Ejecutar Migración
```bash
# Opción 1: Script de reset completo (CUIDADO: elimina todos los datos)
cd server
npm run reset-db sat_acme

# Opción 2: Solo migración 005
mysql -u root -p sat_acme < server/src/migrations/005_services_recurrence.sql
```

#### 2. Configurar Servicios
1. Iniciar sesión como admin
2. Ir a "Servicios" en el menú de navegación
3. Crear o editar servicios con la configuración deseada:
   - Tipo de recurrencia (mensual, trimestral, etc.)
   - Día de activación (ej: 25 para última semana del mes)
   - Ventana de activación (ej: 7 días antes)
   - Si determina próxima ejecución al completar (como Libros)

#### 3. Asignar Servicios a Clientes
Los servicios se asignan a clientes a través de la tabla `client_services` (como antes).

#### 4. Generación y Activación Automática
El sistema funciona automáticamente:
- **Día 1 del mes a la 1 AM**: Genera facturas y tareas para el mes actual
- **Diariamente a las 2 AM**: Activa tareas que entran en su ventana de activación

#### 5. Ejecución Manual (Testing)
```bash
# Ejecutar jobs inmediatamente (para testing)
cd server
RUN_SCHEDULER_ON_START=true npm run dev
```

### **Ejemplos de Configuración**

#### Servicio Mensual Normal (Declaración, Factura, Rectificador):
- `recurrence_type`: `monthly`
- `activation_day`: `25` (última semana del mes)
- `activation_window_days`: `7` (se activa entre días 18-25)
- `completion_determines_next`: `false`
- `requires_file`: `true`

#### Servicio con Fecha Determinada al Completar (Libros):
- `recurrence_type`: `monthly`
- `activation_day`: `null`
- `activation_window_days`: `60` (recordatorio 2 meses antes)
- `completion_determines_next`: `true`
- `requires_file`: `true`

#### Servicio Trimestral:
- `recurrence_type`: `quarterly`
- `activation_day`: `15`
- `activation_window_days`: `7`
- `completion_determines_next`: `false`
- `requires_file`: `true`

#### Servicio Personalizado (cada 63 días):
- `recurrence_type`: `custom`
- `recurrence_days`: `63`
- `activation_day`: `null`
- `activation_window_days`: `7`
- `completion_determines_next`: `false`
- `requires_file`: `true`

### **Ventajas del Nuevo Sistema**

1. **Totalmente Dinámico**: No hay código hardcodeado con nombres de tareas
2. **Configurable**: Admin puede cambiar recurrencias sin tocar código
3. **Flexible**: Soporta múltiples tipos de recurrencia
4. **Automático**: Genera y activa tareas sin intervención manual
5. **Escalable**: Fácil agregar nuevos servicios o tipos de recurrencia
6. **Seguro**: Validaciones en backend y frontend
7. **Auditable**: Todos los cambios quedan registrados con timestamps

### **Notas Técnicas**

- La lógica de activación maneja correctamente ventanas que cruzan meses
- El sistema de recordatorios está preparado pero el envío de emails debe implementarse
- Los servicios inactivos no generan tareas nuevas pero las existentes se mantienen
- Al desactivar un servicio, las tareas ya creadas no se eliminan
- La eliminación de servicios solo funciona si no hay tareas o clientes asociados (seguridad)

---

## 🔧 Correcciones Anteriores (2025-01-02)

### **Corrección del Sistema de Omisos**
- ✅ Corregido campo de archivo faltante en TaskDetailPage para omisos
- ✅ Agregada validación obligatoria de archivo de resolución para omisos
- ✅ Actualizado texto de labels e instrucciones para clarificar archivo de resolución

### **Script de Reset de Base de Datos**
- ✅ Creado `server/scripts/reset-database.sql` - Script SQL completo para reset
- ✅ Creado `server/scripts/reset-db.js` - Script Node.js automatizado
- ✅ Creado `server/scripts/generate-seed.js` - Generador de datos de seed con bcrypt
- ✅ Agregado comando `npm run reset-db [nombre_db]` en package.json

### **Uso del Script de Reset:**
```bash
# Desde la carpeta server
cd server

# Resetear la base de datos
npm run reset-db sat_acme

# O manualmente con MySQL
mysql -u root -p sat_acme < scripts/reset-database.sql
```

**⚠️ IMPORTANTE:** El script de reset elimina TODOS los datos y recrea la base de datos desde cero. Solo usar en desarrollo o para limpiar datos corruptos.

**Usuarios de prueba creados:**
- admin@sat.com (admin) - password123
- employee1@sat.com (employee) - password123
- employee2@sat.com (employee) - password123
- cliente1@example.com (client) - password123
- cliente2@example.com (client) - password123

---

## ✅ Cambios Completados

### 1. **Restricción de Acceso para Empleados**
- ✅ Los empleados solo ven la página "Tareas" en el menú de navegación
- ✅ Eliminado acceso a "Clientes" y "Facturación" para empleados
- ✅ Las rutas están protegidas solo para `admin`

### 2. **Vista Detallada de Tareas para Empleados**
- ✅ Creada `TaskDetailPage.tsx` con:
  - Información del cliente (Nombre, NIT, Correo, Contraseña SAT)
  - Contraseña SAT oculta con botón mostrar/ocultar
  - Formularios específicos según tipo de tarea

### 3. **Sistema de Tareas por Tipo**

#### **LIBROS AL DÍA**
- ✅ Campo para subir archivo de comprobante de pago
- ✅ Campo obligatorio para establecer próxima fecha de pago
- ✅ El backend calcula automáticamente cuándo marcarlo como pendiente
- ✅ Sistema de recordatorios 2 meses antes del vencimiento

#### **DECLARACIÓN DE SAT**
- ✅ Campo para subir captura de pantalla (solo imágenes)
- ✅ Descripción: "Declaración a 0 de la SAT"
- ✅ Instrucciones: Entre última semana del mes y primera del siguiente

#### **FACTURA**
- ✅ Campo para subir archivo (PDF o imagen)
- ✅ Instrucciones: Entre última semana del mes y primera del siguiente
- ✅ Muestra mes/año de la factura

#### **RECTIFICADOR**
- ✅ Campo para subir archivo (PDF o imagen)
- ✅ Mismo procedimiento que factura
- ✅ Instrucciones: Entre última semana del mes y primera del siguiente

#### **OMISOS**
- ✅ Toggle simple (Activo/Inactivo)
- ✅ Estado persistente en base de datos
- ✅ No requiere archivo, solo activar/desactivar

### 4. **Backend - Endpoints Creados**

#### `GET /api/services/checklist/:taskId`
- Obtiene detalles completos de una tarea
- Incluye información del cliente
- Descifra contraseña SAT automáticamente

#### `POST /api/services/checklist/:taskId/complete`
- Completa una tarea con archivo opcional
- Guarda próxima fecha de pago para libros
- Marca tarea como completada

#### `PATCH /api/services/checklist/:taskId/omisos`
- Activa/desactiva omisos para una tarea
- Crea tabla `task_omisos` si no existe

### 5. **Backend - Sistema Automático (Scheduler)**

#### **Archivo: `server/src/jobs/tasks-scheduler.ts`**
- ✅ Marca tareas mensuales como pendientes automáticamente:
  - Última semana del mes (días 25-31): Activa tareas del mes actual
  - Primera semana del mes siguiente (días 1-7): Activa tareas del mes siguiente
  - Tipos: Declaración, Factura, Rectificador

- ✅ Sistema de recordatorios para libros:
  - Verifica tareas de libros con `next_payment_date` en los próximos 60 días
  - Marca como "pendiente a largo plazo" cuando faltan 2 meses (50-65 días)
  - Prepara envío de correos (estructura lista, falta implementar envío real)

#### **Archivo: `server/src/jobs/start-scheduler.ts`**
- ✅ Se ejecuta diariamente a las 2 AM
- ✅ Procesa tareas para todos los tenants configurados

### 6. **Base de Datos**
- ✅ Migración creada: `002_add_task_fields.sql`
  - Agrega columna `next_payment_date` a `monthly_service_checklist`
  - Crea tabla `task_omisos` para gestionar estado de omisos

## 📋 Instalación y Configuración

### 1. Instalar Dependencias
```bash
cd server
npm install
```

Esto instalará `node-cron` y sus tipos.

### 2. Ejecutar Migraciones
Ejecuta la migración para agregar los campos necesarios:
```bash
mysql -u root -p sat_acme < server/src/migrations/002_add_task_fields.sql
```

### 3. Configurar Variables de Entorno
Asegúrate de tener en tu `.env`:
- `SAT_ENC_KEY`: Clave de 64 caracteres hexadecimales para cifrar/descifrar contraseñas SAT
- Si no la tienes, genera una con: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`

### 4. Iniciar el Servidor
El scheduler se iniciará automáticamente cuando arranques el servidor.

## 🎯 Flujo de Trabajo

### Para Empleados:
1. **Iniciar sesión** → Redirige a `/admin/tasks`
2. **Ver tareas pendientes** → Lista de todas las tareas asignadas
3. **Clic en tarea** → Abre vista detallada con:
   - Información del cliente
   - Contraseña SAT (oculta por defecto)
   - Formulario según tipo de tarea
4. **Completar tarea**:
   - Subir archivo (si aplica)
   - Establecer próxima fecha (solo libros)
   - Marcar como completada

### Para Administradores:
- Acceso completo a todas las funcionalidades
- Pueden ver clientes, facturas, y gestionar todo

## 📧 Sistema de Recordatorios (Pendiente de Implementar)

El scheduler detecta recordatorios pero **NO envía correos aún**. Para implementar:

1. Instalar `nodemailer`: `npm install nodemailer @types/nodemailer`
2. Configurar credenciales SMTP en `.env`
3. Actualizar `sendBookReminderEmail` en `tasks-scheduler.ts` para enviar correos reales

## 🔄 Comportamiento Automático

### Tareas Mensuales (Declaración, Factura, Rectificador):
- Se activan automáticamente en la última semana del mes (días 25-31)
- O en la primera semana del mes siguiente (días 1-7)
- Solo se activan si no están completadas

### Libros al Día:
- Al completar una tarea de libros, se establece `next_payment_date`
- El sistema marca automáticamente como "pendiente a largo plazo" 2 meses antes
- Se preparan recordatorios 60 días antes del vencimiento

## 🐛 Notas Importantes

1. **Contraseña SAT**: Se descifra automáticamente si `SAT_ENC_KEY` está configurada
2. **Archivos**: Se guardan en `./uploads` (configurable con `UPLOAD_DIR`)
3. **Scheduler**: Ejecuta diariamente a las 2 AM (configurable en `start-scheduler.ts`)
4. **Omisos**: Crea la tabla automáticamente si no existe

## 📝 Próximos Pasos (Opcionales)

- [ ] Implementar envío real de correos electrónicos
- [ ] Agregar notificaciones en tiempo real
- [ ] Crear dashboard de estadísticas de tareas
- [ ] Agregar filtros y búsqueda en lista de tareas
- [ ] Implementar historial de tareas completadas

