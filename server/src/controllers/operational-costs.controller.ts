import { RequestHandler } from "express";
import { requestScopeFilter } from "../middleware/resolveWorkspace";
import { isSuperadmin } from "../middleware/rbac";

// Ingreso y ganancia de un costo operativo son datos financieros: solo los ve/edita superadmin.
const FINANCIAL_FIELDS = (req: any) =>
  isSuperadmin(req.user?.role) ? "soc.revenue_amount, soc.profit_amount," : "";
const FINANCIAL_FORBIDDEN = "Solo el superadministrador puede registrar o modificar el ingreso de un costo operativo";

// Workspace efectivo de un costo operativo (filas antiguas pueden no tener workspace_id)
const SOC_WS = "COALESCE(soc.workspace_id, cps.workspace_id)";
const SOC_WS_JOIN = "LEFT JOIN clients_profiles cps ON cps.user_id = soc.client_user_id";

/**
 * GET /api/operational-costs
 * Listar costos operativos con filtros
 */
export const listOperationalCosts: RequestHandler = async (req: any, res: any) => {
  const { serviceId, clientId, year, month } = req.query;

  try {
    let query = `
      SELECT
        soc.id,
        soc.service_id,
        s.service_name,
        soc.invoice_id,
        soc.client_user_id,
        u.full_name as client_name,
        soc.cost_amount,
        ${FINANCIAL_FIELDS(req)}
        soc.description,
        soc.cost_date,
        soc.created_at,
        creator.full_name as created_by_name
       FROM service_operational_costs soc
       JOIN services s ON s.id = soc.service_id
       JOIN users u ON u.id = soc.client_user_id
       JOIN users creator ON creator.id = soc.created_by_user_id
       ${SOC_WS_JOIN}
       WHERE 1=1
    `;

    const scope = requestScopeFilter(req, SOC_WS);
    query += ` AND ${scope.clause}`;
    const params: any[] = [...scope.params];

    if (serviceId) {
      query += ` AND soc.service_id = ?`;
      params.push(serviceId);
    }

    if (clientId) {
      query += ` AND soc.client_user_id = ?`;
      params.push(clientId);
    }

    if (year) {
      query += ` AND YEAR(soc.cost_date) = ?`;
      params.push(year);
    }

    if (month) {
      query += ` AND MONTH(soc.cost_date) = ?`;
      params.push(month);
    }

    query += ` ORDER BY soc.cost_date DESC`;

    const [rows] = await req.db.query(query, params);

    res.json(rows);
  } catch (error) {
    console.error('Error listando costos operativos:', error);
    res.status(500).json({ error: 'Error al listar costos operativos' });
  }
};

/**
 * POST /api/operational-costs
 * Registrar un nuevo costo operativo
 */
export const createOperationalCost: RequestHandler = async (req: any, res: any) => {
  const { serviceId, invoiceId, clientUserId, costAmount, revenueAmount, description, costDate } = req.body;
  const createdByUserId = req.user.id;

  if (revenueAmount !== undefined && !isSuperadmin(req.user?.role)) {
    return res.status(400).json({ message: FINANCIAL_FORBIDDEN });
  }

  try {
    // Ingreso: el indicado por superadmin o, por defecto, el precio del servicio para ese cliente
    let revenue = revenueAmount;
    if (revenue === undefined) {
      const [[price]]: any = await req.db.query(
        `SELECT COALESCE(cs.custom_price, s.default_price, 0) AS price
           FROM services s
           LEFT JOIN client_services cs ON cs.service_id = s.id AND cs.client_user_id = ? AND cs.status = 'active'
          WHERE s.id = ?
          LIMIT 1`,
        [clientUserId, serviceId]
      );
      revenue = Number(price?.price || 0);
    }

    // Workspace del costo: el actual o, en vista consolidada, el del cliente
    let workspaceId = req.workspaceId || null;
    if (!workspaceId) {
      const [[profile]]: any = await req.db.query(
        `SELECT workspace_id FROM clients_profiles WHERE user_id = ?`, [clientUserId]
      );
      workspaceId = profile?.workspace_id ?? null;
    }
    const [result]: any = await req.db.query(
      `INSERT INTO service_operational_costs
       (service_id, invoice_id, client_user_id, cost_amount, revenue_amount, description, cost_date, created_by_user_id, workspace_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [serviceId, invoiceId || null, clientUserId, costAmount, revenue, description || null, costDate, createdByUserId, workspaceId]
    );

    res.json({
      success: true,
      costId: result.insertId,
      message: "Costo operativo registrado correctamente"
    });
  } catch (error) {
    console.error('Error creando costo operativo:', error);
    res.status(500).json({ error: 'Error al crear costo operativo' });
  }
};

/**
 * PATCH /api/operational-costs/:id
 * Actualizar un costo operativo existente
 */
export const updateOperationalCost: RequestHandler = async (req: any, res: any) => {
  const { id } = req.params;
  const { costAmount, revenueAmount, description, costDate } = req.body;

  if (revenueAmount !== undefined && !isSuperadmin(req.user?.role)) {
    return res.status(400).json({ message: FINANCIAL_FORBIDDEN });
  }

  try {
    const updates: string[] = [];
    const params: any[] = [];

    if (costAmount !== undefined) {
      updates.push('cost_amount = ?');
      params.push(costAmount);
    }

    if (revenueAmount !== undefined) {
      updates.push('revenue_amount = ?');
      params.push(revenueAmount);
    }

    if (description !== undefined) {
      updates.push('description = ?');
      params.push(description);
    }

    if (costDate !== undefined) {
      updates.push('cost_date = ?');
      params.push(costDate);
    }

    if (updates.length === 0) {
      return res.status(400).json({ error: 'No hay campos para actualizar' });
    }

    const scope = requestScopeFilter(req, SOC_WS);
    params.push(id, ...scope.params);

    const [result]: any = await req.db.query(
      `UPDATE service_operational_costs soc ${SOC_WS_JOIN}
          SET ${updates.map((u) => `soc.${u}`).join(', ')}
        WHERE soc.id = ? AND ${scope.clause}`,
      params
    );
    if (!result || result.affectedRows === 0) {
      return res.status(404).json({ error: 'Costo operativo no encontrado' });
    }

    res.json({ success: true, message: "Costo operativo actualizado correctamente" });
  } catch (error) {
    console.error('Error actualizando costo operativo:', error);
    res.status(500).json({ error: 'Error al actualizar costo operativo' });
  }
};

/**
 * DELETE /api/operational-costs/:id
 * Eliminar un costo operativo
 */
export const deleteOperationalCost: RequestHandler = async (req: any, res: any) => {
  const { id } = req.params;

  try {
    const scope = requestScopeFilter(req, SOC_WS);
    const [result]: any = await req.db.query(
      `DELETE soc FROM service_operational_costs soc ${SOC_WS_JOIN}
        WHERE soc.id = ? AND ${scope.clause}`,
      [id, ...scope.params]
    );
    if (!result || result.affectedRows === 0) {
      return res.status(404).json({ error: 'Costo operativo no encontrado' });
    }

    res.json({ success: true, message: "Costo operativo eliminado correctamente" });
  } catch (error) {
    console.error('Error eliminando costo operativo:', error);
    res.status(500).json({ error: 'Error al eliminar costo operativo' });
  }
};

/**
 * GET /api/operational-costs/summary
 * Obtener resumen de costos operativos
 */
export const getOperationalCostsSummary: RequestHandler = async (req: any, res: any) => {
  const { year, month } = req.query;

  try {
    const scope = requestScopeFilter(req, SOC_WS);
    let whereClause = `WHERE ${scope.clause}`;
    const params: any[] = [...scope.params];

    if (year) {
      whereClause += ` AND YEAR(soc.cost_date) = ?`;
      params.push(year);
    }

    if (month) {
      whereClause += ` AND MONTH(soc.cost_date) = ?`;
      params.push(month);
    }

    // Totales generales
    const [totals]: any = await req.db.query(
      `SELECT
        SUM(cost_amount) as total_costs,
        SUM(revenue_amount) as total_revenue,
        SUM(profit_amount) as total_profit,
        COUNT(*) as total_records
       FROM service_operational_costs soc
       ${SOC_WS_JOIN}
       ${whereClause}`,
      params
    );

    // Resumen por servicio
    const [byService] = await req.db.query(
      `SELECT
        s.id as service_id,
        s.service_name,
        SUM(soc.cost_amount) as total_costs,
        SUM(soc.revenue_amount) as total_revenue,
        SUM(soc.profit_amount) as total_profit,
        COUNT(*) as count
       FROM service_operational_costs soc
       JOIN services s ON s.id = soc.service_id
       ${SOC_WS_JOIN}
       ${whereClause}
       GROUP BY s.id, s.service_name
       ORDER BY total_profit DESC`,
      params
    );

    res.json({
      summary: totals[0],
      byService
    });
  } catch (error) {
    console.error('Error obteniendo resumen de costos operativos:', error);
    res.status(500).json({ error: 'Error al obtener resumen' });
  }
};

/**
 * GET /api/operational-costs/service/:serviceId
 * Obtener costos operativos de un servicio específico
 */
export const getServiceOperationalCosts: RequestHandler = async (req: any, res: any) => {
  const { serviceId } = req.params;
  const { limit = 50 } = req.query;
  const scope = requestScopeFilter(req, SOC_WS);

  try {
    const [rows] = await req.db.query(
      `SELECT
        soc.id,
        soc.client_user_id,
        u.full_name as client_name,
        soc.cost_amount,
        ${FINANCIAL_FIELDS(req)}
        soc.description,
        soc.cost_date,
        creator.full_name as created_by_name
       FROM service_operational_costs soc
       JOIN users u ON u.id = soc.client_user_id
       JOIN users creator ON creator.id = soc.created_by_user_id
       ${SOC_WS_JOIN}
       WHERE soc.service_id = ? AND ${scope.clause}
       ORDER BY soc.cost_date DESC
       LIMIT ?`,
      [serviceId, ...scope.params, parseInt(limit as string)]
    );

    res.json(rows);
  } catch (error) {
    console.error('Error obteniendo costos del servicio:', error);
    res.status(500).json({ error: 'Error al obtener costos' });
  }
};
