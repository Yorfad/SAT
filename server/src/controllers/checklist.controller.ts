import { Request, Response } from "express";
import { requestScopeFilter } from "../middleware/resolveWorkspace";

// Workspace efectivo de una factura (filas antiguas pueden no tener workspace_id)
const INVOICE_WS = "COALESCE(mi.workspace_id, cp.workspace_id)";

/** Factura dentro del alcance del request (workspace actual o consolidado). Filas sin workspace: visibles. */
async function findInvoiceInScope(req: Request, invoiceId: string | number) {
  const scope = requestScopeFilter(req, INVOICE_WS);
  const [rows]: any = await req.db!.query(
    `SELECT mi.id, mi.client_user_id
       FROM monthly_invoices mi
       LEFT JOIN clients_profiles cp ON cp.user_id = mi.client_user_id
      WHERE mi.id = ? AND (${scope.clause} OR ${INVOICE_WS} IS NULL)
      LIMIT 1`,
    [invoiceId, ...scope.params]
  );
  return rows && rows.length > 0 ? rows[0] : null;
}

export async function createDefaultChecklist(req: Request, res: Response) {
const { invoiceId } = req.params;
const cli: any = await findInvoiceInScope(req, invoiceId);
if (!cli) return res.status(404).json({ message: "Factura no encontrada" });


const [svc]: any = await req.db!.query(
`SELECT s.service_name FROM client_services cs JOIN services s ON s.id=cs.service_id WHERE cs.client_user_id=? AND cs.status='active'`,
[cli.client_user_id]
);
const baseTasks = new Set<string>(["Factura del mes"]);
for (const r of svc) {
if (/iva/i.test(r.service_name)) baseTasks.add("Declaración de IVA");
if (/libro/i.test(r.service_name)) baseTasks.add("Libros al día");
}
for (const t of baseTasks) {
await req.db!.query(`INSERT INTO monthly_service_checklist (invoice_id, task_name) VALUES (?,?)`, [invoiceId, t]);
}
res.json({ created: baseTasks.size });
}


export async function markChecklistTask(req: Request, res: Response) {
const { taskId } = req.params;
const [rows]: any = await req.db!.query(`SELECT invoice_id FROM monthly_service_checklist WHERE id = ? LIMIT 1`, [taskId]);
const task = rows && rows[0];
if (!task || !(await findInvoiceInScope(req, task.invoice_id))) {
  return res.status(404).json({ message: "Tarea no encontrada" });
}
await req.db!.query(
`UPDATE monthly_service_checklist SET status='completed', completed_by_user_id=?, completion_date=NOW() WHERE id=?`,
[(req as any).user.sub, taskId]
);
res.json({ ok: true });
}
