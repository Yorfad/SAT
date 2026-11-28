# Registro de clientes por enlace de un solo uso

Es el **único** camino para que un cliente cree su propia cuenta. Reemplaza a los códigos de 4 dígitos por
workspace, a las invitaciones y a `/api/auth/register` (todos eliminados).

## Flujo

1. **Admin** (o superadmin) → *Administración → Enlaces de registro* (`/admin/registration-links`):
   elige workspace, etiqueta interna opcional y caducidad (24 h, 72 h o 7 días) → **Generar enlace**.
2. La página muestra **una sola vez** la URL completa `https://<front>/registro#t=<token>` con botón
   **Copiar**. El servidor solo guarda el hash: si se pierde, se genera otro.
3. El admin envía el enlace al cliente (WhatsApp, correo...).
4. El **cliente** abre el enlace: la página lee el token del fragmento, lo borra de la barra de
   direcciones, valida el enlace (`lookup`) y muestra el formulario con el nombre del workspace.
5. El cliente envía nombre completo, NIT, contraseña (y opcionalmente correo y teléfono).
6. Se crea la cuenta **pendiente**: `users.role='client'`, `is_active=0`; perfil en el workspace del enlace;
   membresía `viewer`. **No** se asignan servicios automáticamente (se asignan por separado en la ficha del
   cliente). No hay inicio de sesión automático.
7. El admin ve al cliente en **Gestión Clientes** con estado **"Pendiente de aprobación"** (aviso amarillo con
   el número de pendientes y botón *Ver solo pendientes*), revisa sus datos y pulsa ✅ **Aprobar y activar**
   (`POST /api/clients/:id/activate`). Desde ese momento el cliente puede entrar en `/client/login` con su NIT.

El listado de enlaces muestra estado (Pendiente, Usado, Vencido, Revocado), quién lo creó y qué cliente lo
usó; los pendientes se pueden **Revocar**.

## Diseño de seguridad

| Amenaza | Medida |
|---|---|
| Adivinar o enumerar enlaces | Token de 32 bytes aleatorios (`crypto.randomBytes`), base64url de 43 caracteres (256 bits). Formato inválido => 404 sin tocar la BD. |
| Robo de la BD | Solo se guarda `SHA-256(token)` (`token_hash`, UNIQUE). |
| Fugas por logs, historial o Referer | El token va en el **fragmento** `#t=` (el navegador no lo envía al servidor al cargar la página ni en `Referer`); la página lo borra con `history.replaceState`; el servidor nunca registra el token ni el cuerpo; respuestas con `Cache-Control: no-store`. |
| Reutilización | Un solo uso: `SELECT ... FOR UPDATE` del enlace vigente + `UPDATE ... WHERE id=? AND used_at IS NULL AND revoked_at IS NULL` con `affectedRows === 1`, todo en una transacción. |
| Registro parcial | Transacción única: usuario, perfil, membresía y consumo del enlace se confirman juntos o no se guarda nada (rollback). |
| Usar el token para entrar a otras páginas | No es un JWT ni una cookie: `authenticateToken` lo rechaza (401) en cualquier ruta privada. Solo existe para `lookup` y `register`. |
| Inyección de datos o campos extra | Esquema Zod `.strict()`: cualquier campo no declarado (`role`, `workspaceId`, `isActive`...) => 400. `validateBody` reemplaza `req.body` por los datos validados. El workspace sale del enlace, nunca del cliente. |
| Inyección SQL / HTML | Consultas parametrizadas; formatos cerrados por expresión regular (ver tabla); React escapa la salida. |
| Fuerza bruta | Rate limit por IP: `lookup` 30 / 15 min, `register` 10 / 15 min. `trust proxy = 1`: un `X-Forwarded-For` falsificado no cambia la IP contada. |
| Cuerpos enormes | Parser propio con límite de **10 kb** => 413. |
| Enumeración de NIT/correo | Duplicado => 400 genérico "No se pudo completar el registro. Revisa tus datos o contacta al despacho." |
| Mensajes que delatan el motivo | Inexistente, usado, vencido, revocado o mal formado => siempre **404 "Enlace no válido o vencido"**. |
| Acumulación de enlaces | Máximo 30 enlaces pendientes por workspace (409). |
| Permisos | Crear/listar/revocar: `requireRoles("admin")`; un admin solo en workspaces donde es miembro (403); el superadmin en cualquier workspace activo. |
| Alta sin control | La cuenta queda **siempre** pendiente (`is_active = 0`) hasta que un admin la active. |

### Campos permitidos (`POST /api/public/registration-links/register`)

| Campo | Regla |
|---|---|
| `token` | Obligatorio. `^[A-Za-z0-9_-]{43}$` (si no cumple => 404). |
| `fullName` | Obligatorio. 3-120 caracteres tras recortar; letras Unicode, espacios, punto, apóstrofe y guion. |
| `nit` | Obligatorio. 4-20 caracteres; dígitos con un guion opcional y dígito o `K` final (`1234567-K`). Se guarda en mayúsculas. |
| `password` | Obligatorio. Mínimo 8 caracteres y máximo 72 bytes (límite de bcrypt). Se guarda con bcrypt coste 12. |
| `email` | Opcional. Máximo 254, formato de correo, se guarda en minúsculas. Si se omite se guarda un marcador no entregable `cliente-<nit>@sin-correo.invalid` (la columna es NOT NULL y UNIQUE). |
| `phoneNumber` | Opcional. 8-20 caracteres: dígitos, `+` inicial, espacios y guiones. |

Cualquier otro campo => 400.

## Endpoints

```http
POST /api/registration-links              (admin)  {"workspaceId": 3, "label": "Juan", "expiresIn": "72h"}
  201 {"id": 12, "url": "https://<front>/registro#t=<43 chars>", "expiresAt": "..."}
GET  /api/registration-links?workspaceId=3 (admin) [{ id, workspace_name, label, created_at, expires_at, used_at, revoked_at, created_by_name, used_by_name, status }]
POST /api/registration-links/12/revoke    (admin)  200 {"success": true, "status": "revoked"}

POST /api/public/registration-links/lookup    {"token": "..."}
  200 {"workspaceName": "PROVIAL", "requiredFields": ["fullName","nit","password"], "optionalFields": ["email","phoneNumber"]}
POST /api/public/registration-links/register  {"token": "...", "fullName": "...", "nit": "...", "password": "..."}
  201 {"success": true, "pendingApproval": true, "message": "..."}
```

La URL pública se construye con `APP_PUBLIC_URL` o, si no existe, con el primer valor de `CORS_ORIGIN`
(nunca con cabeceras de la petición).

## Código

| Pieza | Archivo |
|---|---|
| Tabla | `server/src/migrations/033_client_registration_links.sql` |
| Controlador y esquemas | `server/src/controllers/registration-links.controller.ts` |
| Routers (admin y público, límites) | `server/src/routes/registration-links.routes.ts` |
| Validación estricta | `server/src/middleware/validate.ts` (`validateBody`) |
| Hash y token | `server/src/utils/encryption.ts` (`sha256Hex`, `randomUrlToken`) |
| Página pública | `front/src/pages/auth/ClientRegisterPage.tsx` (`/registro`) |
| Página admin | `front/src/pages/admin/RegistrationLinksPage.tsx` (`/admin/registration-links`) |
| Aprobación | `front/src/pages/admin/ClientsPage.tsx` (estado pendiente y botón ✅) |
| Pruebas | `server/tests/integration/registration-links.test.ts`, `front/src/test/ClientRegisterPage.test.tsx` |
