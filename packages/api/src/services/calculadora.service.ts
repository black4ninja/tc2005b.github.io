import Parse from 'parse/node';
import { parsePuntosCompetencia } from '@tc2005b/evaluacion';
import { planDe, type RubroCalculadora } from '../models/calculadora.js';
import { coleccionesDeGrupo } from './grupo-colecciones.service.js';
import { celdaResumen } from './competencias-resumen.js';

/**
 * Lo que la calculadora de calificación necesita de UN alumno: por cada
 * materia del grupo con la calculadora encendida y un plan, sus rubros con
 * los valores reales de la plataforma. El cálculo lo hace el front.
 */

const M = { useMasterKey: true } as const;

export interface ItemCompetencia {
  id: string;
  nombre: string;
  puntos: number;
  valor: number | null;
  penalizacion: boolean;
}

export interface ItemActividad {
  id: string;
  nombre: string;
  planeado: number;
  ganado: number;
}

export interface RubroResuelto extends Omit<RubroCalculadora, 'ids'> {
  competencias?: ItemCompetencia[];
  actividades?: ItemActividad[];
}

export interface MateriaCalculadora {
  coleccion: { id: string; clave: string; nombre: string };
  rubros: RubroResuelto[];
}

const normalizar = (s: unknown) =>
  String(s ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').trim().toLowerCase();

async function filasDelAlumno(clase: string, alumnoId: string, grupoId: string, incluir: string) {
  const q = new Parse.Query(clase);
  q.equalTo('exists' as any, true as any);
  q.equalTo('alumno' as any, Parse.Object.extend('AppUser').createWithoutData(alumnoId) as any);
  q.equalTo('grupo' as any, Parse.Object.extend('Grupo').createWithoutData(grupoId) as any);
  q.include(incluir as any);
  q.limit(1000);
  return q.find(M);
}

async function porIds(clase: string, ids: string[]): Promise<Map<string, Parse.Object>> {
  if (ids.length === 0) return new Map();
  const q = new Parse.Query(clase);
  q.containedIn('objectId' as any, ids as any);
  q.limit(1000);
  return new Map((await q.find(M)).map((o) => [o.id!, o]));
}

/** Competencias del rubro con lo que vale HOY cada una para el alumno (mismo criterio que la malla). */
function itemsCompetencias(ids: string[], catalogo: Map<string, Parse.Object>, registros: Map<string, Parse.Object>): ItemCompetencia[] {
  return ids.flatMap((id) => {
    const comp = catalogo.get(id);
    if (!comp) return [];
    const reg = registros.get(id);
    const celda = reg ? celdaResumen({ ...(reg.toJSON() as any), puntos: comp.get('puntos') }) : null;
    return [{
      id,
      nombre: comp.get('competencia') ?? '',
      puntos: parsePuntosCompetencia(comp.get('puntos')),
      valor: celda?.actual?.porcentaje ?? null,
      penalizacion: celda?.actual?.penalizacion ?? false,
    }];
  });
}

/**
 * Actividades del rubro: las plantillas de la materia, buscadas en la malla del
 * alumno por la plantilla de la que salió la copia o, en las copias viejas
 * (antes de guardar `plantilla`), por el nombre. Una plantilla que el grupo no
 * tiene no cuenta.
 */
function itemsActividades(ids: string[], plantillas: Map<string, Parse.Object>, malla: Parse.Object[]): ItemActividad[] {
  return ids.flatMap((id) => {
    const plantilla = plantillas.get(id);
    const reg = plantilla && buscarEnMalla(malla, id, plantilla.get('nombre'));
    if (!plantilla || !reg) return [];
    return [{
      id,
      nombre: plantilla.get('nombre') ?? '',
      planeado: Number(reg.get('aprendizajePlaneado') ?? 0),
      ganado: Number(reg.get('aprendizajeGanado') ?? 0),
    }];
  });
}

/** El registro de la malla que salió de la plantilla (o, en copias viejas, del mismo nombre). */
function buscarEnMalla(malla: Parse.Object[], plantillaId: string, nombrePlantilla: unknown): Parse.Object | undefined {
  const nombre = normalizar(nombrePlantilla);
  return malla.find((r) => {
    const act = r.get('actividadGrupo') as Parse.Object | undefined;
    const origen = act?.get('plantilla') as Parse.Object | undefined;
    return origen ? origen.id === plantillaId : normalizar(act?.get('nombre')) === nombre;
  });
}

interface Fuentes {
  catalogo: Map<string, Parse.Object>;
  registros: Map<string, Parse.Object>;
  plantillas: Map<string, Parse.Object>;
  malla: Parse.Object[];
}

function resolverRubro({ ids = [], ...r }: RubroCalculadora, f: Fuentes): RubroResuelto {
  if (r.tipo === 'competencias') return { ...r, competencias: itemsCompetencias(ids, f.catalogo, f.registros) };
  if (r.tipo === 'actividades') return { ...r, actividades: itemsActividades(ids, f.plantillas, f.malla) };
  return r;
}

export async function calculadoraDelAlumno(grupoId: string, alumnoId: string): Promise<MateriaCalculadora[]> {
  const colecciones = await coleccionesDeGrupo(grupoId, 'calculadora');
  const conPlan = colecciones.filter((c) => planDe(c).rubros.length > 0);
  if (conPlan.length === 0) return [];

  const rubros = conPlan.flatMap((c) => planDe(c).rubros);
  const idsDe = (tipo: string) => [...new Set(rubros.filter((r) => r.tipo === tipo).flatMap((r) => r.ids ?? []))];
  const [catalogo, plantillas, compRegs, malla] = await Promise.all([
    porIds('Competencia', idsDe('competencias')),
    porIds('ActividadEvaluacion', idsDe('actividades')),
    filasDelAlumno('CompetenciaAlumno', alumnoId, grupoId, 'competencia'),
    filasDelAlumno('ActividadEvaluacionAlumno', alumnoId, grupoId, 'actividadGrupo'),
  ]);
  const registros = new Map(compRegs.map((r) => [(r.get('competencia') as Parse.Object | undefined)?.id ?? '', r]));

  return conPlan.map((c) => ({
    coleccion: { id: c.id!, clave: c.get('clave') ?? '', nombre: c.get('nombre') ?? '' },
    rubros: planDe(c).rubros.map((r) => resolverRubro(r, { catalogo, registros, plantillas, malla })),
  }));
}

/** ¿Hay calculadora que enseñar en este grupo? Para el menú. */
export async function grupoTieneCalculadora(grupoId: string): Promise<boolean> {
  const colecciones = await coleccionesDeGrupo(grupoId, 'calculadora');
  return colecciones.some((c) => planDe(c).rubros.length > 0);
}

export interface PlanParaCopiar {
  coleccion: { id: string; clave: string; nombre: string };
  rubros: (Omit<RubroCalculadora, 'ids'> & { elementos?: { id: string; nombre: string }[] })[];
}

/**
 * Los planes de las OTRAS materias, para copiar uno. Cada elemento va con su
 * nombre: quien copia lo empareja con los de su materia por nombre.
 */
export async function planesParaCopiar(exceptoId: string): Promise<PlanParaCopiar[]> {
  const q = new Parse.Query('Coleccion');
  q.equalTo('exists' as any, true as any);
  q.exists('calculadora' as any);
  q.notEqualTo('objectId' as any, exceptoId as any);
  q.limit(200);
  const conPlan = (await q.find(M)).filter((c) => planDe(c).rubros.length > 0);
  const rubros = conPlan.flatMap((c) => planDe(c).rubros);
  const idsDe = (tipo: string) => [...new Set(rubros.filter((r) => r.tipo === tipo).flatMap((r) => r.ids ?? []))];
  const [competencias, actividades] = await Promise.all([
    porIds('Competencia', idsDe('competencias')),
    porIds('ActividadEvaluacion', idsDe('actividades')),
  ]);
  const nombre = (o: Parse.Object) => o.get('competencia') ?? o.get('nombre') ?? '';
  const catalogo = { competencias, actividades } as Record<string, Map<string, Parse.Object>>;
  return conPlan.map((c) => ({
    coleccion: { id: c.id!, clave: c.get('clave') ?? '', nombre: c.get('nombre') ?? '' },
    rubros: planDe(c).rubros.map(({ ids = [], ...r }) => (r.tipo === 'adicional' ? r : {
      ...r,
      elementos: ids.flatMap((id) => {
        const o = catalogo[r.tipo].get(id);
        return o ? [{ id, nombre: nombre(o) }] : [];
      }),
    })),
  }));
}
