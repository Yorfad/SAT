import { Router } from 'express';
import * as controller from '../controllers/user-management.controller';
import { authenticateToken } from '../middleware/auth';
import { requireRoles } from '../middleware/rbac';
import { resolveWorkspace, loadWorkspaceId } from '../middleware/resolveWorkspace';

const router = Router();

// Todas las rutas requieren autenticación
router.use(authenticateToken);
router.use(resolveWorkspace);
router.use(loadWorkspaceId);

// Solo admin (superadmin también pasa: es superconjunto de admin)
router.use(requireRoles('admin'));

// ========================================
// GESTIÓN DE USUARIOS
// ========================================

// Listar usuarios (admins y empleados)
router.get('/users', controller.listUsers);

// Obtener detalles de un usuario
router.get('/users/:id', controller.getUserDetails);

// Crear nuevo usuario
router.post('/users', controller.createUser);

// Actualizar usuario
router.put('/users/:id', controller.updateUser);

// Cambiar contraseña
router.patch('/users/:id/password', controller.changePassword);

// Activar/desactivar usuario
router.patch('/users/:id/status', controller.toggleUserStatus);

// Eliminar usuario
router.delete('/users/:id', controller.deleteUser);

// Actualizar roles de un usuario
router.put('/users/:id/roles', controller.updateUserRoles);

// Actualizar workspaces de un usuario
router.put('/users/:id/workspaces', controller.updateUserWorkspaces);

// ========================================
// ROLES
// ========================================

// Listar roles disponibles
router.get('/roles', controller.listRoles);

export default router;
