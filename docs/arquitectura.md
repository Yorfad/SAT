# Arquitectura

## Visión general

SAT es el sistema de **un solo despacho** contable/fiscal: una instancia aislada con **una sola base de
datos** MySQL (producción: MySQL 9 en Railway; local: MariaDB/MySQL en Docker). No es multi-tenant: el
antiguo header `X-Tenant` y la variable `TENANTS` ya no existen. Dentro de la base, los **workspaces**
separan sedes o grupos (p. ej. "General", "PROVIAL").

```
Navegador ──► Frontend React (Vercel) ──HTTPS──► API Express (Railway) ──► MySQL (Railway)
                 front/                              server/                 una base
```

| Capa | Tecnología | Carpeta |
|---|---|---|
| Frontend | React 19, Vite, Tailwind, TanStack Query, React Router | `front/` |
| Backend | Node.js, Express 4, TypeScript, Zod, mysql2, JWT, bcryptjs, express-rate-limit, helmet | `server/` |
| Jobs | Scheduler en proceso (`server/src/jobs/`) | `server/src/jobs/` |
| Archivos | Disco local (`uploads/`) o Cloudinary | `server/src/config/upload.ts` |

## Backend (`server/src`)

```
app.ts            Montaje de middlewares y routers (orden importa, ver abajo)
config/           env, pool de BD, uploads, manejo de errores async
middleware/       auth (JWT + estado real del usuario), rbac (requireRoles), resolveTenant (pool único),
                  resolveWorkspace (X-Workspace / vista consolidada), validate (Zod), permissions
controllers/      Lógica por módulo
routes/           Routers Express por módulo
services/         WorkspaceService, PermissionService, ClientService, email, cloudinary
jobs/             Scheduler: genera facturas y checklist mensual desde client_services
migrations/       SQL numerado 001-034 (sin tabla de control; ver despliegue-railway.md)
utils/            cifrado AES-256-GCM (contraseña SAT), SHA-256 y tokens aleatorios, paginación
```

### Orden de middlewares en `app.ts`

1. `trust proxy = 1` (un salto: el proxy de Railway). `req.ip` es la IP real del cliente y un
   `X-Forwarded-For` falsificado no la cambia (los rate limits no se pueden saltar).
2. `helmet`, `cors` (orígenes de `CORS_ORIGIN` + localhost).
3. Parser JSON de 2 MB para todo **excepto** `/api/public/registration-links` (usa el suyo de 10 kb).
4. `/health`, `/api/health`.
5. `/api/public/registration-links` — registro público por enlace (sin JWT; ver [registro-clientes.md](registro-clientes.md)).
6. `/api/public` — branding/settings públicos.
7. `resolveTenant` en `/api` (adjunta `req.db`).
8. `/api/auth` con rate limit (100 / 15 min por IP).
9. Routers privados (cada uno aplica `authenticateToken` y sus `requireRoles`).
10. `errorHandler`.

### Autenticación por petición

`authenticateToken` (`middleware/auth.ts`):
1. Verifica el JWT (`Authorization: Bearer`). Un token que no sea JWT (p. ej. el token de un enlace de
   registro) falla aquí => 401.
2. Consulta `SELECT u.role, u.is_active FROM users u WHERE u.id = ?`: si el usuario no existe o está
   inactivo => 401 `ACCOUNT_INACTIVE`, aunque el JWT siga vigente.
3. `req.user = { ...payload, id: sub, role: <rol de la BD> }`: un cambio de rol aplica de inmediato.

### Workspaces y alcance

- El front envía `X-Workspace: <slug>` o `all` (vista consolidada). Sin header => consolidado.
- `loadWorkspaceId` resuelve el slug y verifica acceso (`admin`: membresía en `user_workspaces`;
  `superadmin`: todos los activos).
- `requestScopeFilter` / `buildWorkspaceFilter`: alcance vacío => `1=0`, nunca "todos".
- `GET /api/workspaces/my` devuelve al superadmin **todos** los workspaces activos (rol virtual `owner`), así
  puede elegir cualquiera aunque no tenga membresía. En el front, el superadmin arranca en **vista
  consolidada** ("Todos los workspaces") y el selector permite volver a un workspace concreto.

### Por qué Usuarios y Clientes aparecían vacíos (corregido)

- **Usuarios**: `listUsers` filtraba `role IN ('admin','employee')`. Tras la migración 029 el único usuario
  no-cliente de producción es el superadmin, que quedaba fuera. Ahora se incluye `superadmin` (solo lectura).
- **Clientes**: el front seleccionaba por defecto el workspace primario del superadmin ("General", sin
  clientes; los 301 clientes están en PROVIAL). Además el selector forzaba siempre un workspace concreto y
  anulaba la vista consolidada guardada. Ahora el superadmin arranca en vista consolidada (una vez se migra
  su preferencia guardada) y el selector ofrece "Todos los workspaces".

## Frontend (`front/src`)

```
main.tsx              Rutas (React Router) envueltas en <Protected roles=ROUTE_ROLES[...]>
config/navigation.ts  Fuente única: ROUTE_ROLES (roles por ruta) y NAV_SECTIONS (menú lateral)
context/              AuthContext (token/usuario/permisos en localStorage), WorkspaceContext (workspace activo)
lib/api.ts            Axios con Bearer y X-Workspace; 401 => logout
pages/admin/          Páginas de administración y operación
pages/auth/           Login staff, login cliente (NIT), registro por enlace (/registro), recuperación de contraseña
pages/client/         Panel del cliente
ui/                   AppLayout (navbar por rol), Protected, WorkspaceSelector
```

Rutas públicas: `/login`, `/client/login`, `/registro` (enlace de un solo uso), `/forgot-password`,
`/reset-password`. `/client/register` redirige a `/client/login`.

## Scheduler

`jobs/start-scheduler.ts` (no se inicia bajo pruebas). `generate-monthly-tasks.ts` crea cada mes, por cada
servicio activo en `client_services`, la factura (`monthly_invoices`, `invoice_service_items`) y las tareas
(`monthly_service_checklist`). `tasks-scheduler.ts` envía recordatorios a superadmin, admin y employee activos.
La facturación **no** usa bundles (nunca los usó).

## Brigada (eliminada)

Brigada (`/admin/brigade`, `GET /api/board`) era un tablero mensual para admin/employee: por cada cliente
activo del workspace mostraba nombre, NIT, botón de contraseña SAT, la factura del mes (total, pagado, saldo,
estado), si estaban subidos "Factura" y "Rectificador", el checklist de servicios del mes con progreso y las
observaciones de la factura. Se eliminó por decisión del usuario porque duplicaba otras páginas; además el
checkbox enviaba valores que no existen en el ENUM (nunca guardó nada), la contraseña SAT se mostraba
cifrada y dos rutas permitían modificar datos de otros workspaces.

| Qué mostraba Brigada | Dónde existe ahora |
|---|---|
| Lista de clientes con nombre y NIT | **Gestión Clientes** (todos los del alcance) y **Mis Clientes** (asignados). |
| Contraseña SAT | **Mis Clientes** (descifrada, solo clientes asignados). |
| Factura del mes: total, pagado, saldo, estado | **Mis Clientes** (por cliente asignado) y **Gestión Financiera → Cobros** (registro de pagos). |
| Factura / Rectificador subidos | **Tareas Pendientes → detalle de la tarea** (subida de archivos por tarea) y contador de archivos en **Mis Clientes**. |
| Checklist del mes y progreso | **Tareas Pendientes** / **Historial Tareas** y resumen por cliente en **Mis Clientes**. |
| Observaciones de la factura (ver) | **Mis Clientes**. |

Funciones que **solo** existían en Brigada:
- **Editar las observaciones de la factura** desde la interfaz (el backend solo las actualiza como `notes`
  en `POST /api/payments/register/:id`, que el front no usa).
- **Vista de todos los clientes del workspace con su factura y checklist del mes en una sola tabla**
  (Mis Clientes muestra solo los asignados al usuario).

Las tablas `monthly_service_checklist`, `invoice_artifacts` y `monthly_invoices` **no** se borraron: las
usan el scheduler, Tareas y Mis Clientes.
