import { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import type { ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../lib/api';
import type { Workspace } from '../types/workspace.types';

export type { Workspace };

export const CONSOLIDATED_WORKSPACE = 'all';

const WS_PREF_VERSION_KEY = 'workspacePrefVersion';
const WS_PREF_VERSION = '2';

/** Rol del usuario en sesión (AuthContext lo guarda en localStorage 'user'). */
function currentUserRole(): string | null {
  try {
    const raw = localStorage.getItem('user');
    return raw ? (JSON.parse(raw)?.role ?? null) : null;
  } catch {
    return null;
  }
}

interface WorkspaceContextType {
  workspaces: Workspace[];
  currentWorkspace: Workspace | null;
  isConsolidatedView: boolean;
  isLoading: boolean;
  switchWorkspace: (workspace: Workspace | null) => void;
  setConsolidatedView: (consolidated: boolean) => void;
  refetchWorkspaces: () => void;
  getCurrentWorkspaceSlug: () => string;
}

const WorkspaceContext = createContext<WorkspaceContextType | undefined>(undefined);

interface WorkspaceProviderProps {
  children: ReactNode;
}

export function WorkspaceProvider({ children }: WorkspaceProviderProps) {
  const queryClient = useQueryClient();
  const [currentWorkspace, setCurrentWorkspace] = useState<Workspace | null>(null);
  const [isConsolidatedView, setIsConsolidatedView] = useState(false);
  const [isInitialized, setIsInitialized] = useState(false);
  // Último workspace concreto seleccionado (para volver al salir de la vista consolidada)
  const lastWorkspaceRef = useRef<Workspace | null>(null);

  useEffect(() => {
    if (currentWorkspace) lastWorkspaceRef.current = currentWorkspace;
  }, [currentWorkspace]);

  // Obtener workspaces del usuario
  const { data: workspaces = [], isLoading, refetch } = useQuery({
    queryKey: ['my-workspaces'],
    queryFn: async () => {
      const token = localStorage.getItem('token');
      if (!token) return [];

      try {
        const { data } = await api.get<Workspace[]>('/workspaces/my');
        return data;
      } catch (error) {
        console.error('Error fetching workspaces:', error);
        return [];
      }
    },
    staleTime: 5 * 60 * 1000, // 5 minutos
    enabled: !!localStorage.getItem('token'),
  });

  // Cargar workspace guardado o usar el primario.
  // superadmin (acceso a todos los workspaces) arranca en vista consolidada si no eligió nada,
  // y una única vez tras esta versión (antes quedaba fijo en "General", que no tiene clientes).
  useEffect(() => {
    if (workspaces.length > 0 && !isInitialized) {
      if (currentUserRole() === 'superadmin' && localStorage.getItem(WS_PREF_VERSION_KEY) !== WS_PREF_VERSION) {
        localStorage.setItem(WS_PREF_VERSION_KEY, WS_PREF_VERSION);
        localStorage.setItem('consolidatedView', 'true');
        localStorage.removeItem('currentWorkspace');
      }
      const savedWorkspaceSlug = localStorage.getItem('currentWorkspace');
      const savedConsolidated = localStorage.getItem('consolidatedView') === 'true';

      if (savedConsolidated) {
        setIsConsolidatedView(true);
        setCurrentWorkspace(null);
      } else if (savedWorkspaceSlug && savedWorkspaceSlug !== CONSOLIDATED_WORKSPACE) {
        const saved = workspaces.find(w => w.slug === savedWorkspaceSlug);
        if (saved) {
          setCurrentWorkspace(saved);
        } else {
          // Si el workspace guardado no existe, usar el primario
          const primary = workspaces.find(w => w.is_primary) || workspaces[0];
          if (primary) {
            setCurrentWorkspace(primary);
            localStorage.setItem('currentWorkspace', primary.slug);
          }
        }
      } else if (currentUserRole() === 'superadmin') {
        // superadmin sin preferencia guardada: vista consolidada (todos los workspaces)
        setIsConsolidatedView(true);
        setCurrentWorkspace(null);
        localStorage.setItem('consolidatedView', 'true');
      } else {
        // Usar workspace primario por defecto
        const primary = workspaces.find(w => w.is_primary) || workspaces[0];
        if (primary) {
          setCurrentWorkspace(primary);
          localStorage.setItem('currentWorkspace', primary.slug);
        }
      }
      setIsInitialized(true);
    }
  }, [workspaces, isInitialized]);

  const switchWorkspace = useCallback((workspace: Workspace | null) => {
    setCurrentWorkspace(workspace);
    setIsConsolidatedView(false);

    if (workspace) {
      localStorage.setItem('currentWorkspace', workspace.slug);
      localStorage.removeItem('consolidatedView');
    }

    // Invalidar TODAS las queries dependientes del workspace (antes era una lista fija incompleta)
    queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'my-workspaces' });
  }, [queryClient]);

  const handleSetConsolidatedView = useCallback((consolidated: boolean) => {
    setIsConsolidatedView(consolidated);
    if (consolidated) {
      setCurrentWorkspace(null);
      localStorage.setItem('consolidatedView', 'true');
      localStorage.removeItem('currentWorkspace');
    } else {
      // Al desactivar vista consolidada, limpiar el flag y volver al último workspace (o al primario)
      localStorage.removeItem('consolidatedView');
      const fallback = lastWorkspaceRef.current
        || workspaces.find(w => w.is_primary)
        || workspaces[0]
        || null;
      if (fallback) {
        setCurrentWorkspace(fallback);
        localStorage.setItem('currentWorkspace', fallback.slug);
      }
    }

    // Invalidar TODAS las queries dependientes del workspace
    queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'my-workspaces' });
  }, [queryClient, workspaces]);

  const getCurrentWorkspaceSlug = useCallback(() => {
    if (isConsolidatedView) return CONSOLIDATED_WORKSPACE;
    return currentWorkspace?.slug || '';
  }, [isConsolidatedView, currentWorkspace]);

  return (
    <WorkspaceContext.Provider value={{
      workspaces,
      currentWorkspace,
      isConsolidatedView,
      isLoading,
      switchWorkspace,
      setConsolidatedView: handleSetConsolidatedView,
      refetchWorkspaces: refetch,
      getCurrentWorkspaceSlug,
    }}>
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace() {
  const context = useContext(WorkspaceContext);
  if (context === undefined) {
    throw new Error('useWorkspace must be used within a WorkspaceProvider');
  }
  return context;
}

// Hook para obtener el slug actual del workspace (útil para llamadas API)
export function useCurrentWorkspaceSlug(): string {
  const { getCurrentWorkspaceSlug } = useWorkspace();
  return getCurrentWorkspaceSlug();
}
