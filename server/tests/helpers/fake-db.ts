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

  reset() {
    this.handlers = [];
    this.calls = [];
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
    if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) return [{ affectedRows: 1, insertId: 1 }, []];
    return [[neutralRow()], []];
  }

  query = async (sql: any, params?: any[]) => this.answer(String(sql), params ?? []);
  execute = async (sql: any, params?: any[]) => this.answer(String(sql), params ?? []);
  getConnection = async () => ({
    query: this.query,
    execute: this.execute,
    beginTransaction: async () => undefined,
    commit: async () => undefined,
    rollback: async () => undefined,
    release: () => undefined,
  });

  /** SQL ejecutados que coinciden con `re`. */
  sqlMatching(re: RegExp): FakeCall[] {
    return this.calls.filter((c) => re.test(c.sql));
  }
}

export const fakeDb = new FakeDb();
