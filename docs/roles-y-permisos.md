# Roles y permisos

El acceso depende **solo** de `users.role` (`superadmin`, `admin`, `employee`, `client`):
`requireRoles` en el backend y `ROUTE_ROLES`/`NAV_SECTIONS` en el frontend.
El módulo de roles y permisos granulares (RBAC: crear roles, asignar permisos) se **eliminó**
el 2026-11-28 porque no tenía efecto práctico; sus tablas se borran en la migración `035`.

## Roles del sistema (`users.role`)

| Rol | Alcance | Puede | No puede |
|---|---|---|---|
| `superadmin` | Todos los workspaces activos (sin depender de membresías). Un único usuario (`admin@acme.com`). | Todo lo de `admin`; **finanzas** (dashboard financiero, gestión financiera completa, finanzas consolidadas, gastos, ingresos externos, resúmenes, ingreso/ganancia de costos operativos). | Ser borrado, desactivado, degradado o cambiado de contraseña desde Usuarios. Nadie puede crear o asignar `superadmin`. |
| `admin` | Workspaces donde es miembro (`user_workspaces`). | Clientes, servicios, campos de cliente, workspaces, usuarios, **enlaces de registro** (solo de sus workspaces), aprobar/activar clientes, operación diaria. | Finanzas (403). Ver ingreso/ganancia de costos operativos. |
| `employee` | Workspaces donde es miembro. | Mis Clientes, Tareas, Historial, Cobros (registro operativo de pagos), costos operativos (sin ingreso/ganancia). | Administración, finanzas, enlaces de registro. |
| `client` | Su propia cuenta. | Su panel, sus tareas y facturas. | Todo lo demás. |

Una cuenta registrada por enlace es `client` con `is_active = 0` (pendiente) hasta que un admin la active.

## Guards

- **Backend**: `requireRoles(...)` (`server/src/middleware/rbac.ts`). `superadmin` satisface cualquier lista que
  incluya `admin`. Sin usuario => 401; rol no permitido => 403. Las rutas financieras usan `requireRoles("superadmin")`.
- `authenticateToken` usa el **rol de la BD** en cada petición (no el del JWT) y rechaza cuentas inactivas (401).
- **Frontend**: `ROUTE_ROLES` y `NAV_SECTIONS` en `front/src/config/navigation.ts`; `<Protected roles>` en
  `main.tsx`. `roleAllowed` replica la regla de superadmin.

## Menú lateral por rol

| Sección | Entrada | Ruta | Roles |
|---|---|---|---|
| Administración → Finanzas | Dashboard Financiero | `/admin/dashboard` | superadmin |
| | Gestión Financiera | `/admin/financial` | superadmin (admin/employee la ven como "Cobros") |
| | Finanzas Consolidadas | `/admin/finance-consolidated` | superadmin |
| Administración | Gestión Clientes | `/admin/clients` | admin, superadmin |
| | Servicios | `/admin/services` | admin, superadmin |
| | **Enlaces de registro** | `/admin/registration-links` | admin, superadmin |
| | Campos de Cliente | `/admin/client-fields` | admin, superadmin |
| | Workspaces | `/admin/workspaces` | admin, superadmin |
| | Usuarios | `/admin/users` | admin, superadmin |
| Usuario | Mis Clientes | `/admin/my-clients` | admin, employee, superadmin |
| | Tareas Pendientes | `/admin/tasks` | admin, employee, superadmin |
| | Historial Tareas | `/admin/historial` | admin, employee, superadmin |
| | Cobros | `/admin/financial` | admin, employee (oculto al superadmin) |
| Cliente | Mi Panel | `/client/dashboard` | client |

Eliminadas: Bundles (`/admin/bundles`), Invitaciones (`/admin/invitations`), Brigada (`/admin/brigade`), Roles y Permisos (`/admin/roles`).

## Usuarios (`/admin/users`)

- Lista superadmin, admin y employee. El superadmin aparece como **"Superadministrador"** y en **solo lectura**
  (sin Editar, Roles, Contraseña, Eliminar ni cambio de estado). El backend también lo protege (403).
- Reglas de "último administrador": no se puede degradar, desactivar ni eliminar al último usuario con rol
  administrativo; el superadmin cuenta como administrador.

## Clientes pendientes de aprobación

En **Gestión Clientes** (`/admin/clients`):
- Estado "Pendiente de aprobación" (amarillo) = `is_active = 0` y `deactivated_at IS NULL` (nunca fue
  desactivado: típicamente registrado por enlace). "Inactivo" (rojo) = desactivado por un admin.
- Aviso con el número de pendientes y botón **Ver solo pendientes**.
- Botón ✅ (**Aprobar y activar** / **Activar**) => `POST /api/clients/:id/activate` (solo admin/superadmin,
  dentro del alcance de workspace).

## Datos financieros sensibles

| Dato | Quién lo ve |
|---|---|
| Totales, dashboards, gastos, ingresos externos, consolidado | superadmin |
| `revenue_amount` / `profit_amount` de costos operativos | superadmin (admin/employee: no se seleccionan; enviar `revenueAmount` => 400) |
| `revenueThisMonth` en `/api/stats` | superadmin |
