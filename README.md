# SAT — Organización y Resguardo de Información de Clientes

Sistema de un solo despacho contable/fiscal: una instancia aislada, con una única base de
datos (no multi-tenant). Centraliza la información de cada cliente (datos, servicios
contratados, documentos, pagos e historial) para que quede organizada, resguardada y
accesible desde un panel único en lugar de hojas de cálculo sueltas y carpetas dispersas.

El proyecto es **web-only y responsivo**: no existe app nativa para Android/iOS. Todo el
acceso (administradores, empleados y clientes) se hace desde el navegador.

Dentro de esa única base de datos se pueden crear **workspaces** para separar sedes,
grupos o unidades del mismo despacho — eso es independiente de la base de datos y no
implica multi-tenant.

## Qué resguarda el sistema

- **Clientes**: ficha completa por cliente, campos personalizables por workspace, pool y
  prioridades de atención.
- **Servicios**: catálogo de servicios con recurrencia (mensual/trimestral/anual) y
  generación automática de tareas/facturas asociadas a cada cliente.
- **Facturación y pagos**: facturas mensuales generadas a partir de los servicios asignados a
  cada cliente (cada servicio se asigna por separado), pagos en efectivo — alimentan el
  dashboard financiero y el historial de cada cliente.
- **Finanzas internas**: gastos, costos operativos e ingresos externos del despacho.
- **Tareas y seguimiento**: tareas pendientes e historial, checklist mensual, asignación
  masiva y observaciones por tarea/cliente.
- **Cumplimiento**: registro de infracciones por cliente.
- **Administración**: workspaces, gestión de usuarios (roles fijos: superadmin, admin, employee, client) y
  **enlaces de registro** de un solo uso para que un cliente cree su cuenta (queda pendiente
  hasta que un admin la active).

## Estructura del repositorio

```
server/   Backend Express + TypeScript + MySQL (API de instancia única)
front/    Frontend React + Vite + Tailwind (panel admin/empleado y portal de clientes)
docs/     Documentación del proyecto (índice en docs/README.md) y módulos reutilizables
scripts/  Scripts de mantenimiento (backup/restore de BD, migraciones a Railway)
```

## Desarrollo local

```bash
# Backend
cd server
npm install
npm run dev          # http://localhost:3001

# Frontend
cd front
npm install
npm run dev           # http://localhost:5173
```

También se puede levantar todo con Docker (ver `DOCKER.md`): `npm run docker:up`.

## Pruebas automatizadas

```bash
# Backend (Vitest + Supertest)
cd server
npm test                  # todas (unitarias + integración con BD falsa)
npm run test:unit
npm run test:integration

# Frontend (Vitest + Testing Library)
cd front
npm test
```

- Las pruebas del backend **solo** pueden usar la base de datos `sat_test`: `server/tests/setup.ts`
  aborta si `DB_DATABASE` apunta a otra base (los datos de `sat_acme` son irreemplazables).
- La matriz de roles y las regresiones no necesitan MySQL (usan un pool falso).
- Las pruebas contra una BD real (`server/tests/integration/db/`) se omiten por defecto; para
  ejecutarlas crea `sat_test` (ver `DOCKER.md`) y usa `RUN_DB_TESTS=1 npm run test:integration`.

## Despliegue

- `DEPLOYMENT_GUIDE.md` — guía completa (Railway + Vercel + Cloudinary).
- `QUICK_DEPLOY.md` — guía rápida paso a paso.
- `DEPLOYMENT_SUMMARY.md` — resumen y costos.
- `RAILWAY_FIX.md` — notas puntuales de configuración en Railway.

## Documentación del proyecto

Índice completo en [`docs/README.md`](docs/README.md): arquitectura, roles y permisos, API,
modelo de datos, registro de clientes por enlace, despliegue en Railway y pruebas.

## Documentación de módulos reutilizables

`docs/reusable-modules/` documenta a nivel de arquitectura y código los sistemas de
columnas dinámicas, roles/permisos y servicios configurables, para reutilizarlos en otros
proyectos.
