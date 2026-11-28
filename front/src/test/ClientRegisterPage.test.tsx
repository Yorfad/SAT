import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import ClientRegisterPage from '../pages/auth/ClientRegisterPage'

const TOKEN = 'A'.repeat(20) + '_-' + 'b'.repeat(21) // 43 caracteres base64url

function jsonResponse(status: number, body: unknown) {
  return Promise.resolve({ status, ok: status >= 200 && status < 300, json: () => Promise.resolve(body) } as Response)
}

function renderPage(hash: string) {
  window.history.replaceState(null, '', `/registro${hash}`)
  return render(
    <MemoryRouter>
      <ClientRegisterPage />
    </MemoryRouter>
  )
}

const fetchMock = vi.fn()

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
  localStorage.clear()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('/registro (enlace de un solo uso)', () => {
  it('sin #t= muestra "Enlace no válido" y no hace ninguna petición', () => {
    renderPage('')
    expect(screen.getByText('Enlace no válido')).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('token con formato inválido: tampoco hace peticiones', () => {
    renderPage('#t=corto')
    expect(screen.getByText('Enlace no válido')).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('con token: lookup, formulario, registro, mensaje de pendiente y fragmento vacío (sin login)', async () => {
    fetchMock.mockImplementation((url: string) =>
      url.endsWith('/lookup')
        ? jsonResponse(200, { workspaceName: 'PROVIAL', requiredFields: [], optionalFields: [] })
        : jsonResponse(201, { success: true, pendingApproval: true })
    )
    renderPage(`#t=${TOKEN}`)

    expect(await screen.findByText('PROVIAL')).toBeInTheDocument()
    expect(window.location.hash).toBe('')
    const [lookupUrl, lookupInit] = fetchMock.mock.calls[0]
    expect(lookupUrl).toMatch(/\/public\/registration-links\/lookup$/)
    expect(JSON.parse(lookupInit.body)).toEqual({ token: TOKEN })
    expect(lookupInit.credentials).toBe('omit')
    expect(lookupInit.headers).not.toHaveProperty('Authorization')

    fireEvent.change(screen.getByLabelText('Nombre completo *'), { target: { value: 'María Pérez' } })
    fireEvent.change(screen.getByLabelText('NIT *'), { target: { value: '1234567-K' } })
    fireEvent.change(screen.getByLabelText('Contraseña * (mínimo 8 caracteres)'), { target: { value: 'secreto123' } })
    fireEvent.change(screen.getByLabelText('Confirmar contraseña *'), { target: { value: 'secreto123' } })
    fireEvent.click(screen.getByRole('button', { name: 'Registrarme' }))

    expect(await screen.findByText('Registro recibido')).toBeInTheDocument()
    expect(screen.getByText(/pendiente de aprobación/)).toBeInTheDocument()
    const [regUrl, regInit] = fetchMock.mock.calls[1]
    expect(regUrl).toMatch(/\/public\/registration-links\/register$/)
    expect(JSON.parse(regInit.body)).toEqual({ token: TOKEN, fullName: 'María Pérez', nit: '1234567-K', password: 'secreto123' })
    expect(window.location.hash).toBe('')
    expect(localStorage.getItem('token')).toBeNull()
  })

  it('lookup 404 => "Enlace no válido"', async () => {
    fetchMock.mockImplementation(() => jsonResponse(404, { message: 'Enlace no válido o vencido' }))
    renderPage(`#t=${TOKEN}`)
    await waitFor(() => expect(screen.getByText('Enlace no válido')).toBeInTheDocument())
  })
})

describe('validación en el navegador', () => {
  it('nombre con <script> o contraseña corta: muestra error y no envía el registro', async () => {
    fetchMock.mockImplementation(() => jsonResponse(200, { workspaceName: 'PROVIAL' }))
    renderPage(`#t=${TOKEN}`)
    await screen.findByText('PROVIAL')
    fireEvent.change(screen.getByLabelText('Nombre completo *'), { target: { value: '<script>alert(1)</script>' } })
    fireEvent.change(screen.getByLabelText('NIT *'), { target: { value: '123456' } })
    fireEvent.change(screen.getByLabelText('Contraseña * (mínimo 8 caracteres)'), { target: { value: 'secreto123' } })
    fireEvent.change(screen.getByLabelText('Confirmar contraseña *'), { target: { value: 'secreto123' } })
    fireEvent.click(screen.getByRole('button', { name: 'Registrarme' }))
    expect(await screen.findByRole('alert')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Nombre completo *'), { target: { value: 'Ana López' } })
    fireEvent.change(screen.getByLabelText('Contraseña * (mínimo 8 caracteres)'), { target: { value: '1234567' } })
    fireEvent.change(screen.getByLabelText('Confirmar contraseña *'), { target: { value: '1234567' } })
    fireEvent.click(screen.getByRole('button', { name: 'Registrarme' }))
    expect(await screen.findByText(/al menos 8 caracteres/)).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(1) // solo el lookup
  })

  it('token de 42 caracteres + símbolo: no hace peticiones', () => {
    renderPage(`#t=${TOKEN.slice(0, 42)}!`)
    expect(screen.getByText('Enlace no válido')).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
