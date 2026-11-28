import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { AppRole } from '../config/navigation'

const authState: { role: AppRole } = { role: 'admin' }

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 1, full_name: 'Test', email: 'test@local', role: authState.role },
    logout: vi.fn(),
  }),
}))
vi.mock('../hooks/useSettings', () => ({ useSettings: () => ({ data: { display_name: 'SAT' } }) }))
vi.mock('../ui/WorkspaceSelector', () => ({ default: () => <div data-testid="ws-selector" /> }))

import AppLayout from '../ui/AppLayout'

function renderAs(role: AppRole) {
  authState.role = role
  render(
    <MemoryRouter>
      <AppLayout />
    </MemoryRouter>
  )
  return screen.getByRole('navigation', { name: 'Navegación principal' })
}

beforeEach(() => {
  authState.role = 'admin'
})

describe('AppLayout: navbar por rol', () => {
  it('superadmin ve Administración (con Finanzas) y Usuario', () => {
    const nav = renderAs('superadmin')
    expect(within(nav).getByText('Administración')).toBeInTheDocument()
    expect(within(nav).getByText('Finanzas')).toBeInTheDocument()
    expect(within(nav).getByText('Usuario')).toBeInTheDocument()
    for (const l of ['Dashboard Financiero', 'Gestión Financiera', 'Finanzas Consolidadas', 'Workspaces', 'Brigada']) {
      expect(within(nav).getByRole('link', { name: l })).toBeInTheDocument()
    }
    expect(within(nav).getByRole('link', { name: 'Finanzas Consolidadas' })).toHaveAttribute('href', '/admin/finance-consolidated')
  })

  it('admin ve Administración y Usuario, pero no las entradas financieras', () => {
    const nav = renderAs('admin')
    expect(within(nav).getByText('Administración')).toBeInTheDocument()
    expect(within(nav).queryByText('Finanzas')).not.toBeInTheDocument()
    for (const l of ['Workspaces', 'Usuarios', 'Roles y Permisos', 'Brigada', 'Cobros']) {
      expect(within(nav).getByRole('link', { name: l })).toBeInTheDocument()
    }
    for (const l of ['Dashboard Financiero', 'Gestión Financiera', 'Finanzas Consolidadas']) {
      expect(within(nav).queryByRole('link', { name: l })).not.toBeInTheDocument()
    }
    expect(screen.getByTestId('ws-selector')).toBeInTheDocument()
  })

  it('employee solo ve la sección Usuario', () => {
    const nav = renderAs('employee')
    expect(within(nav).queryByText('Administración')).not.toBeInTheDocument()
    for (const l of ['Dashboard Financiero', 'Gestión Financiera', 'Finanzas Consolidadas', 'Usuarios', 'Roles y Permisos']) {
      expect(within(nav).queryByRole('link', { name: l })).not.toBeInTheDocument()
    }
    for (const l of ['Mis Clientes', 'Tareas Pendientes', 'Historial Tareas', 'Brigada']) {
      expect(within(nav).getByRole('link', { name: l })).toBeInTheDocument()
    }
  })

  it('client solo ve Mi Panel y no ve el selector de workspace', () => {
    const nav = renderAs('client')
    expect(within(nav).getAllByRole('link').map((a) => a.textContent)).toEqual(['Mi Panel'])
    expect(screen.queryByTestId('ws-selector')).not.toBeInTheDocument()
  })
})
