# Pruebas automatizadas

```bash
cd server && npm test        # Vitest + Supertest (unitarias + integración con BD falsa)
cd front  && npm test        # Vitest + Testing Library (jsdom)
cd front  && npm run lint    # ESLint (hay errores heredados; no se deben añadir nuevos)
```

## Reglas

- Las pruebas del backend **solo** pueden usar la base `sat_test`: `server/tests/setup.ts` aborta si
  `DB_DATABASE` apunta a otra base y fuerza `sat_test` antes de cargar la configuración.
- Casi todas usan un **pool falso** (`server/tests/helpers/fake-db.ts`): responde por expresión regular sobre
  el SQL. Por defecto devuelve una fila "neutra" (propiedades = 0) en SELECT y `{ affectedRows: 1, insertId: 1 }`
  en escrituras. Registra todas las consultas (`fakeDb.calls`, `sqlMatching`) y los eventos de transacción
  (`fakeDb.tx`: begin/commit/rollback/release). Un handler puede lanzar un error para simular fallos.
- `authenticateToken` consulta el usuario en cada petición: el pool falso responde por defecto con el rol del
  id de prueba (`USER_IDS`: 1 superadmin, 2 admin, 3 employee, 4 client) y `is_active = 1`. Una prueba puede
  sobrescribirlo con `fakeDb.on(AUTH_USER_SQL, ...)`.
- Pruebas contra BD real (`server/tests/integration/db/`): omitidas por defecto; `RUN_DB_TESTS=1` con `sat_test`.
- Probar cada ruta con datos válidos, sin token, token inválido, datos inválidos, IDs inexistentes y permisos
  insuficientes (constitución sec. 10).

## Qué cubre cada archivo

### Backend (`server/tests`)

| Archivo | Cobertura |
|---|---|
| `unit/rbac.test.ts`, `unit/permissions.test.ts` | `requireRoles`, superadmin como superconjunto, permisos de sesión. |
| `unit/workspace-filter.test.ts` | Alcance vacío => `1=0`, filtros de workspace, meses del dashboard. |
| `unit/consolidated-finance.test.ts`, `unit/payment-ledger.test.ts` | Finanzas consolidadas y libro de pagos. |
| `unit/upload.test.ts` | Saneado de rutas de archivos. |
| `integration/role-matrix.test.ts` | Matriz de roles (401/403/permitido) incluida `/api/registration-links`; `revenueThisMonth`; **fuga de `revenue_amount`/`profit_amount`** en costos operativos (admin/employee no, superadmin sí; `revenueAmount` => 400); **Usuarios incluye superadmin**; **`/api/workspaces/my` devuelve todos al superadmin**; `/api/client-management` consolidado para superadmin con `pending_approval`. |
| `integration/regressions.test.ts` | **Rutas eliminadas => 404** (`/api/auth/register`, `/api/auth/client/register`, `validate-code`, `register-with-code`, `/api/invitations`, `/api/bundles`, `/api/board`); path traversal; IDOR de facturas; alcance vacío; mutaciones fuera de workspace; dashboard; superadmin protegido; errores async. |
| `integration/registration-links.test.ts` | Enlaces de registro: generación (43 caracteres, solo hash en BD, tokens distintos), permisos (employee/client 403, admin sin membresía 403, superadmin 201), esquema estricto de creación, máximo 30 pendientes, listado sin token/hash, revocación idempotente y 409 si usado, lookup sin consumo, **registro crea cliente pendiente** (`client`, `is_active=0`, workspace del enlace, `viewer`, bcrypt 12, sin servicios), **un solo uso** (segundo intento 404 mismo texto), **expirado/revocado/inexistente/formato inválido => 404 mismo texto**, formato inválido sin consultar BD, **esquema estricto** (role, workspaceId, contraseña de 7, >72 bytes, `<script>`, SQL en nombre/NIT, tipos erróneos => 400), **cuerpo de 11 kb => 413**, NIT duplicado => 400 genérico sin consumir, **atomicidad** (fallo en `clients_profiles` => rollback sin consumir el enlace), `FOR UPDATE`, **token como Bearer => 401**, **rate limit 31.ª petición => 429 aunque cambie `X-Forwarded-For`**, registro sin correo (marcador `.invalid`), y **F7**: usuario desactivado/inexistente => 401, rol efectivo desde la BD. |

### Frontend (`front/src/test`)

| Archivo | Cobertura |
|---|---|
| `navigation.test.ts` | Cada enlace del menú apunta a una ruta que su rol puede abrir; menú por rol; **enlaces de registro solo ADMIN**; lista cerrada de rutas (sin bundles, invitaciones ni brigada). |
| `AppLayout.test.tsx` | Navbar por rol con la lista exacta de enlaces. |
| `Protected.test.tsx` | Redirecciones por rol, incluida `/admin/registration-links` (employee/client fuera; admin/superadmin dentro). |
| `ClientRegisterPage.test.tsx` | **`/registro` sin `#t=` o con formato inválido: "Enlace no válido" y ninguna petición**; con token: lookup, formulario, registro, mensaje de pendiente, **fragmento vacío** y sin login automático; lookup 404; validación local (no envía datos inválidos). |
