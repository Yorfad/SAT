import { useState, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import api from '../../lib/api';
import { downloadAuthenticatedFile } from '../../hooks/useAuthenticatedFile';

const MONTHS = [
  { value: '', label: 'Todos los meses' },
  { value: '1', label: 'Enero' },
  { value: '2', label: 'Febrero' },
  { value: '3', label: 'Marzo' },
  { value: '4', label: 'Abril' },
  { value: '5', label: 'Mayo' },
  { value: '6', label: 'Junio' },
  { value: '7', label: 'Julio' },
  { value: '8', label: 'Agosto' },
  { value: '9', label: 'Septiembre' },
  { value: '10', label: 'Octubre' },
  { value: '11', label: 'Noviembre' },
  { value: '12', label: 'Diciembre' },
];

export default function HistorialPage() {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [serviceFilter, setServiceFilter] = useState('');
  const [monthFilter, setMonthFilter] = useState('');
  const [yearFilter, setYearFilter] = useState('');

  // Debounce para búsqueda
  const [debouncedSearch, setDebouncedSearch] = useState('');
  useMemo(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(timer);
  }, [search]);

  // Obtener lista de servicios para el dropdown
  const { data: services } = useQuery({
    queryKey: ['services-list'],
    queryFn: async () => {
      const response = await api.get('/services');
      return response.data || [];
    }
  });

  // Query params específicos para traer completadas
  const queryParams = useMemo(() => {
    const params = new URLSearchParams();
    params.set('filter', 'completed');
    if (debouncedSearch) params.set('search', debouncedSearch);
    if (serviceFilter) params.set('serviceId', serviceFilter);
    if (monthFilter) params.set('month', monthFilter);
    if (yearFilter) params.set('year', yearFilter);
    return params.toString();
  }, [debouncedSearch, serviceFilter, monthFilter, yearFilter]);

  // Obtener tareas completadas
  const { data: tasks = [], isLoading, error } = useQuery({
    queryKey: ['completed-tasks-history', queryParams],
    queryFn: async () => {
      const response = await api.get(`/services/checklist/my-tasks?${queryParams}`);
      return response.data || [];
    }
  });

  const formatDate = (dateStr: string) => {
    if (!dateStr) return 'N/A';
    try {
      const d = new Date(dateStr);
      return d.toLocaleDateString('es-GT', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch {
      return dateStr;
    }
  };

  return (
    <div className="p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-100 mb-1">Historial de Tareas</h1>
        <p className="text-slate-400 text-sm">Visualiza y descarga los comprobantes de todas las tareas completadas.</p>
      </div>

      {/* Filtros avanzados */}
      <div className="flex flex-wrap gap-3 bg-slate-800 p-4 rounded-xl border border-slate-700">
        {/* Búsqueda por cliente */}
        <div className="relative">
          <input
            type="text"
            placeholder="Buscar cliente..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-48 px-3 py-2 bg-slate-700 border border-slate-600 rounded-lg text-slate-200 text-sm placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-transparent outline-none"
          />
          {search && (
            <button
              onClick={() => setSearch('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
            >
              ×
            </button>
          )}
        </div>

        {/* Filtro por servicio */}
        <select
          value={serviceFilter}
          onChange={(e) => setServiceFilter(e.target.value)}
          className="px-3 py-2 bg-slate-700 border border-slate-600 rounded-lg text-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-orange-500 outline-none"
        >
          <option value="">Todos los servicios</option>
          {services?.map((s: any) => (
            <option key={s.id} value={s.id}>{s.service_name}</option>
          ))}
        </select>

        {/* Filtro por mes */}
        <select
          value={monthFilter}
          onChange={(e) => setMonthFilter(e.target.value)}
          className="px-3 py-2 bg-slate-700 border border-slate-600 rounded-lg text-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-orange-500 outline-none"
        >
          {MONTHS.map(m => (
            <option key={m.value} value={m.value}>{m.label}</option>
          ))}
        </select>

        {/* Filtro por año */}
        <select
          value={yearFilter}
          onChange={(e) => setYearFilter(e.target.value)}
          className="px-3 py-2 bg-slate-700 border border-slate-600 rounded-lg text-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-orange-500 outline-none"
        >
          <option value="">Todos los años</option>
          <option value="2025">2025</option>
          <option value="2026">2026</option>
          <option value="2027">2027</option>
        </select>

        {(search || serviceFilter || monthFilter || yearFilter) && (
          <button
            onClick={() => {
              setSearch('');
              setServiceFilter('');
              setMonthFilter('');
              setYearFilter('');
            }}
            className="px-3 py-2 bg-slate-600 hover:bg-slate-500 rounded-lg text-slate-300 text-sm transition-colors outline-none"
          >
            Limpiar filtros
          </button>
        )}
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center p-12 text-slate-400">
          <svg className="animate-spin h-8 w-8 text-orange-500 mr-3" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
          </svg>
          Cargando historial...
        </div>
      ) : error ? (
        <div className="text-red-300 bg-red-900/30 border border-red-800 p-4 rounded-xl">
          Error al cargar el historial: {(error as any)?.message || 'Error del servidor'}
        </div>
      ) : tasks.length === 0 ? (
        <div className="bg-slate-800 border border-slate-700 p-12 rounded-xl text-center">
          <p className="text-slate-300 text-lg mb-1">No se encontraron tareas completadas</p>
          <p className="text-slate-500 text-sm">Prueba ajustando los filtros de búsqueda.</p>
        </div>
      ) : (
        <div className="bg-slate-800 border border-slate-700 rounded-xl shadow-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-900/50 border-b border-slate-700">
                <tr>
                  <th className="p-4 text-left text-slate-300 font-medium">Mes/Año</th>
                  <th className="p-4 text-left text-slate-300 font-medium">Cliente</th>
                  <th className="p-4 text-left text-slate-300 font-medium">Tarea</th>
                  <th className="p-4 text-left text-slate-300 font-medium">Completada el</th>
                  <th className="p-4 text-right text-slate-300 font-medium">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-700">
                {tasks.map((t: any) => (
                  <tr key={t.id} className="hover:bg-slate-700/50 transition-colors">
                    <td className="p-4 text-slate-300 font-medium">{t.invoice_month}/{t.invoice_year}</td>
                    <td className="p-4 text-slate-200">{t.client_name}</td>
                    <td className="p-4 text-slate-200 font-medium">{t.task_name}</td>
                    <td className="p-4 text-slate-400">{formatDate(t.completion_date)}</td>
                    <td className="p-4 text-right">
                      <div className="flex items-center justify-end gap-2">
                        {t.file_path ? (
                          <button
                            onClick={() => downloadAuthenticatedFile(t.file_path, t.task_name || 'comprobante')}
                            className="px-3 py-1.5 bg-orange-600/20 hover:bg-orange-600/30 text-orange-400 font-medium rounded-lg text-xs transition-colors"
                          >
                            Descargar Archivo
                          </button>
                        ) : (
                          <span className="text-xs text-slate-500 italic px-3 py-1.5">Sin archivo</span>
                        )}
                        <button
                          onClick={() => navigate(`/admin/tasks/${t.id}`)}
                          className="px-3 py-1.5 bg-slate-700 hover:bg-slate-600 text-slate-300 font-medium rounded-lg text-xs transition-colors"
                        >
                          Ver Detalle
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
