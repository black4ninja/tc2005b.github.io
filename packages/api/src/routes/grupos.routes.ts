import { Router } from 'express';
import { identifyUser } from '../middlewares/auth.middleware.js';
import { requireAdmin } from '../middlewares/abac.middleware.js';
import { requireStaff, requireGrupoAccess } from '../middlewares/grupo-scope.middleware.js';
import {
  listGrupos,
  createGrupo,
  updateGrupo,
  setAsignacionesGrupo,
  archiveGrupo,
  deleteGrupo,
  restaurarGrupo,
} from '../controllers/grupos.controller.js';

const router = Router();

router.use('/admin/grupos', identifyUser);

// Listar: staff (el controlador filtra a SUS grupos si es profesor).
router.get('/admin/grupos', requireStaff, listGrupos);
// Crear un grupo es global: solo admin.
router.post('/admin/grupos', requireAdmin, createGrupo);
// Mutar un grupo concreto: admin, o profesor asignado a ese grupo.
router.put('/admin/grupos/:id', requireGrupoAccess, updateGrupo);
// Asignar colecciones + módulos es configuración de materias: solo admin.
router.put('/admin/grupos/:id/asignaciones', requireAdmin, setAsignacionesGrupo);
router.patch('/admin/grupos/:id/archive', requireGrupoAccess, archiveGrupo);
router.delete('/admin/grupos/:id', requireGrupoAccess, deleteGrupo);
// Devolver un grupo eliminado (como inactivo): solo admin, igual que crearlo.
router.patch('/admin/grupos/:id/restaurar', requireAdmin, restaurarGrupo);

export default router;
