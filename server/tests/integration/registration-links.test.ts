import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";
import crypto from "crypto";
import { fakeDb, AUTH_USER_SQL } from "../helpers/fake-db";
import { bearer, USER_IDS } from "../helpers/auth";

vi.mock("../../src/config/database", () => ({ getPool: () => fakeDb }));

import app from "../../src/app";

const NOT_FOUND = "Enlace no válido o vencido";
const sha = (t: string) => crypto.createHash("sha256").update(t, "utf8").digest("hex");

type Link = {
  id: number;
  token_hash: string;
  workspace_id: number;
  used_at: string | null;
  revoked_at: string | null;
  expired: boolean;
};

/**
 * Tabla client_registration_links simulada sobre el fake-db.
 * Cada prueba usa una IP distinta (X-Forwarded-For) para no compartir contadores de rate limit.
 */
function linkStore() {
  const links: Link[] = [];
  const valid = (l: Link) => !l.used_at && !l.revoked_at && !l.expired;

  fakeDb.on(/FROM workspaces WHERE id = \? AND is_active = TRUE/, (_sql, p) =>
    [[{ id: Number(p[0]), name: `WS ${p[0]}` }], []]);
  fakeDb.on(/SELECT COUNT\(\*\) AS pending FROM client_registration_links/, (_sql, p) =>
    [[{ pending: links.filter((l) => l.workspace_id === Number(p[0]) && valid(l)).length }], []]);
  fakeDb.on(/^\s*INSERT INTO client_registration_links/, (_sql, p) => {
    const id = links.length + 1;
    links.push({ id, token_hash: p[0], workspace_id: Number(p[1]), used_at: null, revoked_at: null, expired: false });
    return [{ affectedRows: 1, insertId: id }, []];
  });
  fakeDb.on(/SELECT expires_at FROM client_registration_links WHERE id = \?/, [[{ expires_at: "2026-12-01T00:00:00.000Z" }], []]);
  // lookup y SELECT ... FOR UPDATE del registro: mismas condiciones que el SQL real
  fakeDb.on(/WHERE l\.token_hash = \? AND l\.used_at IS NULL AND l\.revoked_at IS NULL/, (_sql, p) => {
    const l = links.find((x) => x.token_hash === p[0] && valid(x));
    return [l ? [{ id: l.id, workspace_id: l.workspace_id, workspace_name: `WS ${l.workspace_id}` }] : [], []];
  });
  fakeDb.on(/SELECT id FROM users WHERE (nit|email) = \?/, [[], []]);
  fakeDb.on(/^\s*UPDATE client_registration_links\s+SET used_at = NOW\(\)/, (_sql, p) => {
    const l = links.find((x) => x.id === Number(p[2]) && !x.used_at && !x.revoked_at);
    if (!l) return [{ affectedRows: 0 }, []];
    l.used_at = "now";
    return [{ affectedRows: 1 }, []];
  });
  return links;
}

let ipCounter = 0;
/** IP "real" distinta por prueba: el proxy (1 salto de confianza) la añade al final de X-Forwarded-For. */
const nextIp = () => `10.1.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`;

async function createLink(role: "admin" | "superadmin" = "admin", body: any = { workspaceId: 3, expiresIn: "72h" }) {
  return request(app).post("/api/registration-links").set("Authorization", bearer(role)).send(body);
}

const tokenFromUrl = (url: string) => url.split("#t=")[1];

const validRegistration = (token: string, extra: Record<string, unknown> = {}) => ({
  token,
  fullName: "María José O'Neil-Pérez",
  nit: "1234567-k",
  password: "contraseña-segura",
  email: "Cliente@Example.com",
  phoneNumber: "+502 5555-1234",
  ...extra,
});

beforeEach(() => {
  fakeDb.reset();
  // admin (id 2) es miembro del workspace 3 y no de otros
  fakeDb.on(/FROM user_workspaces\s+WHERE user_id = \? AND workspace_id = \?/, (_sql, p) =>
    [[{ count: Number(p[1]) === 3 ? 1 : 0 }], []]);
});

describe("POST /api/registration-links (generación)", () => {
  it("admin con membresía => 201, url con token base64url de 43 caracteres; en BD solo el hash", async () => {
    const links = linkStore();
    const res = await createLink();
    expect(res.status).toBe(201);
    expect(res.headers["cache-control"]).toContain("no-store");
    expect(res.body.url).toMatch(/\/registro#t=[A-Za-z0-9_-]{43}$/);
    const token = tokenFromUrl(res.body.url);
    expect(links[0].token_hash).toHaveLength(64);
    expect(links[0].token_hash).toBe(sha(token));
    const insert = fakeDb.sqlMatching(/^\s*INSERT INTO client_registration_links/)[0];
    expect(insert.params).not.toContain(token);
    expect(insert.params[3]).toBe(USER_IDS.admin);
    expect(insert.params[4]).toBe(72);
  });

  it("dos enlaces generan tokens distintos", async () => {
    linkStore();
    const a = await createLink();
    const b = await createLink();
    expect(tokenFromUrl(a.body.url)).not.toBe(tokenFromUrl(b.body.url));
  });

  it("employee y client => 403; sin token => 401", async () => {
    linkStore();
    for (const role of ["employee", "client"] as const) {
      const res = await request(app).post("/api/registration-links").set("Authorization", bearer(role))
        .send({ workspaceId: 3 });
      expect(res.status).toBe(403);
    }
    expect((await request(app).post("/api/registration-links").send({ workspaceId: 3 })).status).toBe(401);
  });

  it("admin sin membresía en el workspace => 403; superadmin => 201 en cualquier workspace activo", async () => {
    linkStore();
    expect((await createLink("admin", { workspaceId: 9 })).status).toBe(403);
    expect((await createLink("superadmin", { workspaceId: 9 })).status).toBe(201);
  });

  it("esquema estricto: campos extra, expiresIn inválido o workspaceId no numérico => 400", async () => {
    linkStore();
    expect((await createLink("admin", { workspaceId: 3, autoActivate: true })).status).toBe(400);
    expect((await createLink("admin", { workspaceId: 3, expiresIn: "30d" })).status).toBe(400);
    expect((await createLink("admin", { workspaceId: "3" })).status).toBe(400);
    expect(fakeDb.sqlMatching(/INSERT INTO client_registration_links/)).toHaveLength(0);
  });

  it("máximo 30 pendientes por workspace => 409", async () => {
    fakeDb.on(/SELECT COUNT\(\*\) AS pending FROM client_registration_links/, [[{ pending: 30 }], []]);
    fakeDb.on(/FROM workspaces WHERE id = \? AND is_active = TRUE/, [[{ id: 3, name: "PROVIAL" }], []]);
    expect((await createLink()).status).toBe(409);
  });
});

describe("GET /api/registration-links", () => {
  it("nunca devuelve token ni token_hash y calcula el estado en SQL", async () => {
    fakeDb.on(/FROM client_registration_links l\s+JOIN workspaces w/, [[{ id: 1, status: "pending" }], []]);
    const res = await request(app).get("/api/registration-links?workspaceId=3").set("Authorization", bearer("admin"));
    expect(res.status).toBe(200);
    const sql = fakeDb.sqlMatching(/FROM client_registration_links l\s+JOIN workspaces w/)[0].sql;
    expect(sql).not.toMatch(/token/);
    expect(sql).toMatch(/'revoked'[\s\S]*'used'[\s\S]*'expired'[\s\S]*'pending'/);
    expect(JSON.stringify(res.body)).not.toMatch(/token/);
  });

  it("admin sin membresía del workspace pedido => 403", async () => {
    const res = await request(app).get("/api/registration-links?workspaceId=9").set("Authorization", bearer("admin"));
    expect(res.status).toBe(403);
  });
});

describe("POST /api/registration-links/:id/revoke", () => {
  it("revoca y es idempotente; enlace usado => 409", async () => {
    fakeDb.on(/SELECT id, workspace_id, used_at, revoked_at FROM client_registration_links/, [[{ id: 1, workspace_id: 3, used_at: null, revoked_at: null }], []]);
    const r1 = await request(app).post("/api/registration-links/1/revoke").set("Authorization", bearer("admin"));
    expect(r1.status).toBe(200);
    expect(fakeDb.sqlMatching(/UPDATE client_registration_links SET revoked_at = NOW\(\)/)).toHaveLength(1);

    fakeDb.on(/SELECT id, workspace_id, used_at, revoked_at FROM client_registration_links/, [[{ id: 1, workspace_id: 3, used_at: null, revoked_at: "x" }], []]);
    const r2 = await request(app).post("/api/registration-links/1/revoke").set("Authorization", bearer("admin"));
    expect(r2.status).toBe(200);

    fakeDb.on(/SELECT id, workspace_id, used_at, revoked_at FROM client_registration_links/, [[{ id: 1, workspace_id: 3, used_at: "x", revoked_at: null }], []]);
    const r3 = await request(app).post("/api/registration-links/1/revoke").set("Authorization", bearer("admin"));
    expect(r3.status).toBe(409);
  });

  it("enlace de otro workspace => 404", async () => {
    fakeDb.on(/SELECT id, workspace_id, used_at, revoked_at FROM client_registration_links/, [[{ id: 1, workspace_id: 9, used_at: null, revoked_at: null }], []]);
    const res = await request(app).post("/api/registration-links/1/revoke").set("Authorization", bearer("admin"));
    expect(res.status).toBe(404);
  });
});

describe("flujo público: lookup y register", () => {
  it("lookup no consume; register crea cliente PENDIENTE y el segundo uso => 404 con el mismo mensaje", async () => {
    linkStore();
    const token = tokenFromUrl((await createLink()).body.url);
    const ip = nextIp();

    const look = await request(app).post("/api/public/registration-links/lookup").set("X-Forwarded-For", ip).send({ token });
    expect(look.status).toBe(200);
    expect(look.headers["cache-control"]).toContain("no-store");
    expect(look.body).toEqual({
      workspaceName: "WS 3",
      requiredFields: ["fullName", "nit", "password"],
      optionalFields: ["email", "phoneNumber"],
    });
    expect(fakeDb.sqlMatching(/UPDATE client_registration_links\s+SET used_at/)).toHaveLength(0);

    const reg = await request(app).post("/api/public/registration-links/register").set("X-Forwarded-For", ip)
      .send(validRegistration(token));
    expect(reg.status).toBe(201);
    expect(reg.body).toMatchObject({ success: true, pendingApproval: true });
    expect(JSON.stringify(reg.body)).not.toContain(token);
    expect(reg.body).not.toHaveProperty("token");

    const user = fakeDb.sqlMatching(/INSERT INTO users/)[0];
    expect(user.sql).toMatch(/'client', 0\)/); // role client, is_active = 0 SIEMPRE
    expect(user.params[0]).toBe("cliente@example.com");
    expect(user.params[1]).toMatch(/^\$2[aby]\$12\$/); // bcrypt cost 12
    expect(user.params[1]).not.toBe("contraseña-segura");
    expect(user.params[3]).toBe("1234567-K");
    const profile = fakeDb.sqlMatching(/INSERT INTO clients_profiles/)[0];
    expect(profile.params[1]).toBe(3); // workspace del enlace
    const uw = fakeDb.sqlMatching(/INSERT INTO user_workspaces/)[0];
    expect(uw.sql).toContain("'viewer'");
    expect(uw.params[1]).toBe(3);
    expect(fakeDb.sqlMatching(/INSERT INTO client_services/)).toHaveLength(0); // sin auto-asignación
    expect(fakeDb.tx).toContain("commit");

    const again = await request(app).post("/api/public/registration-links/register").set("X-Forwarded-For", ip)
      .send(validRegistration(token, { nit: "7654321" }));
    expect(again.status).toBe(404);
    expect(again.body.message).toBe(NOT_FOUND);
  });

  it("token inexistente, expirado, revocado o con formato inválido => 404 con el mismo texto", async () => {
    const links = linkStore();
    const ip = nextIp();
    const t1 = tokenFromUrl((await createLink()).body.url);
    const t2 = tokenFromUrl((await createLink()).body.url);
    links[0].expired = true;
    links[1].revoked_at = "x";
    const unknown = crypto.randomBytes(32).toString("base64url");
    for (const token of [t1, t2, unknown, "corto", "a".repeat(42) + "!", "' OR 1=1 --".padEnd(43, "x")]) {
      for (const path of ["lookup", "register"]) {
        const body = path === "lookup" ? { token } : validRegistration(token);
        const res = await request(app).post(`/api/public/registration-links/${path}`).set("X-Forwarded-For", ip).send(body);
        expect(res.status).toBe(404);
        expect(res.body).toEqual({ message: NOT_FOUND });
      }
    }
    expect(fakeDb.sqlMatching(/INSERT INTO users/)).toHaveLength(0);
  });

  it("formato inválido no llega a la BD", async () => {
    const res = await request(app).post("/api/public/registration-links/lookup").set("X-Forwarded-For", nextIp())
      .send({ token: "x' UNION SELECT 1 --" });
    expect(res.status).toBe(404);
    expect(fakeDb.sqlMatching(/client_registration_links/)).toHaveLength(0);
  });

  it("esquema estricto: role, workspaceId u otros campos => 400; contraseña de 7; <script> en nombre", async () => {
    const links = linkStore();
    const token = tokenFromUrl((await createLink()).body.url);
    const ip = nextIp();
    const cases = [
      validRegistration(token, { role: "admin" }),
      validRegistration(token, { workspaceId: 1 }),
      validRegistration(token, { isActive: true }),
      validRegistration(token, { password: "1234567" }),
      validRegistration(token, { password: "ñ".repeat(37) }), // 74 bytes > 72
      validRegistration(token, { fullName: "<script>alert(1)</script>" }),
      validRegistration(token, { fullName: "Robert'); DROP TABLE users;--" }),
      validRegistration(token, { nit: "12 34; DROP" }),
      validRegistration(token, { email: "no-es-correo" }),
      validRegistration(token, { phoneNumber: "abc" }),
      validRegistration(token, { fullName: 123 }),
    ];
    for (const body of cases) {
      const res = await request(app).post("/api/public/registration-links/register").set("X-Forwarded-For", nextIp()).send(body);
      expect(res.status).toBe(400);
    }
    const lookupExtra = await request(app).post("/api/public/registration-links/lookup").set("X-Forwarded-For", ip)
      .send({ token, extra: 1 });
    expect(lookupExtra.status).toBe(400);
    expect(fakeDb.sqlMatching(/INSERT INTO users/)).toHaveLength(0);
    expect(links[0].used_at).toBeNull();
  });

  it("cuerpo de 11 kb => 413 (o 400) y no se procesa", async () => {
    const res = await request(app).post("/api/public/registration-links/register").set("X-Forwarded-For", nextIp())
      .set("Content-Type", "application/json")
      .send(JSON.stringify({ token: "a".repeat(43), fullName: "x".repeat(11 * 1024) }));
    expect([400, 413]).toContain(res.status);
    expect(res.status).toBe(413);
    expect(fakeDb.sqlMatching(/INSERT INTO users/)).toHaveLength(0);
  });

  it("NIT duplicado => 400 genérico, sin consumir el enlace", async () => {
    const links = linkStore();
    fakeDb.on(/SELECT id FROM users WHERE nit = \?/, [[{ id: 77 }], []]);
    const token = tokenFromUrl((await createLink()).body.url);
    const res = await request(app).post("/api/public/registration-links/register").set("X-Forwarded-For", nextIp())
      .send(validRegistration(token));
    expect(res.status).toBe(400);
    expect(res.body.message).toBe("No se pudo completar el registro. Revisa tus datos o contacta al despacho.");
    expect(links[0].used_at).toBeNull();
    expect(fakeDb.tx).toContain("rollback");
  });

  it("atomicidad: error en INSERT clients_profiles => rollback, enlace sin usar y sin commit", async () => {
    const links = linkStore();
    fakeDb.on(/INSERT INTO clients_profiles/, () => { throw Object.assign(new Error("fallo forzado"), { code: "ER_FORCED" }); });
    const token = tokenFromUrl((await createLink()).body.url);
    fakeDb.tx = [];
    const res = await request(app).post("/api/public/registration-links/register").set("X-Forwarded-For", nextIp())
      .send(validRegistration(token));
    expect(res.status).toBe(500);
    expect(fakeDb.tx).toContain("begin");
    expect(fakeDb.tx).toContain("rollback");
    expect(fakeDb.tx).not.toContain("commit");
    expect(fakeDb.tx).toContain("release");
    expect(fakeDb.sqlMatching(/UPDATE client_registration_links\s+SET used_at/)).toHaveLength(0);
    expect(links[0].used_at).toBeNull();
  });

  it("el SELECT del enlace en register usa FOR UPDATE y el UPDATE repite la condición de un solo uso", async () => {
    linkStore();
    const token = tokenFromUrl((await createLink()).body.url);
    await request(app).post("/api/public/registration-links/register").set("X-Forwarded-For", nextIp()).send(validRegistration(token));
    const sel = fakeDb.calls.find((c) => /FOR UPDATE/.test(c.sql));
    expect(sel).toBeDefined();
    expect(sel!.params).toEqual([sha(token)]);
    const upd = fakeDb.sqlMatching(/UPDATE client_registration_links\s+SET used_at/)[0];
    expect(upd.sql).toMatch(/used_at IS NULL AND revoked_at IS NULL/);
  });

  it("el token de registro no sirve como Bearer => 401", async () => {
    linkStore();
    const token = tokenFromUrl((await createLink()).body.url);
    for (const path of ["/api/clients/dashboard", "/api/registration-links", "/api/user-management/users"]) {
      const res = await request(app).get(path).set("Authorization", `Bearer ${token}`);
      expect(res.status).toBe(401);
    }
  });
});

describe("rate limit por IP (trust proxy = 1)", () => {
  it("lookup: la solicitud 31 desde la misma IP => 429, aunque cambie la parte falsificable de X-Forwarded-For", async () => {
    linkStore();
    const realIp = "10.99.0.1";
    const token = "a".repeat(43);
    for (let i = 0; i < 30; i++) {
      const res = await request(app).post("/api/public/registration-links/lookup")
        .set("X-Forwarded-For", `203.0.113.${i}, ${realIp}`).send({ token });
      expect(res.status).toBe(404);
    }
    const blocked = await request(app).post("/api/public/registration-links/lookup")
      .set("X-Forwarded-For", `198.51.100.77, ${realIp}`).send({ token });
    expect(blocked.status).toBe(429);
    const other = await request(app).post("/api/public/registration-links/lookup")
      .set("X-Forwarded-For", "10.99.0.2").send({ token });
    expect(other.status).toBe(404);
  });

  it("register: la solicitud 11 desde la misma IP => 429", async () => {
    const realIp = "10.99.0.3";
    for (let i = 0; i < 10; i++) {
      const res = await request(app).post("/api/public/registration-links/register")
        .set("X-Forwarded-For", `192.0.2.${i}, ${realIp}`).send({});
      expect(res.status).toBe(400);
    }
    const blocked = await request(app).post("/api/public/registration-links/register")
      .set("X-Forwarded-For", `192.0.2.200, ${realIp}`).send({});
    expect(blocked.status).toBe(429);
  });
});

describe("authenticateToken consulta el estado real del usuario (F7)", () => {
  it("usuario desactivado con JWT vigente => 401", async () => {
    fakeDb.on(AUTH_USER_SQL, [[{ role: "admin", is_active: 0 }], []]);
    const res = await request(app).get("/api/user-management/users").set("Authorization", bearer("admin"));
    expect(res.status).toBe(401);
  });

  it("usuario inexistente => 401", async () => {
    fakeDb.on(AUTH_USER_SQL, [[], []]);
    const res = await request(app).get("/api/stats").set("Authorization", bearer("admin"));
    expect(res.status).toBe(401);
  });

  it("el rol efectivo es el de la BD: JWT de admin degradado a employee => 403 en ruta de admin", async () => {
    fakeDb.on(AUTH_USER_SQL, [[{ role: "employee", is_active: 1 }], []]);
    const res = await request(app).get("/api/user-management/users").set("Authorization", bearer("admin"));
    expect(res.status).toBe(403);
  });
});

describe("registro sin correo", () => {
  it("users.email (NOT NULL) recibe un marcador .invalid derivado del NIT", async () => {
    linkStore();
    const token = tokenFromUrl((await createLink()).body.url);
    const body: any = validRegistration(token);
    delete body.email;
    body.phoneNumber = "";
    const res = await request(app).post("/api/public/registration-links/register").set("X-Forwarded-For", nextIp()).send(body);
    expect(res.status).toBe(201);
    const user = fakeDb.sqlMatching(/INSERT INTO users/)[0];
    expect(user.params[0]).toBe("cliente-1234567-k@sin-correo.invalid");
    expect(fakeDb.sqlMatching(/INSERT INTO clients_profiles/)[0].params[2]).toBeNull();
  });
});
