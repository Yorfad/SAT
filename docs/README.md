# Documentación del proyecto SAT

Índice de la documentación técnica y funcional. Todo en español; el código está en inglés.

| Documento | Contenido |
|---|---|
| [arquitectura.md](arquitectura.md) | Visión general: instancia única, backend Express, frontend React, workspaces, scheduler, flujo de una petición. |
| [roles-y-permisos.md](roles-y-permisos.md) | Roles del sistema (superadmin, admin, employee, client), guards, matriz de rutas y menú por rol. |
| [api.md](api.md) | Catálogo de endpoints agrupado por módulo, con roles permitidos y notas de seguridad. |
| [modelo-de-datos.md](modelo-de-datos.md) | Tablas principales, relaciones, cotejamientos y migraciones (001-034). |
| [registro-clientes.md](registro-clientes.md) | Enlace de registro de un solo uso: diseño de seguridad, flujo, aprobación de cuentas pendientes. |
| [despliegue-railway.md](despliegue-railway.md) | Despliegue backend (Railway) y frontend (Vercel), variables y procedimiento de migraciones 031-034. |
| [pruebas.md](pruebas.md) | Pruebas automatizadas (backend y frontend), BD falsa, guard de `sat_test`, qué cubre cada archivo. |
| [reusable-modules/](reusable-modules/README.md) | Módulos reutilizables: columnas dinámicas, roles/permisos, servicios configurables. |

Otros documentos en la raíz del repositorio:

- `README.md` — presentación y comandos básicos.
- `CHANGES_SUMMARY.md` — historial de cambios (la entrega más reciente arriba).
- `DOCKER.md` — entorno local con Docker y base de pruebas `sat_test`.
- `DEPLOYMENT_GUIDE.md`, `QUICK_DEPLOY.md`, `DEPLOYMENT_SUMMARY.md`, `RAILWAY_FIX.md` — guías históricas de despliegue
  (para una base **nueva**; con datos existentes seguir `docs/despliegue-railway.md`).
- `server/scripts/README.md` — scripts de datos y mantenimiento.

## Funcionalidades eliminadas (2026-11-28)

| Funcionalidad | Motivo | Reemplazo |
|---|---|---|
| **Bundles** (paquetes de servicios) | Decisión del usuario: cada servicio se asigna a cada cliente por separado. En producción había 1 bundle sin servicios ni clientes. | Servicios asignados individualmente (`client_services`), desde la ficha del cliente. |
| **Invitaciones** (`invitation_codes`) y **códigos de 4 dígitos por workspace** | Códigos cortos, reutilizables y adivinables; algunos auto-aprobaban y devolvían sesión. | [Enlace de registro de un solo uso](registro-clientes.md). |
| `POST /api/auth/register` y `POST /api/auth/client/register` | Altas públicas sin control. | Enlace de registro. |
| **Brigada** (`/admin/brigade`, `/api/board`) | Duplicaba otras páginas; además tenía el checkbox roto (nunca guardó nada), mostraba la contraseña SAT cifrada y dos rutas sin control de workspace. | Ver tabla de equivalencias en [arquitectura.md](arquitectura.md#brigada-eliminada). |
