import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';

interface User {
  id: number;
  email: string;
  full_name: string;
  role: 'superadmin' | 'admin' | 'employee';
  is_active: boolean;
  created_at: string;
}


export default function UsersPage() {
  const queryClient = useQueryClient();
  const [showModal, setShowModal] = useState(false);
  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [selectedUserId, setSelectedUserId] = useState<number | null>(null);
  const [filterRole, setFilterRole] = useState<string>('');
  const [filterActive, setFilterActive] = useState<string>('');
  const [search, setSearch] = useState('');

  const [form, setForm] = useState({
    email: '',
    password: '',
    full_name: '',
    role: 'employee' as 'admin' | 'employee'
  });

  const [newPassword, setNewPassword] = useState('');

  // Cargar usuarios
  const { data: users = [], isLoading } = useQuery({
    queryKey: ['users', filterRole, filterActive, search],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (filterRole) params.append('role', filterRole);
      if (filterActive) params.append('is_active', filterActive);
      if (search) params.append('search', search);
      const res = await api.get(`/user-management/users?${params}`);
      return res.data as User[];
    }
  });

  // Crear usuario
  const createMutation = useMutation({
    mutationFn: async (data: typeof form) => {
      return api.post('/user-management/users', data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['users'] });
      closeModal();
    }
  });

  // Actualizar usuario
  const updateMutation = useMutation({
    mutationFn: async ({ id, data }: { id: number; data: Partial<typeof form> }) => {
      return api.put(`/user-management/users/${id}`, data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['users'] });
      closeModal();
    }
  });

  // Cambiar estado
  const toggleStatusMutation = useMutation({
    mutationFn: async ({ id, is_active }: { id: number; is_active: boolean }) => {
      return api.patch(`/user-management/users/${id}/status`, { is_active });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['users'] });
    }
  });

  // Cambiar contraseña
  const changePasswordMutation = useMutation({
    mutationFn: async ({ id, password }: { id: number; password: string }) => {
      return api.patch(`/user-management/users/${id}/password`, { password });
    },
    onSuccess: () => {
      setShowPasswordModal(false);
      setNewPassword('');
      setSelectedUserId(null);
    }
  });

  // Eliminar usuario
  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      return api.delete(`/user-management/users/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['users'] });
    }
  });


  const handleDelete = (user: User) => {
    if (confirm(`¿Estás seguro de eliminar a ${user.full_name}? Esta acción no se puede deshacer.`)) {
      deleteMutation.mutate(user.id);
    }
  };

  const openNewModal = () => {
    setEditingUser(null);
    setForm({ email: '', password: '', full_name: '', role: 'employee' });
    setShowModal(true);
  };

  const openEditModal = (user: User) => {
    setEditingUser(user);
    setForm({
      email: user.email,
      password: '',
      full_name: user.full_name,
      role: user.role === 'superadmin' ? 'admin' : user.role
    });
    setShowModal(true);
  };

  const openPasswordModal = (userId: number) => {
    setSelectedUserId(userId);
    setNewPassword('');
    setShowPasswordModal(true);
  };

  const closeModal = () => {
    setShowModal(false);
    setEditingUser(null);
    setForm({ email: '', password: '', full_name: '', role: 'employee' });
  };

  const handleSubmit = () => {
    if (!form.email || !form.full_name) return;

    if (editingUser) {
      updateMutation.mutate({
        id: editingUser.id,
        data: { email: form.email, full_name: form.full_name, role: form.role }
      });
    } else {
      if (!form.password || form.password.length < 6) {
        alert('La contraseña debe tener al menos 6 caracteres');
        return;
      }
      createMutation.mutate(form);
    }
  };

  const handleChangePassword = () => {
    if (!selectedUserId || !newPassword || newPassword.length < 6) {
      alert('La contraseña debe tener al menos 6 caracteres');
      return;
    }
    changePasswordMutation.mutate({ id: selectedUserId, password: newPassword });
  };

  if (isLoading) {
    return (
      <div className="p-6 bg-slate-800 min-h-screen">
        <div className="text-white">Cargando...</div>
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6 bg-slate-800 min-h-screen">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-white">Gestión de Usuarios</h1>
          <p className="text-slate-400 text-sm mt-1">
            Administra empleados y otros administradores
          </p>
        </div>
        <button
          onClick={openNewModal}
          className="px-4 py-2 bg-gradient-to-r from-orange-600 to-amber-600 text-white rounded-lg hover:from-orange-700 hover:to-amber-700"
        >
          + Nuevo Usuario
        </button>
      </div>

      {/* Filtros */}
      <div className="flex flex-wrap gap-4">
        <input
          type="text"
          placeholder="Buscar por nombre o email..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white w-64"
        />
        <select
          value={filterRole}
          onChange={(e) => setFilterRole(e.target.value)}
          className="px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white"
        >
          <option value="">Todos los roles</option>
          <option value="superadmin">Superadministrador</option>
          <option value="admin">Administradores</option>
          <option value="employee">Empleados</option>
        </select>
        <select
          value={filterActive}
          onChange={(e) => setFilterActive(e.target.value)}
          className="px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white"
        >
          <option value="">Todos los estados</option>
          <option value="true">Activos</option>
          <option value="false">Inactivos</option>
        </select>
      </div>

      {/* Tabla de usuarios */}
      <div className="bg-slate-900 border border-slate-700 rounded-lg overflow-hidden">
        <table className="w-full">
          <thead className="bg-slate-800">
            <tr>
              <th className="px-4 py-3 text-left text-xs font-medium text-slate-400 uppercase">Usuario</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-slate-400 uppercase">Rol Base</th>
              <th className="px-4 py-3 text-center text-xs font-medium text-slate-400 uppercase">Estado</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-slate-400 uppercase">Acciones</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-700">
            {users.map((user) => (
              <tr key={user.id} className={`hover:bg-slate-800/50 ${!user.is_active ? 'opacity-50' : ''}`}>
                <td className="px-4 py-3">
                  <div>
                    <span className="text-white font-medium">{user.full_name}</span>
                    <p className="text-sm text-slate-400">{user.email}</p>
                  </div>
                </td>
                <td className="px-4 py-3">
                  <span className={`px-2 py-1 text-xs rounded ${
                    user.role === 'superadmin'
                      ? 'bg-orange-900/50 text-orange-300'
                      : user.role === 'admin'
                      ? 'bg-purple-900/50 text-purple-300'
                      : 'bg-blue-900/50 text-blue-300'
                  }`}>
                    {user.role === 'superadmin' ? 'Superadministrador' : user.role === 'admin' ? 'Administrador' : 'Empleado'}
                  </span>
                </td>
                <td className="px-4 py-3 text-center">
                  {user.role === 'superadmin' ? (
                    <span className="px-2 py-1 text-xs rounded bg-green-900/50 text-green-300">Activo</span>
                  ) : (
                  <button
                    onClick={() => toggleStatusMutation.mutate({
                      id: user.id,
                      is_active: !user.is_active
                    })}
                    className={`px-2 py-1 text-xs rounded ${
                      user.is_active
                        ? 'bg-green-900/50 text-green-300 hover:bg-green-900'
                        : 'bg-red-900/50 text-red-300 hover:bg-red-900'
                    }`}
                  >
                    {user.is_active ? 'Activo' : 'Inactivo'}
                  </button>
                  )}
                </td>
                <td className="px-4 py-3">
                  {user.role === 'superadmin' ? (
                    // El superadministrador del sistema es de solo lectura (el backend también lo protege)
                    <span className="text-xs text-slate-500">Solo lectura</span>
                  ) : (
                  <div className="flex gap-2">
                    <button
                      onClick={() => openEditModal(user)}
                      className="text-sm text-blue-400 hover:text-blue-300"
                    >
                      Editar
                    </button>
                    <button
                      onClick={() => openPasswordModal(user.id)}
                      className="text-sm text-orange-400 hover:text-orange-300"
                    >
                      Contraseña
                    </button>
                    <button
                      onClick={() => handleDelete(user)}
                      disabled={deleteMutation.isPending}
                      className="text-sm text-red-400 hover:text-red-300 disabled:opacity-50"
                    >
                      Eliminar
                    </button>
                  </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {users.length === 0 && (
          <div className="p-8 text-center text-slate-400">
            No hay usuarios que mostrar
          </div>
        )}
      </div>

      {/* Modal crear/editar usuario */}
      {showModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-lg p-6 w-full max-w-md">
            <h2 className="text-xl font-semibold text-white mb-4">
              {editingUser ? 'Editar Usuario' : 'Nuevo Usuario'}
            </h2>

            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-300 mb-2">
                  Nombre completo *
                </label>
                <input
                  type="text"
                  value={form.full_name}
                  onChange={(e) => setForm({ ...form, full_name: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-800 border border-slate-600 rounded-lg text-white"
                  placeholder="Juan Pérez"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-300 mb-2">
                  Email *
                </label>
                <input
                  type="email"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-800 border border-slate-600 rounded-lg text-white"
                  placeholder="usuario@email.com"
                />
              </div>

              {!editingUser && (
                <div>
                  <label className="block text-sm font-medium text-slate-300 mb-2">
                    Contraseña *
                  </label>
                  <input
                    type="password"
                    value={form.password}
                    onChange={(e) => setForm({ ...form, password: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-800 border border-slate-600 rounded-lg text-white"
                    placeholder="Mínimo 6 caracteres"
                  />
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-slate-300 mb-2">
                  Rol Base
                </label>
                <select
                  value={form.role}
                  onChange={(e) => setForm({ ...form, role: e.target.value as 'admin' | 'employee' })}
                  className="w-full px-3 py-2 bg-slate-800 border border-slate-600 rounded-lg text-white"
                >
                  <option value="employee">Empleado</option>
                  <option value="admin">Administrador</option>
                </select>
                <p className="text-xs text-slate-500 mt-1">
                  {form.role === 'admin'
                    ? 'Tendrá acceso total al sistema'
                    : 'Acceso operativo: clientes asignados, tareas y cobros'}
                </p>
              </div>

              <div className="flex gap-3 justify-end pt-4">
                <button
                  onClick={closeModal}
                  className="px-4 py-2 bg-slate-800 text-slate-300 rounded-lg hover:bg-slate-700"
                >
                  Cancelar
                </button>
                <button
                  onClick={handleSubmit}
                  disabled={!form.email || !form.full_name || createMutation.isPending || updateMutation.isPending}
                  className="px-4 py-2 bg-gradient-to-r from-orange-600 to-amber-600 text-white rounded-lg hover:from-orange-700 hover:to-amber-700 disabled:opacity-50"
                >
                  {createMutation.isPending || updateMutation.isPending ? 'Guardando...' : 'Guardar'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal cambiar contraseña */}
      {showPasswordModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-lg p-6 w-full max-w-sm">
            <h2 className="text-xl font-semibold text-white mb-4">
              Cambiar Contraseña
            </h2>

            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-300 mb-2">
                  Nueva contraseña
                </label>
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-800 border border-slate-600 rounded-lg text-white"
                  placeholder="Mínimo 6 caracteres"
                />
              </div>

              <div className="flex gap-3 justify-end pt-4">
                <button
                  onClick={() => {
                    setShowPasswordModal(false);
                    setNewPassword('');
                    setSelectedUserId(null);
                  }}
                  className="px-4 py-2 bg-slate-800 text-slate-300 rounded-lg hover:bg-slate-700"
                >
                  Cancelar
                </button>
                <button
                  onClick={handleChangePassword}
                  disabled={!newPassword || newPassword.length < 6 || changePasswordMutation.isPending}
                  className="px-4 py-2 bg-gradient-to-r from-orange-600 to-amber-600 text-white rounded-lg hover:from-orange-700 hover:to-amber-700 disabled:opacity-50"
                >
                  {changePasswordMutation.isPending ? 'Guardando...' : 'Guardar'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
