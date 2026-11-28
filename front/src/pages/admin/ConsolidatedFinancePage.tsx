import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ResponsiveContainer, ComposedChart, Bar, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend,
} from "recharts";
import api from "../../lib/api";
import { money } from "../../utils/format";

/** Respuesta de GET /api/finance/consolidated (solo superadmin). */
export type ConsolidatedFinance = {
  range: { from: string; to: string };
  workspaces: { id: number; name: string; slug: string; color: string | null }[];
  totals: {
    ingresos: number; ingresosExternos: number; gastosUnicos: number; gastosRecurrentes: number;
    costosOperativos: number; gananciaNeta: number; saldosClientes: number; porCobrar: number;
  };
  byWorkspace: {
    workspace_id: number; name: string; color: string | null; ingresos: number; ingresosExternos: number;
    gastos: number; costosOperativos: number; gananciaNeta: number; saldosClientes: number; porCobrar: number;
  }[];
  shared: { gastos: number; gananciaNeta: number };
  unassigned: {
    ingresosExternos: number; gastos: number; costosOperativos: number;
    saldosClientes: number; porCobrar: number; gananciaNeta: number;
  };
  monthly: { year: number; month: number; ingresos: number; ingresosExternos: number; gastos: number; costosOperativos: number; gananciaNeta: number }[];
};

const MONTHS = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];

function ymOf(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function defaultRange() {
  const now = new Date();
  return { from: ymOf(new Date(now.getFullYear(), now.getMonth() - 11, 1)), to: ymOf(now) };
}

function monthsBetween(from: string, to: string) {
  const [fy, fm] = from.split("-").map(Number);
  const [ty, tm] = to.split("-").map(Number);
  return ty * 12 + tm - (fy * 12 + fm) + 1;
}

export default function ConsolidatedFinancePage() {
  const initial = defaultRange();
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);

  const span = from && to ? monthsBetween(from, to) : 0;
  const rangeError = !from || !to
    ? "Selecciona ambos meses"
    : span < 1
      ? "El mes inicial debe ser anterior o igual al final"
      : span > 24
        ? "El rango máximo es de 24 meses"
        : null;

  // No depende del workspace activo: agrega todos los workspaces del sistema
  const { data, isLoading, isError } = useQuery({
    queryKey: ["finance-consolidated", from, to],
    queryFn: async () => (await api.get<ConsolidatedFinance>(`/finance/consolidated?from=${from}&to=${to}`)).data,
    enabled: !rangeError,
  });

  const t = data?.totals;
  const gastos = t ? t.gastosUnicos + t.gastosRecurrentes : 0;
  const chartData = (data?.monthly ?? []).map((m) => ({
    name: `${MONTHS[m.month - 1]} ${String(m.year).slice(2)}`,
    Ingresos: m.ingresos + m.ingresosExternos,
    Gastos: m.gastos + m.costosOperativos,
    "Ganancia neta": m.gananciaNeta,
  }));

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-white">Finanzas Consolidadas</h1>
          <p className="text-sm text-slate-400 mt-1">
            Todos los workspaces activos del sistema · ingresos = pagos registrados
          </p>
        </div>
        <div className="flex items-end gap-3 flex-wrap">
          <label className="text-sm text-slate-300 flex flex-col gap-1">
            Desde
            <input
              type="month" value={from} onChange={(e) => setFrom(e.target.value)}
              className="px-3 py-2 bg-slate-900 border border-slate-600 rounded-lg text-white text-sm"
              aria-label="Mes inicial"
            />
          </label>
          <label className="text-sm text-slate-300 flex flex-col gap-1">
            Hasta
            <input
              type="month" value={to} onChange={(e) => setTo(e.target.value)}
              className="px-3 py-2 bg-slate-900 border border-slate-600 rounded-lg text-white text-sm"
              aria-label="Mes final"
            />
          </label>
          <button
            onClick={() => { const r = defaultRange(); setFrom(r.from); setTo(r.to); }}
            className="px-3 py-2 bg-slate-700 hover:bg-slate-600 text-white text-sm rounded-lg"
          >
            Últimos 12 meses
          </button>
        </div>
      </div>

      {rangeError && <p className="text-sm text-amber-400">{rangeError}</p>}
      {isLoading && !rangeError && <p className="text-slate-400">Cargando…</p>}
      {isError && <p className="text-red-400">No se pudieron cargar las finanzas consolidadas.</p>}

      {data && t && (
        <>
          {/* KPIs */}
          <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-4">
            <Kpi label="Ingresos" value={t.ingresos} tone="green" />
            <Kpi label="Ingresos externos" value={t.ingresosExternos} tone="green" />
            <Kpi label="Gastos" value={gastos} tone="red" />
            <Kpi label="Costos operativos" value={t.costosOperativos} tone="red" />
            <Kpi label="Ganancia neta" value={t.gananciaNeta} tone={t.gananciaNeta >= 0 ? "green" : "red"} strong />
            <Kpi label="Por cobrar" value={t.porCobrar} tone="amber" />
            <Kpi label="Saldos a favor" value={t.saldosClientes} tone="blue" />
          </div>

          {/* Tabla por workspace */}
          <div className="bg-slate-900 border border-slate-700 rounded-xl shadow-lg overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="text-slate-400 border-b border-slate-700">
                <tr>
                  {["Workspace", "Ingresos", "Ing. externos", "Gastos", "Costos op.", "Ganancia neta", "Por cobrar", "Saldos a favor"].map((h) => (
                    <th key={h} className="px-4 py-3 text-left font-medium whitespace-nowrap">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="text-slate-200">
                {data.byWorkspace.map((w) => (
                  <tr key={w.workspace_id} className="border-b border-slate-800">
                    <td className="px-4 py-2 whitespace-nowrap">
                      <span className="inline-block w-2.5 h-2.5 rounded-full mr-2" style={{ backgroundColor: w.color ?? "#64748b" }} />
                      {w.name}
                    </td>
                    <Cell v={w.ingresos} /><Cell v={w.ingresosExternos} /><Cell v={w.gastos} /><Cell v={w.costosOperativos} />
                    <Cell v={w.gananciaNeta} signed /><Cell v={w.porCobrar} /><Cell v={w.saldosClientes} />
                  </tr>
                ))}
                <tr className="border-b border-slate-800 text-slate-300">
                  <td className="px-4 py-2 italic">Compartidos</td>
                  <Cell v={0} /><Cell v={0} /><Cell v={data.shared.gastos} /><Cell v={0} />
                  <Cell v={data.shared.gananciaNeta} signed /><Cell v={0} /><Cell v={0} />
                </tr>
                <tr className="border-b border-slate-800 text-slate-300">
                  <td className="px-4 py-2 italic">Sin workspace</td>
                  <Cell v={0} /><Cell v={data.unassigned.ingresosExternos} /><Cell v={data.unassigned.gastos} />
                  <Cell v={data.unassigned.costosOperativos} /><Cell v={data.unassigned.gananciaNeta} signed />
                  <Cell v={data.unassigned.porCobrar} /><Cell v={data.unassigned.saldosClientes} />
                </tr>
              </tbody>
              <tfoot className="font-semibold text-white">
                <tr>
                  <td className="px-4 py-3">Total</td>
                  <Cell v={t.ingresos} /><Cell v={t.ingresosExternos} /><Cell v={gastos} /><Cell v={t.costosOperativos} />
                  <Cell v={t.gananciaNeta} signed /><Cell v={t.porCobrar} /><Cell v={t.saldosClientes} />
                </tr>
              </tfoot>
            </table>
            {data.byWorkspace.length === 0 && (
              <p className="px-4 py-3 text-slate-400 text-sm">No hay workspaces activos.</p>
            )}
          </div>

          {/* Gráfico mensual */}
          <div className="bg-slate-900 border border-slate-700 rounded-xl shadow-lg p-4">
            <h3 className="text-lg font-semibold text-white mb-4">Evolución mensual</h3>
            <div className="h-80" data-testid="consolidated-chart">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
                  <XAxis dataKey="name" stroke="#94a3b8" fontSize={12} />
                  <YAxis stroke="#94a3b8" fontSize={12} />
                  <Tooltip
                    formatter={(v) => money(Number(v))}
                    contentStyle={{ backgroundColor: "#0f172a", border: "1px solid #334155", color: "#fff" }}
                  />
                  <Legend />
                  <Bar dataKey="Ingresos" fill="#10b981" />
                  <Bar dataKey="Gastos" fill="#ef4444" />
                  <Line type="monotone" dataKey="Ganancia neta" stroke="#f59e0b" strokeWidth={2} dot={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            <p className="text-xs text-slate-500 mt-2">
              Saldos a favor y por cobrar son una foto al día de hoy. Gastos compartidos se cuentan una sola vez.
            </p>
          </div>
        </>
      )}
    </div>
  );
}

function Kpi({ label, value, tone, strong }: { label: string; value: number; tone: "green" | "red" | "amber" | "blue"; strong?: boolean }) {
  const color = { green: "text-emerald-400", red: "text-red-400", amber: "text-amber-400", blue: "text-blue-400" }[tone];
  return (
    <div className={`bg-slate-900 border rounded-xl p-4 ${strong ? "border-amber-600" : "border-slate-700"}`}>
      <p className="text-xs text-slate-400">{label}</p>
      <p className={`text-lg font-bold ${color}`}>{money(value)}</p>
    </div>
  );
}

function Cell({ v, signed }: { v: number; signed?: boolean }) {
  const color = signed ? (v >= 0 ? "text-emerald-400" : "text-red-400") : "";
  return <td className={`px-4 py-2 text-right whitespace-nowrap ${color}`}>{money(v)}</td>;
}
