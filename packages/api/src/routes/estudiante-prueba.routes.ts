import { Router } from 'express';
import { identifyUser } from '../middlewares/auth.middleware.js';
import { requireGrupoAccess } from '../middlewares/grupo-scope.middleware.js';
import {
  entrarComoEstudiantePrueba,
  reiniciarMiEstudiantePrueba,
} from '../controllers/estudiante-prueba.controller.js';

const router = Router();

// Admin, o profesor de ESE grupo. Un alumno (ni el de prueba) no pasa.
router.use('/admin/grupos/:grupoId/estudiante-prueba', identifyUser, requireGrupoAccess);
router.post('/admin/grupos/:grupoId/estudiante-prueba/entrar', entrarComoEstudiantePrueba);
router.post('/admin/grupos/:grupoId/estudiante-prueba/reiniciar', reiniciarMiEstudiantePrueba);

export default router;
