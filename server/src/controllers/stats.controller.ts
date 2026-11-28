import { Request, Response } from "express";
import { isSuperadmin } from "../middleware/rbac";
import { buildWorkspaceFilter } from "../middleware/resolveWorkspace";

/**
 * GET /stats
 * Retorna estadísticas generales del workspace actual
 */
export async function getStats(req: Request, res: Response) {
  try {
    const workspaceId = (req as any).workspaceId;
    const isConsolidated = (req as any).isConsolidatedView;
    const accessibleIds = (req as any).accessibleWorkspaceIds || [];

    // Filtro de workspace con EXISTS (evita duplicar filas cuando un usuario tiene varias membresías).
    // Alcance vacío => 1=0 (nunca sin filtro).
    const wsMembership = buildWorkspaceFilter(!!isConsolidated, workspaceId, accessibleIds, 'uw.workspace_id');
    const workspaceJoin = '';
    const workspaceFilter = `AND EXISTS (SELECT 1 FROM user_workspaces uw WHERE uw.user_id = u.id AND ${wsMembership.clause})`;
    const params: any[] = [...wsMembership.params];
    const wsServices = buildWorkspaceFilter(!!isConsolidated, workspaceId, accessibleIds, 'workspace_id');

    // 1. Total de clientes activos
    const [clientsResult]: any = await req.db!.query(`
      SELECT COUNT(DISTINCT u.id) as total
      FROM users u
      ${workspaceJoin}
      WHERE u.role = 'client' AND u.is_active = 1 ${workspaceFilter}
    `, params);
    const totalClients = clientsResult[0]?.total || 0;

    // 2. Tareas pendientes
    const [pendingResult]: any = await req.db!.query(`
      SELECT COUNT(*) as total
      FROM monthly_service_checklist msc
      JOIN monthly_invoices mi ON mi.id = msc.invoice_id
      JOIN users u ON u.id = mi.client_user_id
      ${workspaceJoin}
      WHERE msc.status <> 'completed'
        AND u.is_active = 1
        ${workspaceFilter}
    `, params);
    const pendingTasks = pendingResult[0]?.total || 0;

    // 3. Tareas completadas este mes
    const currentMonth = new Date().getMonth() + 1;
    const currentYear = new Date().getFullYear();
    const [completedMonthResult]: any = await req.db!.query(`
      SELECT COUNT(*) as total
      FROM monthly_service_checklist msc
      JOIN monthly_invoices mi ON mi.id = msc.invoice_id
      JOIN users u ON u.id = mi.client_user_id
      ${workspaceJoin}
      WHERE msc.status = 'completed'
        AND mi.invoice_year = ?
        AND mi.invoice_month = ?
        AND u.is_active = 1
        ${workspaceFilter}
    `, [currentYear, currentMonth, ...params]);
    const completedThisMonth = completedMonthResult[0]?.total || 0;

    // 4. Total de tareas este mes
    const [totalMonthResult]: any = await req.db!.query(`
      SELECT COUNT(*) as total
      FROM monthly_service_checklist msc
      JOIN monthly_invoices mi ON mi.id = msc.invoice_id
      JOIN users u ON u.id = mi.client_user_id
      ${workspaceJoin}
      WHERE mi.invoice_year = ?
        AND mi.invoice_month = ?
        AND u.is_active = 1
        ${workspaceFilter}
    `, [currentYear, currentMonth, ...params]);
    const totalThisMonth = totalMonthResult[0]?.total || 0;

    // 5. Servicios activos
    const [servicesResult]: any = await req.db!.query(`
      SELECT COUNT(*) as total
      FROM services
      WHERE is_active = TRUE AND (is_global = TRUE OR ${wsServices.clause})
    `, [...wsServices.params]);
    const activeServices = servicesResult[0]?.total || 0;

    // 6. Ingresos del mes: dato financiero, solo para superadmin.
    // Fuente única de verdad: client_payments (montos efectivamente registrados como pagados).
    let revenueThisMonth: number | undefined;
    if (isSuperadmin((req as any).user?.role)) {
      const wsPayments = buildWorkspaceFilter(!!isConsolidated, workspaceId, accessibleIds, 'pay.workspace_id');
      const monthStart = `${currentYear}-${String(currentMonth).padStart(2, '0')}-01`;
      const [revenueResult]: any = await req.db!.query(`
        SELECT COALESCE(SUM(pay.amount), 0) as total
        FROM client_payments pay
        WHERE pay.payment_date >= ? AND pay.payment_date < DATE_ADD(?, INTERVAL 1 MONTH)
          AND ${wsPayments.clause}
      `, [monthStart, monthStart, ...wsPayments.params]);
      revenueThisMonth = parseFloat(revenueResult[0]?.total || 0);
    }

    // 7. Tareas vencidas (pendientes de meses anteriores)
    const [overdueResult]: any = await req.db!.query(`
      SELECT COUNT(*) as total
      FROM monthly_service_checklist msc
      JOIN monthly_invoices mi ON mi.id = msc.invoice_id
      JOIN users u ON u.id = mi.client_user_id
      ${workspaceJoin}
      WHERE msc.status <> 'completed'
        AND (mi.invoice_year < ? OR (mi.invoice_year = ? AND mi.invoice_month < ?))
        AND u.is_active = 1
        ${workspaceFilter}
    `, [currentYear, currentYear, currentMonth, ...params]);
    const overdueTasks = overdueResult[0]?.total || 0;

    // 8. Tareas por servicio (top 5)
    const [tasksByServiceResult]: any = await req.db!.query(`
      SELECT
        s.service_name,
        SUM(CASE WHEN msc.status = 'completed' THEN 1 ELSE 0 END) as completed,
        SUM(CASE WHEN msc.status <> 'completed' THEN 1 ELSE 0 END) as pending,
        COUNT(*) as total
      FROM monthly_service_checklist msc
      JOIN monthly_invoices mi ON mi.id = msc.invoice_id
      JOIN users u ON u.id = mi.client_user_id
      ${workspaceJoin}
      LEFT JOIN services s ON s.id = msc.service_id
      WHERE mi.invoice_year = ?
        AND mi.invoice_month = ?
        AND u.is_active = 1
        ${workspaceFilter}
      GROUP BY s.id, s.service_name
      ORDER BY total DESC
      LIMIT 5
    `, [currentYear, currentMonth, ...params]);

    res.json({
      totalClients,
      pendingTasks,
      completedThisMonth,
      totalThisMonth,
      activeServices,
      ...(revenueThisMonth !== undefined ? { revenueThisMonth } : {}),
      overdueTasks,
      tasksByService: tasksByServiceResult || [],
      period: {
        month: currentMonth,
        year: currentYear
      }
    });

  } catch (error: any) {
    console.error('Error getting stats:', error);
    res.status(500).json({ message: 'Error al obtener estadísticas', error: error.message });
  }
}
