import type { Request, Response } from 'express';
import Parse from 'parse/node';
import { normalizarPlanCalculadora, planDe } from '../models/calculadora.js';
import { calculadoraDelAlumno, planesParaCopiar } from '../services/calculadora.service.js';
import { getVinculoConGrupoActivo, findGrupoAlumnoLink } from '../services/grupo-alumno.service.js';

const M = { useMasterKey: true } as const;

/** Competencias y plantillas de actividad de la materia: lo que se puede elegir en un rubro. */
async function opcionesDe(coleccion: Parse.Object) {
  const catalogo = (clase: string) => {
    const q = new Parse.Query(clase);
    q.equalTo('exists' as any, true as any);
    q.equalTo('coleccion' as any, coleccion as any);
    q.ascending('orden');
    q.limit(1000);
    return q.find(M);
  };
  const [competencias, actividades] = await Promise.all([catalogo('Competencia'), catalogo('ActividadEvaluacion')]);
  return {
    competencias: competencias.map((c) => ({ id: c.id!, nombre: c.get('competencia') ?? '', puntos: c.get('puntos') ?? 0 })),
    actividades: actividades.map((a) => ({
      id: a.id!, nombre: a.get('nombre') ?? '', aprendizajePlaneado: a.get('aprendizajePlaneado') ?? 0,
    })),
  };
}

async function leerColeccion(id: string): Promise<Parse.Object | undefined> {
  const q = new Parse.Query('Coleccion');
  q.equalTo('exists' as any, true as any);
  return q.get(id, M).catch(() => undefined);
}

/** GET /admin/colecciones/:id/calculadora — el plan y lo que se puede elegir. */
export async function getPlanCalculadora(req: Request, res: Response): Promise<void> {
  try {
    const coleccion = await leerColeccion(req.params.id);
    if (!coleccion) {
      res.status(404).json({ status: 'error', message: 'Materia no encontrada' });
      return;
    }
    res.json({
      status: 'ok',
      coleccion: { id: coleccion.id, clave: coleccion.get('clave') ?? '', nombre: coleccion.get('nombre') ?? '' },
      plan: planDe(coleccion),
      opciones: await opcionesDe(coleccion),
    });
  } catch {
    res.status(500).json({ status: 'error', message: 'Error al leer la calculadora' });
  }
}

/** GET /admin/colecciones/:id/calculadora/copiables — planes de las otras materias. */
export async function getPlanesCopiables(req: Request, res: Response): Promise<void> {
  try {
    res.json({ status: 'ok', planes: await planesParaCopiar(req.params.id) });
  } catch {
    res.status(500).json({ status: 'error', message: 'Error al leer los planes' });
  }
}

/** PUT /admin/colecciones/:id/calculadora — guarda el plan (vacío = sin calculadora). */
export async function putPlanCalculadora(req: Request, res: Response): Promise<void> {
  const resultado = normalizarPlanCalculadora(req.body?.plan);
  if ('error' in resultado) {
    res.status(400).json({ status: 'error', message: resultado.error });
    return;
  }
  try {
    const coleccion = await leerColeccion(req.params.id);
    if (!coleccion) {
      res.status(404).json({ status: 'error', message: 'Materia no encontrada' });
      return;
    }
    // Lo elegido tiene que ser DE esta materia: los ids vienen del cliente.
    const opciones = await opcionesDe(coleccion);
    const validos = {
      competencias: new Set(opciones.competencias.map((c) => c.id)),
      actividades: new Set(opciones.actividades.map((a) => a.id)),
    };
    const ajeno = resultado.plan.rubros.find((r) =>
      r.tipo !== 'adicional' && (r.ids ?? []).some((id) => !validos[r.tipo as 'competencias' | 'actividades'].has(id)));
    if (ajeno) {
      res.status(400).json({ status: 'error', message: `«${ajeno.nombre}» tiene elementos que no son de esta materia.` });
      return;
    }
    coleccion.set('calculadora', resultado.plan);
    await coleccion.save(null, M);
    res.json({ status: 'ok', plan: resultado.plan });
  } catch {
    res.status(500).json({ status: 'error', message: 'Error al guardar la calculadora' });
  }
}

/** GET /alumno/grupos/:grupoId/calculadora — los valores reales del propio alumno. */
export async function getMiCalculadora(req: Request, res: Response): Promise<void> {
  const { grupoId } = req.params;
  const alumnoId = (req as any).appUser?.id as string | undefined;
  try {
    if (!alumnoId || !(await getVinculoConGrupoActivo(alumnoId, grupoId))) {
      res.status(403).json({ status: 'error', message: 'No perteneces a este grupo' });
      return;
    }
    res.json({ status: 'ok', materias: await calculadoraDelAlumno(grupoId, alumnoId) });
  } catch {
    res.status(500).json({ status: 'error', message: 'Error al cargar la calculadora' });
  }
}

/**
 * GET /admin/grupos/:grupoId/alumnos/:alumnoId/calculadora — la corrida que
 * hace el profesor por un alumno que le pide apoyo. Solo valores de la
 * plataforma: lo que el alumno escribió vive en SU navegador.
 */
export async function getCalculadoraDeAlumno(req: Request, res: Response): Promise<void> {
  const { grupoId, alumnoId } = req.params;
  try {
    if (!(await findGrupoAlumnoLink(alumnoId, grupoId))) {
      res.status(404).json({ status: 'error', message: 'Alumno no encontrado en este grupo' });
      return;
    }
    res.json({ status: 'ok', materias: await calculadoraDelAlumno(grupoId, alumnoId) });
  } catch {
    res.status(500).json({ status: 'error', message: 'Error al cargar la calculadora' });
  }
}
