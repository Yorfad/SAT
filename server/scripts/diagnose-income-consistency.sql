-- ============================================
-- Diagnóstico: consistencia de ingresos (client_payments vs monthly_invoices.amount_paid)
-- ============================================
-- Solo lectura (SELECT). Ejecutar ANTES de la migración 030 para saber cuántas
-- facturas tienen monto pagado sin client_payments que lo respalde, y DESPUÉS para
-- confirmar que el resultado es 0.
-- ============================================

-- 1) Resumen global
SELECT
  COUNT(*)                                   AS facturas_con_descuadre,
  COUNT(DISTINCT x.client_user_id)           AS clientes_afectados,
  ROUND(COALESCE(SUM(x.uncovered), 0), 2)    AS monto_sin_respaldo
FROM (
  SELECT
    mi.id,
    mi.client_user_id,
    mi.amount_paid - LEAST(mi.amount_paid, GREATEST(0,
      GREATEST(0, COALESCE(pt.paid_total, 0) - GREATEST(0, COALESCE(cp.account_balance, 0)))
      - (SUM(mi.amount_paid) OVER (PARTITION BY mi.client_user_id ORDER BY mi.invoice_year, mi.invoice_month, mi.id) - mi.amount_paid)
    )) AS uncovered
  FROM monthly_invoices mi
  LEFT JOIN clients_profiles cp ON cp.user_id = mi.client_user_id
  LEFT JOIN (SELECT client_user_id, SUM(amount) AS paid_total FROM client_payments GROUP BY client_user_id) pt
         ON pt.client_user_id = mi.client_user_id
  WHERE mi.amount_paid > 0
) x
WHERE x.uncovered > 0.005;

-- 2) Detalle por cliente: total aplicado a facturas vs pagos registrados
SELECT
  u.id AS client_user_id,
  u.full_name,
  ROUND(COALESCE(inv.applied, 0), 2)                                 AS aplicado_en_facturas,
  ROUND(COALESCE(pt.paid_total, 0), 2)                               AS pagos_registrados,
  ROUND(GREATEST(0, COALESCE(cp.account_balance, 0)), 2)             AS saldo_a_favor,
  ROUND(COALESCE(inv.applied, 0) - (COALESCE(pt.paid_total, 0) - GREATEST(0, COALESCE(cp.account_balance, 0))), 2) AS diferencia
FROM users u
LEFT JOIN clients_profiles cp ON cp.user_id = u.id
LEFT JOIN (SELECT client_user_id, SUM(amount_paid) AS applied FROM monthly_invoices GROUP BY client_user_id) inv
       ON inv.client_user_id = u.id
LEFT JOIN (SELECT client_user_id, SUM(amount) AS paid_total FROM client_payments GROUP BY client_user_id) pt
       ON pt.client_user_id = u.id
WHERE u.role = 'client'
HAVING ABS(diferencia) > 0.005
ORDER BY diferencia DESC;
