import { describe, it, expect } from 'vitest'
import {
  NAV_SECTIONS, ROUTE_ROLES, VALID_ROLES, getVisibleNav, homePathFor, itemVisibleFor, roleAllowed,
  type AppRole, type RoutePath,
} from '../config/navigation'

const labelsFor = (role: AppRole) =>
  getVisibleNav(role).flatMap((s) => s.groups.flatMap((g) => g.items.map((i) => i.label)))

describe('navegación ↔ guards de rutas', () => {
  it('todo enlace visible para un rol apunta a una ruta que ese rol puede abrir', () => {
    for (const section of NAV_SECTIONS) {
      for (const group of section.groups) {
        for (const item of group.items) {
          expect(ROUTE_ROLES[item.to as RoutePath], `ruta sin guard: ${item.to}`).toBeDefined()
          for (const role of VALID_ROLES) {
            if (roleAllowed(role, section.roles) && itemVisibleFor(item, role)) {
              expect(roleAllowed(role, ROUTE_ROLES[item.to]), `${role} ve ${item.label} pero la ruta ${item.to} lo bloquea`).toBe(true)
            }
          }
        }
      }
    }
  })

  it('superadmin pasa donde se permite admin; admin no pasa rutas de finanzas', () => {
    expect(roleAllowed('superadmin', ['admin'])).toBe(true)
    expect(roleAllowed('admin', ROUTE_ROLES['/admin/dashboard'])).toBe(false)
    expect(roleAllowed('admin', ROUTE_ROLES['/admin/finance-consolidated'])).toBe(false)
    expect(roleAllowed('employee', ROUTE_ROLES['/admin/dashboard'])).toBe(false)
    expect(roleAllowed('superadmin', ROUTE_ROLES['/admin/finance-consolidated'])).toBe(true)
    expect(roleAllowed('client', ROUTE_ROLES['/admin/brigade'])).toBe(false)
    expect(roleAllowed('nope', ['admin'])).toBe(false)
  })

  it('superadmin ve Administración con la subsección Finanzas y Usuario', () => {
    const nav = getVisibleNav('superadmin')
    expect(nav.map((s) => s.title)).toEqual(['Administración', 'Usuario'])
    expect(nav[0].groups[0].title).toBe('Finanzas')
    const labels = labelsFor('superadmin')
    for (const l of ['Dashboard Financiero', 'Gestión Financiera', 'Finanzas Consolidadas', 'Workspaces', 'Brigada', 'Usuarios']) {
      expect(labels).toContain(l)
    }
    expect(labels).not.toContain('Cobros')
  })

  it('admin ve Administración (sin Finanzas) y Usuario con Cobros', () => {
    const labels = labelsFor('admin')
    for (const l of ['Gestión Clientes', 'Workspaces', 'Usuarios', 'Roles y Permisos', 'Mis Clientes', 'Brigada', 'Cobros']) {
      expect(labels).toContain(l)
    }
    for (const l of ['Dashboard Financiero', 'Gestión Financiera', 'Finanzas Consolidadas']) {
      expect(labels).not.toContain(l)
    }
  })

  it('employee solo ve la sección Usuario', () => {
    const nav = getVisibleNav('employee')
    expect(nav.map((s) => s.title)).toEqual(['Usuario'])
    expect(labelsFor('employee')).toEqual(['Mis Clientes', 'Tareas Pendientes', 'Historial Tareas', 'Brigada', 'Cobros'])
  })

  it('client solo ve Mi Panel', () => {
    expect(labelsFor('client')).toEqual(['Mi Panel'])
  })

  it('página de inicio por rol (sin bucles de redirección)', () => {
    expect(homePathFor('superadmin')).toBe('/admin/dashboard')
    expect(homePathFor('admin')).toBe('/admin/tasks')
    expect(homePathFor('employee')).toBe('/admin/tasks')
    expect(homePathFor('client')).toBe('/client/dashboard')
    for (const role of VALID_ROLES) {
      const home = homePathFor(role) as RoutePath
      expect(roleAllowed(role, ROUTE_ROLES[home])).toBe(true)
    }
  })
})
