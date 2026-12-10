import { Router } from 'express';
import { identifyUser } from '../middlewares/auth.middleware.js';
import { requireAdmin, requireAlumno } from '../middlewares/abac.middleware.js';
import { requireGrupoAccess } from '../middlewares/grupo-scope.middleware.js';
import {
  getPlanCalculadora,
  putPlanCalculadora,
  getMiCalculadora,
  getCalculadoraDeAlumno,
} from '../controllers/calculadora.controller.js';

const router = Router();

// El plan es contenido de la materia: lo configura el admin, como el wiki.
router.get('/admin/colecciones/:id/calculadora', identifyUser, requireAdmin, getPlanCalculadora);
router.put('/admin/colecciones/:id/calculadora', identifyUser, requireAdmin, putPlanCalculadora);

router.get('/alumno/grupos/:grupoId/calculadora', identifyUser, requireAlumno, getMiCalculadora);
router.get(
  '/admin/grupos/:grupoId/alumnos/:alumnoId/calculadora',
  identifyUser,
  requireGrupoAccess,
  getCalculadoraDeAlumno,
);

export default router;
