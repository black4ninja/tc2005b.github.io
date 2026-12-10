import Parse from 'parse/node';
import { ActividadEvaluacionAlumno } from '../models/ActividadEvaluacionAlumno.js';
import type { ActividadEvaluacionGrupo } from '../models/ActividadEvaluacionGrupo.js';
import { CompetenciaAlumno } from '../models/CompetenciaAlumno.js';
import type { AppUser } from '../models/AppUser.js';
import type { Grupo } from '../models/Grupo.js';

/**
 * Los registros con los que nace la malla de UN alumno. Una sola definición
 * para «Crear mallas» / «Crear competencias» del grupo y para el estudiante de
 * prueba, que se materializa solo al entrar.
 */
export function registrosDeMalla(
  alumno: AppUser,
  grupo: Grupo,
  actividades: readonly ActividadEvaluacionGrupo[],
): ActividadEvaluacionAlumno[] {
  return actividades.map((act) => {
    const registro = new ActividadEvaluacionAlumno().initDefaults();
    registro.setGrupo(grupo);
    registro.setAlumno(alumno);
    registro.setActividadGrupo(act);
    registro.setAprendizajePlaneado(act.getAprendizajePlaneado());
    return registro;
  });
}

export function registrosDeCompetencias(
  alumno: AppUser,
  grupo: Grupo,
  competencias: readonly Parse.Object[],
): CompetenciaAlumno[] {
  return competencias.map((comp) => {
    const registro = new CompetenciaAlumno().initDefaults();
    registro.setGrupo(grupo);
    registro.setAlumno(alumno);
    registro.setCompetencia(comp);
    // Numérico: con `'0'` Parse rechazaba el lote entero.
    registro.setValorPeriodo1(0);
    registro.setValorPeriodo2(0);
    registro.setRetroPeriodo1('');
    registro.setRetroPeriodo2('');
    return registro;
  });
}
