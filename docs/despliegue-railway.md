# Despliegue (Railway + Vercel) y migraciones

- **Backend**: Railway, raíz `server/` (`server/railway.json`, `railway.toml`). Un push a `main` despliega.
  El build instala devDependencies y compila con `tsc`; arranque `npm start` (`node dist/app.js`).
- **Frontend**: Vercel (`front/vercel.json`, reescrituras a `index.html`, necesarias para `/registro`).
  `VITE_API_URL` apunta a la API.
- **Base de datos**: MySQL 9 en Railway. Contiene los datos de PROVIAL (workspace 3), **irreemplazables**.

## Variables de entorno del backend

| Variable | Uso |
|---|---|
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_DATABASE` | Conexión. |
| `JWT_SECRET`, `JWT_EXPIRES_IN` | Sesiones. |
| `SAT_ENC_KEY` | 64 hex, cifrado de contraseñas SAT. |
| `CORS_ORIGIN` | Orígenes permitidos (coma). El **primero** es la URL pública del front si no hay `APP_PUBLIC_URL`. |
| `APP_PUBLIC_URL` | Opcional. URL pública del front para enlaces de registro y de restablecimiento de contraseña. |
| `NODE_ENV=production` | CORS estricto, logs `combined`. |

`trust proxy = 1`: correcto con el proxy de Railway. Si se añade otro proxy (Cloudflare), ajustar.

## Orden de despliegue de esta entrega (bundles, invitaciones, Brigada, enlaces de registro)

El contrato de la API cambia (dashboard sin `bundles`, rutas eliminadas, tabla nueva), así que back, front y
migraciones van juntos:

1. **Respaldo** completo de la base de producción (constitución sec. 9), p. ej. con el script de volcado de
   solo lectura usado para `backups/railway_antes_028_20261128.sql`, o `mysqldump`:
   `mysqldump -h <host> -P <port> -u <user> -p --single-transaction --routines <db> > backups/railway_antes_031_<fecha>.sql`
2. **Aplicar migraciones una a una**, en orden, con un cliente que admita varias sentencias
   (`mysql` CLI, o mysql2 con `multipleStatements: true`), revisando el resultado de cada una:
   1. `server/src/migrations/031_remove_bundles.sql`
   2. `server/src/migrations/032_remove_invitation_codes.sql`
   3. `server/src/migrations/033_client_registration_links.sql`
   4. (Opcional) `server/src/migrations/034_unique_users_nit.sql` — antes ejecutar su consulta de diagnóstico;
      si hay NIT duplicados no crea el índice y lo informa.
3. **Verificar**:
   ```sql
   SHOW TABLES LIKE '%bundle%';                 -- vacío
   SHOW TABLES LIKE '%invitation%';             -- vacío
   SELECT COUNT(*) FROM system_pages WHERE page_key IN ('bundles','invitations');  -- 0
   SHOW CREATE TABLE client_registration_links; -- existe, sin columna de token en claro
   SELECT COUNT(*) FROM clients_profiles;       -- sin cambios (301 en el último respaldo)
   SELECT COUNT(*) FROM client_services;        -- sin cambios
   ```
4. **Push a `main`** (despliega el backend) y desplegar el frontend en Vercel.
5. Probar: login de superadmin → Gestión Clientes muestra los clientes (vista "Todos los workspaces"),
   Usuarios muestra al superadmin, generar un enlace de prueba, registrarse en `/registro#t=...` y aprobar la
   cuenta en Gestión Clientes; después eliminar ese cliente de prueba.

Si el backend nuevo arranca **antes** de la 033, crear/listar enlaces fallará con 500 (tabla inexistente);
el resto funciona. Si arranca antes de 031/032 no hay error: el código ya no usa esas tablas.

### Efectos para los usuarios

- Los códigos de 4 dígitos ya compartidos (1001, 1002, ...) dejan de funcionar.
- Los enlaces de restablecimiento de contraseña emitidos **antes** del despliegue dejan de ser válidos
  (ahora se compara el SHA-256 del token); basta con solicitar otro.
- Un usuario desactivado pierde el acceso en su siguiente petición aunque su JWT no haya caducado.

## Reglas

- **Nunca** ejecutar `npm run migrate` / `migrate:railway` (`migrate-all.ts`, `migrate-railway.ts`) contra la
  base existente: ejecutan **todas** las migraciones desde la 001 y no hay tabla de control.
- Migraciones nuevas: idempotentes, compatibles con MySQL 9 (sin `DROP COLUMN IF EXISTS`; usar
  `information_schema` + `PREPARE`) y con `COLLATE` explícito al comparar texto entre tablas.
- Pruebas automatizadas: nunca contra producción ni `sat_acme` (ver [pruebas.md](pruebas.md)).
