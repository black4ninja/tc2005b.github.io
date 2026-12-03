import { Router } from 'express';
import { identifyUser } from '../middlewares/auth.middleware.js';
import { requireAlumno } from '../middlewares/abac.middleware.js';
import { requireGrupoAccess } from '../middlewares/grupo-scope.middleware.js';
import {
  getAgenda,
  crearDia,
  crearDiasEnLote,
  cerrarHueco,
  actualizarDia,
  borrarDia,
  crearCitaProfesor,
  moverCitaProfesor,
  borrarCitaProfesor,
  getBitacoraDia,
  getAgendaAlumno,
  getTurnoAlumno,
  crearCitaAlumno,
  borrarCitaAlumno,
  crearEvidenciaAlumno,
  borrarEvidenciaAlumno,
} from '../controllers/agenda-entrevistas.controller.js';

/**
 * Agenda de entrevistas. Es el único trozo del módulo "Preguntas" que el ALUMNO
 * toca: elige su hora y su competencia. Lo demás —el banco, las asignaciones, la
 * proyección— sigue sin tener camino de lectura para él.
 *
 * `agenda-entrevistas` y no `entrevistas` a secas porque ese prefijo ya es del
 * módulo de entrevistas con entrevistador asignado, que es otra cosa.
 */
const router = Router();

router.use('/admin/grupos/:grupoId/agenda-entrevistas', identifyUser, requireGrupoAccess);
router.get('/admin/grupos/:grupoId/agenda-entrevistas', getAgenda);
router.post('/admin/grupos/:grupoId/agenda-entrevistas/dias', crearDia);

// El lote va ANTES que las rutas con `:diaId`: si no, «lote» se leería como el
// id de un día y el alta en bloque acabaría en el manejador de uno solo.
router.post('/admin/grupos/:grupoId/agenda-entrevistas/dias/lote', crearDiasEnLote);
router.put('/admin/grupos/:grupoId/agenda-entrevistas/dias/:diaId/huecos', cerrarHueco);
router.put('/admin/grupos/:grupoId/agenda-entrevistas/dias/:diaId', actualizarDia);
router.delete('/admin/grupos/:grupoId/agenda-entrevistas/dias/:diaId', borrarDia);
router.get('/admin/grupos/:grupoId/agenda-entrevistas/dias/:diaId/bitacora', getBitacoraDia);
router.post('/admin/grupos/:grupoId/agenda-entrevistas/citas', crearCitaProfesor);
router.put('/admin/grupos/:grupoId/agenda-entrevistas/citas/:citaId', moverCitaProfesor);
router.delete('/admin/grupos/:grupoId/agenda-entrevistas/citas/:citaId', borrarCitaProfesor);

router.use('/alumno/grupos/:grupoId/agenda-entrevistas', identifyUser, requireAlumno);
router.get('/alumno/grupos/:grupoId/agenda-entrevistas', getAgendaAlumno);
router.get('/alumno/grupos/:grupoId/agenda-entrevistas/turno', getTurnoAlumno);
router.post('/alumno/grupos/:grupoId/agenda-entrevistas/citas', crearCitaAlumno);
router.delete('/alumno/grupos/:grupoId/agenda-entrevistas/citas/:citaId', borrarCitaAlumno);
router.post('/alumno/grupos/:grupoId/agenda-entrevistas/evidencias', crearEvidenciaAlumno);
router.delete('/alumno/grupos/:grupoId/agenda-entrevistas/evidencias/:evidenciaId', borrarEvidenciaAlumno);

export default router;
