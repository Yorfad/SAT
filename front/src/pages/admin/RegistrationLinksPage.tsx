import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "../../lib/api";
import { useWorkspace } from "../../context/WorkspaceContext";

/**
 * Enlaces de registro de clientes (solo admin y superadmin).
 * Cada enlace sirve UNA vez, caduca y puede revocarse. La URL completa (con el token) se muestra
 * solo al crearlo: el servidor guarda únicamente su hash y no puede volver a mostrarla.
 * Los clientes que se registran quedan pendientes de aprobación en "Gestión Clientes".
 */

type LinkStatus = "pending" | "used" | "expired" | "revoked";

type RegistrationLink = {
  id: number;
  workspace_id: number;
  workspace_name: string;
  label: string | null;
  created_at: string;
  expires_at: string;
  used_at: string | null;
  revoked_at: string | null;
  created_by_name: string | null;
  used_by_name: string | null;
  status: LinkStatus;
};

type ExpiresIn = "24h" | "72h" | "7d";

const STATUS_LABEL: Record<LinkStatus, string> = {
  pending: "Pendiente",
  used: "Usado",
  expired: "Vencido",
  revoked: "Revocado",
};

const STATUS_STYLE: Record<LinkStatus, string> = {
  pending: "bg-yellow-900/50 text-yellow-300",
  used: "bg-green-900/50 text-green-300",
  expired: "bg-slate-700 text-slate-300",
  revoked: "bg-red-900/50 text-red-300",
};

/** Mensaje de error de la API (axios) sin usar `any`. */
function apiMessage(e: unknown, fallback: string): string {
  const msg = (e as { response?: { data?: { message?: unknown } } })?.response?.data?.message;
  return typeof msg === "string" ? msg : fallback;
}

const fmt = (v: string | null) => (v ? new Date(v).toLocaleString("es-GT") : "—");

export default function RegistrationLinksPage() {
  const queryClient = useQueryClient();
  const { workspaces, currentWorkspace } = useWorkspace();
  const [workspaceId, setWorkspaceId] = useState<number | "">(currentWorkspace?.id ?? "");
  const [label, setLabel] = useState("");
  const [expiresIn, setExpiresIn] = useState<ExpiresIn>("72h");
  const [created, setCreated] = useState<{ url: string; expiresAt: string | null } | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { data: links = [], isLoading } = useQuery({
    queryKey: ["registration-links"],
    queryFn: async () => (await api.get<RegistrationLink[]>("/registration-links")).data,
  });

  const createMutation = useMutation({
    mutationFn: async () => {
      const body: Record<string, unknown> = { workspaceId: Number(workspaceId), expiresIn };
      if (label.trim()) body.label = label.trim();
      return (await api.post<{ id: number; url: string; expiresAt: string | null }>("/registration-links", body)).data;
    },
    onSuccess: (data) => {
      setCreated({ url: data.url, expiresAt: data.expiresAt });
      setCopied(false);
      setLabel("");
      setError(null);
      queryClient.invalidateQueries({ queryKey: ["registration-links"] });
    },
    onError: (e: unknown) => setError(apiMessage(e, "No se pudo crear el enlace")),
  });

  const revokeMutation = useMutation({
    mutationFn: async (id: number) => api.post(`/registration-links/${id}/revoke`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["registration-links"] }),
    onError: (e: unknown) => alert(apiMessage(e, "No se pudo revocar el enlace")),
  });

  const copy = async () => {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.url);
      setCopied(true);
    } catch {
      setCopied(false);
      alert("No se pudo copiar automáticamente. Selecciona el enlace y cópialo manualmente.");
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Enlaces de registro</h1>
        <p className="text-slate-400 text-sm mt-1">
          Genera un enlace personal para que un cliente se registre. Cada enlace funciona una sola vez,
          caduca y puedes revocarlo. La cuenta creada queda pendiente hasta que la actives en Gestión Clientes.
        </p>
      </div>

      {/* Crear enlace */}
      <div className="bg-slate-900 border border-slate-700 rounded-lg p-4 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div>
            <label htmlFor="rl-ws" className="block text-xs text-slate-400 mb-1">Workspace *</label>
            <select
              id="rl-ws"
              value={workspaceId}
              onChange={(e) => setWorkspaceId(e.target.value ? Number(e.target.value) : "")}
              className="w-full px-3 py-2 bg-slate-800 border border-slate-600 rounded-lg text-white"
            >
              <option value="">Selecciona…</option>
              {workspaces.map((w) => (
                <option key={w.id} value={w.id}>{w.name}</option>
              ))}
            </select>
          </div>
          <div className="md:col-span-2">
            <label htmlFor="rl-label" className="block text-xs text-slate-400 mb-1">Etiqueta (opcional, solo interna)</label>
            <input
              id="rl-label"
              value={label}
              maxLength={100}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="p. ej. Juan Pérez - contador"
              className="w-full px-3 py-2 bg-slate-800 border border-slate-600 rounded-lg text-white placeholder-slate-500"
            />
          </div>
          <div>
            <label htmlFor="rl-exp" className="block text-xs text-slate-400 mb-1">Caduca en</label>
            <select
              id="rl-exp"
              value={expiresIn}
              onChange={(e) => setExpiresIn(e.target.value as ExpiresIn)}
              className="w-full px-3 py-2 bg-slate-800 border border-slate-600 rounded-lg text-white"
            >
              <option value="24h">24 horas</option>
              <option value="72h">72 horas</option>
              <option value="7d">7 días</option>
            </select>
          </div>
        </div>
        {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
        <button
          onClick={() => createMutation.mutate()}
          disabled={!workspaceId || createMutation.isPending}
          className="px-4 py-2 bg-gradient-to-r from-orange-600 to-amber-600 text-white rounded-lg font-medium disabled:opacity-50"
        >
          {createMutation.isPending ? "Generando…" : "Generar enlace"}
        </button>

        {created && (
          <div className="border border-green-700 bg-green-900/20 rounded-lg p-3 space-y-2">
            <p className="text-sm text-green-300 font-medium">
              Enlace creado. Cópialo ahora: por seguridad no se volverá a mostrar.
            </p>
            <div className="flex flex-col md:flex-row gap-2">
              <input
                readOnly
                value={created.url}
                onFocus={(e) => e.currentTarget.select()}
                className="flex-1 px-3 py-2 bg-slate-800 border border-slate-600 rounded-lg text-white text-sm font-mono"
                aria-label="Enlace de registro"
              />
              <button onClick={copy} className="px-3 py-2 bg-slate-700 text-white rounded-lg text-sm hover:bg-slate-600">
                {copied ? "Copiado" : "Copiar"}
              </button>
              <button onClick={() => setCreated(null)} className="px-3 py-2 text-slate-400 text-sm hover:text-white">
                Ocultar
              </button>
            </div>
            <p className="text-xs text-slate-400">Caduca: {fmt(created.expiresAt)}</p>
          </div>
        )}
      </div>

      {/* Listado */}
      <div className="bg-slate-900 border border-slate-700 rounded-lg overflow-x-auto">
        <table className="w-full min-w-[720px]">
          <thead className="bg-slate-800">
            <tr>
              <th className="px-4 py-3 text-left text-xs font-medium text-slate-400 uppercase">Workspace</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-slate-400 uppercase">Etiqueta</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-slate-400 uppercase">Creado</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-slate-400 uppercase">Caduca</th>
              <th className="px-4 py-3 text-center text-xs font-medium text-slate-400 uppercase">Estado</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-slate-400 uppercase">Cliente</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-slate-400 uppercase">Acciones</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-700">
            {links.map((l) => (
              <tr key={l.id}>
                <td className="px-4 py-3 text-sm text-white">{l.workspace_name}</td>
                <td className="px-4 py-3 text-sm text-slate-300">{l.label || "—"}</td>
                <td className="px-4 py-3 text-sm text-slate-400">
                  {fmt(l.created_at)}
                  {l.created_by_name && <span className="block text-xs">por {l.created_by_name}</span>}
                </td>
                <td className="px-4 py-3 text-sm text-slate-400">{fmt(l.expires_at)}</td>
                <td className="px-4 py-3 text-center">
                  <span className={`px-2 py-1 text-xs rounded ${STATUS_STYLE[l.status] || ""}`}>
                    {STATUS_LABEL[l.status] || l.status}
                  </span>
                </td>
                <td className="px-4 py-3 text-sm text-slate-300">{l.used_by_name || "—"}</td>
                <td className="px-4 py-3">
                  {l.status === "pending" && (
                    <button
                      onClick={() => {
                        if (confirm("¿Revocar este enlace? Ya no podrá usarse.")) revokeMutation.mutate(l.id);
                      }}
                      disabled={revokeMutation.isPending}
                      className="text-sm text-red-400 hover:text-red-300 disabled:opacity-50"
                    >
                      Revocar
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!isLoading && links.length === 0 && (
          <div className="p-8 text-center text-slate-400">Aún no hay enlaces de registro</div>
        )}
        {isLoading && <div className="p-8 text-center text-slate-400">Cargando…</div>}
      </div>
    </div>
  );
}
