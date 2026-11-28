import { describe, it, expect } from "vitest";
import { recordInvoicePayment, withTransaction } from "../../src/controllers/invoice.controller";
import { FakeDb } from "../helpers/fake-db";

function dbWithInvoice(inv: any) {
  const db = new FakeDb();
  db.on(/FROM monthly_invoices mi[\s\S]*FOR UPDATE/, [[inv], []]);
  return db;
}

describe("fuente única de ingresos: recordInvoicePayment", () => {
  it("registra la diferencia en client_payments y deriva amount_paid/balance/status", async () => {
    const db = dbWithInvoice({ id: 10, total_due: 300, amount_paid: 100, client_user_id: 4, workspace_id: 2, account_balance: 0 });
    const r = await withTransaction(db, (conn) => recordInvoicePayment(conn, { invoiceId: 10, newAmountPaid: 300, userId: 1 }));
    expect(r).toMatchObject({ found: true, delta: 200 });

    const ins = db.sqlMatching(/INSERT INTO client_payments/);
    expect(ins).toHaveLength(1);
    expect(ins[0].params[0]).toBe(4); // cliente
    expect(ins[0].params[1]).toBe(2); // workspace de la factura
    expect(ins[0].params[2]).toBe(200); // solo la diferencia

    const upd = db.sqlMatching(/UPDATE monthly_invoices/);
    expect(upd[0].params.slice(0, 3)).toEqual([300, 0, "paid"]);
  });

  it("corrección a la baja => client_payment negativo (ambos valores siguen siendo uno solo)", async () => {
    const db = dbWithInvoice({ id: 11, total_due: 300, amount_paid: 300, client_user_id: 4, workspace_id: null, profile_workspace_id: 5 });
    const r = await recordInvoicePayment(db, { invoiceId: 11, newAmountPaid: 250, userId: 1 });
    expect(r.delta).toBe(-50);
    const ins = db.sqlMatching(/INSERT INTO client_payments/);
    expect(ins[0].params[1]).toBe(5); // workspace del perfil del cliente
    expect(ins[0].params[2]).toBe(-50);
    expect(db.sqlMatching(/UPDATE monthly_invoices/)[0].params[2]).toBe("partial");
  });

  it("sin cambio de monto no inserta pago", async () => {
    const db = dbWithInvoice({ id: 12, total_due: 300, amount_paid: 300, client_user_id: 4, workspace_id: 1 });
    await recordInvoicePayment(db, { invoiceId: 12, newAmountPaid: 300, userId: 1, paymentStatus: "paid" });
    expect(db.sqlMatching(/INSERT INTO client_payments/)).toHaveLength(0);
  });

  it("factura inexistente => found=false y no escribe", async () => {
    const db = new FakeDb();
    db.on(/FOR UPDATE/, [[], []]);
    const r = await recordInvoicePayment(db, { invoiceId: 999, newAmountPaid: 1, userId: 1 });
    expect(r.found).toBe(false);
    expect(db.sqlMatching(/^\s*(INSERT|UPDATE)/)).toHaveLength(0);
  });
});
