-- ============================================
-- Migración 030: Backfill de client_payments (fuente única de ingresos)
-- ============================================
-- Desde este cambio, TODO pago registrado se guarda en client_payments y
-- monthly_invoices.amount_paid es un valor derivado. Antes, PATCH /api/invoices/:id/payments
-- y POST /api/payments/register/:id actualizaban amount_paid sin registrar client_payments,
-- por lo que hay facturas con monto pagado que no aparece como ingreso.
--
-- Regla (por cliente, en orden cronológico de facturas, FIFO):
--   pool cubierto = SUM(client_payments del cliente) - saldo a favor actual (crédito no aplicado)
--   cada factura consume del pool lo que tiene en amount_paid; la parte NO cubierta
--   se inserta como un client_payment histórico (payment_date = fecha de registro del pago
--   o el primer día del mes de la factura).
-- Las filas insertadas llevan notes 'Backfill 030 ...' y reference_number 'INV-<id>'.
-- balance_before/balance_after se registran en 0 (no es posible reconstruirlos).
--
-- Idempotente: tras ejecutarla, el pool cubre todas las facturas y una segunda ejecución no inserta nada.
-- Requiere MariaDB 10.2+ / MySQL 8 (funciones de ventana).
--
-- IMPORTANTE: hacer backup antes de ejecutar (constitución sec. 9) y correr primero
-- server/scripts/diagnose-income-consistency.sql para ver cuántas filas se insertarían.
-- ============================================

INSERT INTO client_payments
  (client_user_id, workspace_id, amount, payment_method, payment_type, notes, reference_number,
   registered_by_user_id, balance_before, balance_after, payment_date)
SELECT
  x.client_user_id,
  x.ws,
  ROUND(x.amount_paid - LEAST(x.amount_paid, GREATEST(0, x.pool - (x.cum - x.amount_paid))), 2) AS uncovered,
  'other',
  'regular',
  CONCAT('Backfill 030: pago histórico de factura #', x.id),
  CONCAT('INV-', x.id),
  x.reg_by,
  0,
  0,
  x.pdate
FROM (
  SELECT
    mi.id,
    mi.client_user_id,
    mi.amount_paid,
    COALESCE(mi.workspace_id, cp.workspace_id, (SELECT MIN(w.id) FROM workspaces w)) AS ws,
    COALESCE(
      mi.payment_registered_by_user_id,
      (SELECT a.id FROM users a WHERE a.role IN ('superadmin', 'admin') ORDER BY (a.role = 'superadmin') DESC, a.id LIMIT 1)
    ) AS reg_by,
    COALESCE(DATE(mi.payment_registered_at), MAKEDATE(mi.invoice_year, 1) + INTERVAL (mi.invoice_month - 1) MONTH) AS pdate,
    SUM(mi.amount_paid) OVER (PARTITION BY mi.client_user_id ORDER BY mi.invoice_year, mi.invoice_month, mi.id) AS cum,
    GREATEST(0, COALESCE(pt.paid_total, 0) - GREATEST(0, COALESCE(cp.account_balance, 0))) AS pool
  FROM monthly_invoices mi
  LEFT JOIN clients_profiles cp ON cp.user_id = mi.client_user_id
  LEFT JOIN (
    SELECT client_user_id, SUM(amount) AS paid_total FROM client_payments GROUP BY client_user_id
  ) pt ON pt.client_user_id = mi.client_user_id
  WHERE mi.amount_paid > 0
) x
WHERE x.amount_paid - LEAST(x.amount_paid, GREATEST(0, x.pool - (x.cum - x.amount_paid))) > 0.005
  AND x.ws IS NOT NULL
  AND x.reg_by IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM client_payments c2
     WHERE c2.reference_number = CONCAT('INV-', x.id) AND c2.notes LIKE 'Backfill 030%'
  );

-- ============================================
-- FIN DE MIGRACIÓN 030
-- ============================================
