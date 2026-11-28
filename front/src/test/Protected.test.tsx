import { describe, it, expect, vi } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { ROUTE_ROLES } from '../config/navigation'

const state: { user: { role: string; is_active?: number } | null } = { user: null }
const logout = vi.fn()

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ user: state.user, initialized: true, logout }),
}))

import Protected from '../ui/Protected'

function renderAt(path: string, role: string | null) {
  state.user = role ? { role, is_active: 1 } : null
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/" element={<div>INICIO</div>} />
        <Route path="/login" element={<div>LOGIN</div>} />
        <Route
          path="/admin/dashboard"
          element={<Protected roles={ROUTE_ROLES['/admin/dashboard']}><div>DASHBOARD</div></Protected>}
        />
        <Route
          path="/admin/finance-consolidated"
          element={<Protected roles={ROUTE_ROLES['/admin/finance-consolidated']}><div>CONSOLIDADO</div></Protected>}
        />
        <Route
          path="/admin/users"
          element={<Protected roles={ROUTE_ROLES['/admin/users']}><div>USUARIOS</div></Protected>}
        />
        <Route
          path="/admin/registration-links"
          element={<Protected roles={ROUTE_ROLES['/admin/registration-links']}><div>ENLACES</div></Protected>}
        />
      </Routes>
    </MemoryRouter>
  )
}

describe('Protected', () => {
  it('employee en /admin/dashboard redirige a "/"', () => {
    renderAt('/admin/dashboard', 'employee')
    expect(screen.getByText('INICIO')).toBeInTheDocument()
  })

  it('admin normal en rutas de finanzas redirige a "/"', () => {
    renderAt('/admin/dashboard', 'admin')
    expect(screen.getByText('INICIO')).toBeInTheDocument()
  })

  it('employee en /admin/finance-consolidated redirige a "/"', () => {
    renderAt('/admin/finance-consolidated', 'employee')
    expect(screen.getByText('INICIO')).toBeInTheDocument()
  })

  it('superadmin entra a finanzas y a rutas de admin', () => {
    renderAt('/admin/finance-consolidated', 'superadmin')
    expect(screen.getByText('CONSOLIDADO')).toBeInTheDocument()
  })

  it('superadmin pasa rutas de admin (superconjunto)', () => {
    renderAt('/admin/users', 'superadmin')
    expect(screen.getByText('USUARIOS')).toBeInTheDocument()
  })

  it('employee y client no renderizan los enlaces de registro', () => {
    for (const role of ['employee', 'client']) {
      renderAt('/admin/registration-links', role)
      expect(screen.queryByText('ENLACES')).not.toBeInTheDocument()
      expect(screen.getByText('INICIO')).toBeInTheDocument()
      cleanup()
    }
  })

  it('admin y superadmin entran a los enlaces de registro', () => {
    for (const role of ['admin', 'superadmin']) {
      renderAt('/admin/registration-links', role)
      expect(screen.getByText('ENLACES')).toBeInTheDocument()
      cleanup()
    }
  })

  it('sin sesión redirige a /login', () => {
    renderAt('/admin/users', null)
    expect(screen.getByText('LOGIN')).toBeInTheDocument()
  })

  it('rol inválido dispara logout', () => {
    logout.mockClear()
    renderAt('/admin/users', 'hacker')
    expect(logout).toHaveBeenCalled()
    expect(screen.getByText('LOGIN')).toBeInTheDocument()
  })
})
