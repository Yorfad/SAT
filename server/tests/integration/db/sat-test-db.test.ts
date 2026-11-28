/**
 * Pruebas contra una base de datos MySQL/MariaDB REAL dedicada: `sat_test`.
 *
 * Se omiten por defecto. Para ejecutarlas:
 *   1. Crear la BD `sat_test` en el MySQL de Docker (puerto de .env, 3311) y aplicar el esquema
 *      (ver DOCKER.md, sección "Base de datos de pruebas").
 *   2. RUN_DB_TESTS=1 npm run test:integration
 *
 * GUARD: tests/setup.ts aborta si DB_DATABASE != sat_test, y aquí se verifica de nuevo
 * contra la conexión real (SELECT DATABASE()). Nunca se ejecuta contra sat_acme.
 * Limpieza: todas las filas creadas usan el prefijo/ids de fixture y se borran en afterAll.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { env } from "../../../src/config/env";
import { getPool } from "../../../src/config/database";
import app from "../../../src/app";
import { bearer } from "../../helpers/auth";

const RUN = process.env.RUN_DB_TESTS === "1";
const PREFIX = "vitest_fixture_";

describe.skipIf(!RUN)("BD real sat_test", () => {
  const ids: { ws: number[]; users: number[] } = { ws: [], users: [] };
  let superId = 0;
  let adminId = 0;

  beforeAll(async () => {
    if (env.dbName !== "sat_test") throw new Error(`ABORTADO: env.dbName=${env.dbName}`);
    const db = getPool();
    const [[cur]]: any = await db.query("SELECT DATABASE() AS db");
    if (cur.db !== "sat_test") throw new Error(`ABORTADO: conexión real a ${cur.db}`);

    const mkUser = async (role: string) => {
      const [r]: any = await db.query(
        "INSERT INTO users (email, password_hash, full_name, role, is_active) VALUES (?, 'x', ?, ?, TRUE)",
        [`${PREFIX}${role}_${Date.now()}@test.local`, `${PREFIX}${role}`, role]
      );
      ids.users.push(r.insertId);
      return r.insertId as number;
    };
    superId = await mkUser("superadmin");
    adminId = await mkUser("admin");

    for (const slug of ["a", "b"]) {
      const [r]: any = await db.query(
        "INSERT INTO workspaces (name, slug, is_active, created_by_user_id) VALUES (?, ?, TRUE, ?)",
        [`${PREFIX}${slug}`, `${PREFIX}${slug}-${Date.now()}`, superId]
      );
      ids.ws.push(r.insertId);
    }
    const clientId = await mkUser("client");
    await db.query("INSERT INTO clients_profiles (user_id, workspace_id, account_balance) VALUES (?, ?, 0)", [clientId, ids.ws[0]]);
    await db.query(
      `INSERT INTO client_payments (client_user_id, workspace_id, amount, payment_method, payment_type, registered_by_user_id, balance_before, balance_after, payment_date)
       VALUES (?, ?, 100, 'cash', 'regular', ?, 0, 0, '2026-01-15')`,
      [clientId, ids.ws[0], superId]
    );
  });

  afterAll(async () => {
    if (!RUN || env.dbName !== "sat_test") return;
    const db = getPool();
    if (ids.users.length) {
      await db.query(`DELETE FROM client_payments WHERE client_user_id IN (${ids.users.map(() => "?").join(",")})`, ids.users);
      await db.query(`DELETE FROM clients_profiles WHERE user_id IN (${ids.users.map(() => "?").join(",")})`, ids.users);
    }
    if (ids.ws.length) await db.query(`DELETE FROM workspaces WHERE id IN (${ids.ws.map(() => "?").join(",")})`, ids.ws);
    if (ids.users.length) await db.query(`DELETE FROM users WHERE id IN (${ids.users.map(() => "?").join(",")})`, ids.users);
    await db.end();
  });

  it("consolidado: superadmin 200 e incluye los workspaces de fixture; admin 403", async () => {
    const ok = await request(app).get("/api/finance/consolidated?from=2026-01&to=2026-12").set("Authorization", bearer("superadmin", superId));
    expect(ok.status).toBe(200);
    const wsIds = ok.body.workspaces.map((w: any) => w.id);
    expect(wsIds).toEqual(expect.arrayContaining(ids.ws));
    const a = ok.body.byWorkspace.find((w: any) => w.workspace_id === ids.ws[0]);
    expect(a.ingresos).toBe(100);

    const denied = await request(app).get("/api/finance/consolidated").set("Authorization", bearer("admin", adminId));
    expect(denied.status).toBe(403);
  });
});
