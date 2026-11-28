/**
 * Fuente única de roles por ruta y de la navegación lateral.
 *
 * Roles del sistema (users.role):
 * - superadmin: nivel más alto (un único usuario). Único con acceso a finanzas. Es superconjunto de admin.
 * - admin:      administrador de su(s) workspace(s).
 * - employee:   operación diaria (clientes asignados, tareas, brigada, cobros).
 * - client:     su propio panel.
 */
export type AppRole = 'superadmin' | 'admin' | 'employee' | 'client';

export const VALID_ROLES: readonly AppRole[] = ['superadmin', 'admin', 'employee', 'client'] as const;

export function isValidRole(role: unknown): role is AppRole {
  return typeof role === 'string' && (VALID_ROLES as readonly string[]).includes(role);
}

/** superadmin satisface cualquier lista que incluya 'admin' (igual que requireRoles del backend). */
export function roleAllowed(role: unknown, allowed: readonly AppRole[]): boolean {
  if (!isValidRole(role)) return false;
  if (allowed.includes(role)) return true;
  return role === 'superadmin' && allowed.includes('admin');
}

export const isSuperadmin = (role: unknown) => role === 'superadmin';
export const isAdminRole = (role: unknown) => role === 'admin' || role === 'superadmin';

const FINANCE: AppRole[] = ['superadmin'];
const ADMIN: AppRole[] = ['admin'];
const STAFF: AppRole[] = ['admin', 'employee'];
const CLIENT: AppRole[] = ['client'];

/** Roles permitidos por ruta (main.tsx los usa en <Protected roles>). */
export const ROUTE_ROLES = {
  // Finanzas (solo superadmin)
  '/admin/dashboard': FINANCE,
  '/admin/finance-consolidated': FINANCE,
  // Gestión financiera: admin y employee solo ven la pestaña operativa "Cobros"
  '/admin/financial': STAFF,
  // Operación diaria
  '/admin/my-clients': STAFF,
  '/admin/tasks': STAFF,
  '/admin/tasks/:taskId': STAFF,
  '/admin/historial': STAFF,
  '/admin/brigade': STAFF,
  // Administración
  '/admin/clients': ADMIN,
  '/admin/clients/:id': ADMIN,
  '/admin/services': ADMIN,
  '/admin/bundles': ADMIN,
  '/admin/invitations': ADMIN,
  '/admin/client-fields': ADMIN,
  '/admin/workspaces': ADMIN,
  '/admin/users': ADMIN,
  '/admin/roles': ADMIN,
  // Cliente
  '/client/dashboard': CLIENT,
} satisfies Record<string, AppRole[]>;

export type RoutePath = keyof typeof ROUTE_ROLES;

export type IconName =
  | 'dashboard' | 'money' | 'globe' | 'users' | 'tasks' | 'history' | 'brigade' | 'clients'
  | 'services' | 'bundles' | 'invitations' | 'fields' | 'workspaces' | 'shield' | 'home';

export interface NavItem {
  to: RoutePath;
  label: string;
  icon: IconName;
  roles: AppRole[];
  /** Roles que no deben ver el enlace aunque roleAllowed sea true (p.ej. superadmin ya lo tiene en Finanzas). */
  hideFor?: AppRole[];
}

export interface NavGroup {
  title?: string;
  items: NavItem[];
}

export interface NavSection {
  id: string;
  title: string;
  roles: AppRole[];
  groups: NavGroup[];
}

export const NAV_SECTIONS: NavSection[] = [
  {
    id: 'admin',
    title: 'Administración',
    roles: ADMIN,
    groups: [
      {
        title: 'Finanzas',
        items: [
          { to: '/admin/dashboard', label: 'Dashboard Financiero', icon: 'dashboard', roles: FINANCE },
          { to: '/admin/financial', label: 'Gestión Financiera', icon: 'money', roles: FINANCE },
          { to: '/admin/finance-consolidated', label: 'Finanzas Consolidadas', icon: 'globe', roles: FINANCE },
        ],
      },
      {
        items: [
          { to: '/admin/clients', label: 'Gestión Clientes', icon: 'clients', roles: ADMIN },
          { to: '/admin/services', label: 'Servicios', icon: 'services', roles: ADMIN },
          { to: '/admin/bundles', label: 'Bundles', icon: 'bundles', roles: ADMIN },
          { to: '/admin/invitations', label: 'Invitaciones', icon: 'invitations', roles: ADMIN },
          { to: '/admin/client-fields', label: 'Campos de Cliente', icon: 'fields', roles: ADMIN },
          { to: '/admin/workspaces', label: 'Workspaces', icon: 'workspaces', roles: ADMIN },
          { to: '/admin/users', label: 'Usuarios', icon: 'users', roles: ADMIN },
          { to: '/admin/roles', label: 'Roles y Permisos', icon: 'shield', roles: ADMIN },
        ],
      },
    ],
  },
  {
    id: 'user',
    title: 'Usuario',
    roles: STAFF,
    groups: [
      {
        items: [
          { to: '/admin/my-clients', label: 'Mis Clientes', icon: 'users', roles: STAFF },
          { to: '/admin/tasks', label: 'Tareas Pendientes', icon: 'tasks', roles: STAFF },
          { to: '/admin/historial', label: 'Historial Tareas', icon: 'history', roles: STAFF },
          { to: '/admin/brigade', label: 'Brigada', icon: 'brigade', roles: STAFF },
          // Registro operativo de cobros (sin totales financieros). superadmin lo tiene en Finanzas.
          { to: '/admin/financial', label: 'Cobros', icon: 'money', roles: STAFF, hideFor: ['superadmin'] },
        ],
      },
    ],
  },
  {
    id: 'client',
    title: 'Usuario',
    roles: CLIENT,
    groups: [{ items: [{ to: '/client/dashboard', label: 'Mi Panel', icon: 'home', roles: CLIENT }] }],
  },
];

export function itemVisibleFor(item: NavItem, role: unknown): boolean {
  if (!roleAllowed(role, item.roles)) return false;
  return !(item.hideFor && isValidRole(role) && item.hideFor.includes(role));
}

/** Navegación filtrada para un rol (secciones y grupos vacíos se omiten). */
export function getVisibleNav(role: unknown): NavSection[] {
  return NAV_SECTIONS.filter((s) => roleAllowed(role, s.roles))
    .map((s) => ({
      ...s,
      groups: s.groups
        .map((g) => ({ ...g, items: g.items.filter((i) => itemVisibleFor(i, role)) }))
        .filter((g) => g.items.length > 0),
    }))
    .filter((s) => s.groups.length > 0);
}

/** Página de inicio según rol (evita redirecciones en bucle a rutas sin permiso). */
export function homePathFor(role: unknown): string {
  if (role === 'superadmin') return '/admin/dashboard';
  if (role === 'admin' || role === 'employee') return '/admin/tasks';
  if (role === 'client') return '/client/dashboard';
  return '/login';
}
