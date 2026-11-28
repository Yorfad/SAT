/**
 * Pool de BD falso para pruebas de rutas con Supertest (sin MySQL).
 * Las respuestas se definen por expresión regular sobre el SQL; si nada coincide,
 * devuelve una fila "neutra" cuyas propiedades valen 0 (permite que los handlers
 * terminen sin errores) para SELECT, y { affectedRows: 1, insertId: 1 } para escrituras.
 */
export type FakeHandler = {
  match: RegExp;
  result: any[] | ((sql: string, params: any[]) => any[]);
};

export type FakeCall = { sql: string; params: any[] };

/** SQL de authenticateToken (estado real del usuario por petición). */
export const AUTH_USER_SQL = /SELECT u\.role, u\.is_active FROM users u WHERE u\.id = \? LIMIT 1/;

// Roles por id de las pruebas (mismo mapa que helpers/auth.ts USER_IDS)
const DEFAULT_AUTH_ROLES: Record<number, string> = { 1: "superadmin", 2: "admin", 3: "employee", 4: "client" };

function neutralRow(): any {
  return new Proxy(
    {},
    {
      get(_t, key) {
        if (key === "then" || typeof key === "symbol") return undefined;
        if (key === "toJSON") return () => ({});
        return 0;
      },
    }
  );
}

export class FakeDb {
  handlers: FakeHandler[] = [];
  calls: FakeCall[] = [];
  /** Eventos de transacción: begin / commit / rollback / release. */
  tx: string[] = [];

  reset() {
    this.handlers = [];
    this.calls = [];
    this.tx = [];
  }

  on(match: RegExp, result: FakeHandler["result"]) {
    // Los handlers registrados después tienen prioridad
    this.handlers.unshift({ match, result });
    return this;
  }

  private answer(sql: string, params: any[] = []): any[] {
    const flat = Array.isArray(params) ? params : [];
    this.calls.push({ sql, params: flat });
    for (const h of this.handlers) {
      if (h.match.test(sql)) {
        return typeof h.result === "function" ? h.result(sql, flat) : h.result;
      }
    }
    // authenticateToken: por defecto el usuario existe, está activo y tiene el rol de su id de prueba
    if (AUTH_USER_SQL.test(sql)) {
      const role = DEFAULT_AUTH_ROLES[Number(flat[0])] ?? "client";
      return [[{ role, is_active: 1 }], []];
    }
    if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) return [{ affectedRows: 1, insertId: 1 }, []];
    return [[neutralRow()], []];
  }

  query = async (sql: any, params?: any[]) => this.answer(String(sql), params ?? []);
  execute = async (sql: any, params?: any[]) => this.answer(String(sql), params ?? []);
  getConnection = async () => ({
    query: this.query,
    execute: this.execute,
    beginTransaction: async () => { this.tx.push("begin"); },
    commit: async () => { this.tx.push("commit"); },
    rollback: async () => { this.tx.push("rollback"); },
    release: () => { this.tx.push("release"); },
  });

  /** SQL ejecutados que coinciden con `re`. */
  sqlMatching(re: RegExp): FakeCall[] {
    return this.calls.filter((c) => re.test(c.sql));
  }
}

export const fakeDb = new FakeDb();
