import React from 'react';
import ReactDOM from 'react-dom/client';
import { createBrowserRouter, RouterProvider, Navigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ReactQueryDevtools } from '@tanstack/react-query-devtools';

import AppLayout from './ui/AppLayout';
import Protected from './ui/Protected';
import BoardPage from './pages/admin/BoardPage';
import LoginPage from './pages/auth/LoginPage';
import ClientLoginPage from './pages/auth/ClientLoginPage';
import ClientRegisterPage from './pages/auth/ClientRegisterPage';
import ForgotPasswordPage from './pages/auth/ForgotPasswordPage';
import ResetPasswordPage from './pages/auth/ResetPasswordPage';
import ClientsPage from './pages/admin/ClientsPage';
import TasksPage from './pages/admin/TasksPage';
import TaskDetailPage from './pages/admin/TaskDetailPage';
import MyClientsPage from './pages/admin/MyClientsPage';
import ClientDetail from './pages/admin/ClientDetail';
import HistorialPage from './pages/admin/HistorialPage';
import ServicesPage from './pages/admin/ServicesPage';
import BundlesPage from './pages/admin/BundlesPage';
import ClientDashboard from './pages/client/ClientDashboard';
import AdminDashboard from './pages/admin/AdminDashboard';
import FinancialManagementPage from './pages/admin/FinancialManagementPage';
import WorkspacesPage from './pages/admin/WorkspacesPage';
import InvitationsPage from './pages/admin/InvitationsPage';
import ClientFieldsPage from './pages/admin/ClientFieldsPage';
import UsersPage from './pages/admin/UsersPage';
import RolesPage from './pages/admin/RolesPage';
import ConsolidatedFinancePage from './pages/admin/ConsolidatedFinancePage';
import { ROUTE_ROLES, homePathFor } from './config/navigation';

import { AuthProvider, useAuth } from './context/AuthContext';
import { WorkspaceProvider } from './context/WorkspaceContext';
import './index.css';

// Redirección inteligente según rol
function IndexRedirect() {
  const { user } = useAuth();
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  // superadmin -> dashboard financiero; admin/employee -> tareas; client -> su panel
  return <Navigate to={homePathFor(user.role)} replace />;
}

const router = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  { path: '/client/login', element: <ClientLoginPage /> },
  { path: '/client/register', element: <ClientRegisterPage /> },
  // Páginas de recuperación de contraseña (públicas)
  { path: '/forgot-password', element: <ForgotPasswordPage /> },
  { path: '/reset-password', element: <ResetPasswordPage /> },
  {
    path: '/',
    element: (
      <Protected>
        <AppLayout />
      </Protected>
    ),
    children: [
      { index: true, element: <IndexRedirect /> },

      // Empleado/Admin
      {
        path: 'admin/dashboard',
        element: (
          <Protected roles={ROUTE_ROLES['/admin/dashboard']}>
            <AdminDashboard />
          </Protected>
        ),
      },
      {
        path: 'admin/financial',
        element: (
          <Protected roles={ROUTE_ROLES['/admin/financial']}>
            <FinancialManagementPage />
          </Protected>
        ),
      },
      {
        path: 'admin/my-clients',
        element: (
          <Protected roles={ROUTE_ROLES['/admin/my-clients']}>
            <MyClientsPage />
          </Protected>
        ),
      },
      {
        path: 'admin/tasks',
        element: (
          <Protected roles={ROUTE_ROLES['/admin/tasks']}>
            <TasksPage />
          </Protected>
        ),
      },
      {
        path: 'admin/tasks/:taskId',
        element: (
          <Protected roles={ROUTE_ROLES['/admin/tasks/:taskId']}>
            <TaskDetailPage />
          </Protected>
        ),
      },
      {
        path: 'admin/historial',
        element: (
          <Protected roles={ROUTE_ROLES['/admin/historial']}>
            <HistorialPage />
          </Protected>
        ),
      },
      {
        path: 'admin/clients',
        element: (
          <Protected roles={ROUTE_ROLES['/admin/clients']}>
            <ClientsPage />
          </Protected>
        ),
      },
      {
        path: 'admin/clients/:id',
        element: (
          <Protected roles={ROUTE_ROLES['/admin/clients/:id']}>
            <ClientDetail />
          </Protected>
        ),
      },
      {
        path: 'admin/services',
        element: (
          <Protected roles={ROUTE_ROLES['/admin/services']}>
            <ServicesPage />
          </Protected>
        ),
      },
      {
        path: 'admin/bundles',
        element: (
          <Protected roles={ROUTE_ROLES['/admin/bundles']}>
            <BundlesPage />
          </Protected>
        ),
      },
      {
        path: 'admin/workspaces',
        element: (
          <Protected roles={ROUTE_ROLES['/admin/workspaces']}>
            <WorkspacesPage />
          </Protected>
        ),
      },
      {
        path: 'admin/invitations',
        element: (
          <Protected roles={ROUTE_ROLES['/admin/invitations']}>
            <InvitationsPage />
          </Protected>
        ),
      },
      {
        path: 'admin/client-fields',
        element: (
          <Protected roles={ROUTE_ROLES['/admin/client-fields']}>
            <ClientFieldsPage />
          </Protected>
        ),
      },
      {
        path: 'admin/users',
        element: (
          <Protected roles={ROUTE_ROLES['/admin/users']}>
            <UsersPage />
          </Protected>
        ),
      },
      {
        path: 'admin/roles',
        element: (
          <Protected roles={ROUTE_ROLES['/admin/roles']}>
            <RolesPage />
          </Protected>
        ),
      },

      {
        path: 'client/dashboard',
        element: (
          <Protected roles={ROUTE_ROLES['/client/dashboard']}>
            <ClientDashboard />
          </Protected>
        ),
      },

      {
        path: 'admin/finance-consolidated',
        element: (
          <Protected roles={ROUTE_ROLES['/admin/finance-consolidated']}>
            <ConsolidatedFinancePage />
          </Protected>
        ),
      },
      {
        path: 'admin/brigade',
        element: (
          <Protected roles={ROUTE_ROLES['/admin/brigade']}>
            <BoardPage />
          </Protected>
        ),
      },
    ],
  },
]);

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <WorkspaceProvider>
          <RouterProvider router={router} />
        </WorkspaceProvider>
      </AuthProvider>
      {import.meta.env.DEV && <ReactQueryDevtools initialIsOpen={false} />}
    </QueryClientProvider>
  </React.StrictMode>
);
