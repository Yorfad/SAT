# API

Base: `/api`. Autenticación: `Authorization: Bearer <JWT>` (login). Workspace: header `X-Workspace: <slug>` o
`all` (sin header = vista consolidada del alcance del usuario). Roles: `SA` superadmin, `A` admin (incluye SA),
`E` employee, `C` client. Errores: `{ message }` con 400 (datos), 401 (sin sesión / cuenta inactiva),
403 (rol), 404 (no existe o fuera de alcance), 409 (conflicto), 413 (cuerpo grande), 429 (rate limit).

## Públicos (sin JWT)

| Método y ruta | Notas |
|---|---|
| `GET /health`, `GET /api/health` | Healthcheck. |
| `GET /api/public/branding`, `GET /api/public/settings` | Branding de la instancia. |
| `POST /api/public/registration-links/lookup` | `{ token }`. No consume el enlace. 30 / 15 min por IP. Ver [registro-clientes.md](registro-clientes.md). |
| `POST /api/public/registration-links/register` | `{ token, fullName, nit, password, email?, phoneNumber? }` estricto. 10 / 15 min por IP. Crea cliente pendiente. |
| `POST /api/auth/login` | Staff por email. |
| `POST /api/auth/client/login` | Cliente por NIT. Cuenta pendiente/desactivada => 403. |
| `POST /api/auth/forgot-password` | Respuesta idéntica exista o no la cuenta. Guarda solo SHA-256 del token; no lo registra en logs. |
| `POST /api/auth/reset-password-with-token`, `GET /api/auth/verify-reset-token` | Comparan por SHA-256 del token. |

**Eliminados (404)**: `POST /api/auth/register`, `POST /api/auth/client/register`, `POST /api/public/validate-code`,
`POST /api/public/register-with-code`, `/api/invitations/*`, `/api/bundles/*`, `/api/board/*`.

## Autenticados

| Prefijo | Roles | Contenido |
|---|---|---|
| `/api/auth/change-password` | cualquiera autenticado | Cambio de contraseña. |
| `/api/registration-links` | A | `POST /` crear (`{ workspaceId, label?, expiresIn: "24h"\|"72h"\|"7d" }` estricto; admin necesita membresía; máx. 30 pendientes/workspace => 409), `GET /?workspaceId=` listar (nunca token ni hash; `status` calculado), `POST /:id/revoke` (idempotente; usado => 409). |
| `/api/clients` | A/E (C en `/dashboard`, `/my-tasks`, tareas propias) | Clientes, servicios del cliente (`POST /:id/services` valida alcance, guarda `workspace_id` y rechaza duplicado activo con 409; `PATCH /client-services/:csId/deactivate` con alcance), activar/desactivar (A, con alcance), reset de contraseña (A). |
| `/api/client-management` | A/E | Listado de clientes (incluye `pending_approval`, `deactivated_at`), asignación, perfil, filtros. |
| `/api/my-clients` | A/E | Clientes asignados al usuario con factura del mes, tareas y contraseña SAT descifrada. |
| `/api/services` | A (catálogo), A/E (checklist y archivos) | Catálogo, actividades, campos, recurrencia; tareas del checklist. |
| `/api/invoices` | A/E (C solo propias) | Facturas mensuales, pagos, archivos, items, artefactos, checklist por defecto (con alcance). |
| `/api/payments`, `/api/cash-payments` | A/E (`/cash-payments/summary` SA) | Registro operativo de cobros. |
| `/api/operational-costs` | A/E (DELETE A, `/summary` SA) | Costos operativos; `revenue_amount`/`profit_amount` solo para SA. |
| `/api/observations`, `/api/priorities`, `/api/pool`, `/api/infractions`, `/api/bulk-assignment`, `/api/client-fields` | A/E según ruta | Operación diaria. |
| `/api/stats` | A/E | Estadísticas (`revenueThisMonth` solo SA). |
| `/api/user-management` | A | Usuarios (lista incluye superadmin; protegido contra cambios). |
| `/api/roles-permissions` | A (según ruta) | RBAC granular. |
| `/api/workspaces` | autenticado (`/my`, `/switch`), A (`GET /`, `POST /`, `/:id/available-users`) | `GET /my`: superadmin recibe todos los activos. |
| `/api/admin/dashboard/*`, `/api/finance/consolidated`, `/api/expenses`, `/api/expense-categories`, `/api/external-incomes` | SA | Finanzas. |

## Convenciones de validación

- Las entradas públicas usan `validateBody(schema)` (`server/src/middleware/validate.ts`): esquemas Zod
  `.strict()` (un campo no declarado => 400) y `req.body` se **reemplaza** por el resultado validado y
  normalizado. Los mensajes de error no devuelven los valores recibidos.
- Todas las consultas SQL usan parámetros (`?`); nunca se concatenan valores del usuario.
- El resto de rutas usa `validate(z.object({ body, params, query }))` (valida pero no reemplaza el cuerpo).
