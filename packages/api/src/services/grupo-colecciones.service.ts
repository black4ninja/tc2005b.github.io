import Parse from 'parse/node';
import {
  moduloHabilitado, herramientasDelGrupo, esHerramientaGrupo,
  type ModuloContenido, type HerramientaGrupo,
} from '../models/modulos-contenido.js';

/**
 * Resolución de "qué le toca a un grupo" a partir de sus colecciones.
 *
 * La cadena es `Grupo.colecciones[]` → `<Entidad>.coleccion`, y hoy la recorren
 * dos entidades: `Competencia` (de la que cuelga la malla del alumno) y
 * `ActividadEvaluacion` (la plantilla que se estampa en el grupo).
 *
 * Vive aquí y no en cada controller porque la necesitan varios —crear la malla,
 * copiar la plantilla, validar el plan, poblar los selectores del admin— y si
 * cada uno la reimplementa, divergen: que es exactamente lo que ya pasó con
 * `recalcularCalculadas`, duplicada en dos archivos.
 */

/**
 * Colecciones (pointers) asignadas al grupo. Vacío si no tiene o no existe.
 *
 * Con `modulo`, además filtra a las colecciones donde ESE módulo está habilitado
 * para el grupo (`Grupo.modulosDeshabilitados`): así cada parte —Documentación,
 * Páginas, Competencias, Actividades— solo ve las colecciones que la comparten.
 */
export async function coleccionesDeGrupo(
  grupoId: string,
  modulo?: ModuloContenido,
): Promise<Parse.Object[]> {
  const query = new Parse.Query('Grupo');
  query.equalTo('exists' as any, true as any);
  query.include('colecciones' as any);
  try {
    const grupo = await query.get(grupoId, { useMasterKey: true });
    const cols = ((grupo.get('colecciones') ?? []) as Parse.Object[])
      .filter((c) => c && c.get('exists') !== false);
    if (!modulo) return cols;
    const apagados = grupo.get('modulosDeshabilitados') as Record<string, string[]> | undefined;
    return cols.filter((c) => moduloHabilitado(apagados, c.id!, modulo));
  } catch {
    return [];
  }
}

export interface CompetenciasDeGrupo {
  competencias: Parse.Object[];
  /**
   * El grupo no tiene ninguna colección asignada. Se distingue de "tiene
   * colecciones pero están vacías de competencias" a propósito: son problemas
   * distintos y el mensaje de error debe decir cuál es.
   */
  sinColecciones: boolean;
}

/**
 * Competencias ACTIVAS de las colecciones del grupo, ordenadas.
 *
 * Ojo: filtra por `active`, igual que hacía el query global que sustituye. La
 * lista del admin (`listCompetencias`) NO filtra `active` — esa asimetría ya
 * existía y no la toco aquí, pero es la razón de que una competencia inactiva se
 * vea en el admin y nunca aparezca en la malla de nadie.
 */
export async function competenciasDeGrupo(grupoId: string): Promise<CompetenciasDeGrupo> {
  const colecciones = await coleccionesDeGrupo(grupoId, 'competencias');
  if (colecciones.length === 0) {
    return { competencias: [], sinColecciones: true };
  }

  const query = new Parse.Query('Competencia');
  query.equalTo('exists' as any, true as any);
  query.equalTo('active' as any, true as any);
  query.containedIn('coleccion' as any, colecciones as any);
  query.ascending('orden');
  query.include('dependencias' as any);
  query.limit(1000);
  const competencias = await query.find({ useMasterKey: true });

  return { competencias, sinColecciones: false };
}

export interface PlantillasDeGrupo {
  plantillas: Parse.Object[];
  sinColecciones: boolean;
}

/**
 * Plantillas de actividades de evaluación (`ActividadEvaluacion`) de las
 * colecciones del grupo, ordenadas.
 *
 * Es el troquel: de aquí sale lo que `copiarPlantilla` estampa como
 * `ActividadEvaluacionGrupo`. Nada de lo ya estampado depende de esto.
 */
export async function plantillasDeGrupo(grupoId: string): Promise<PlantillasDeGrupo> {
  const colecciones = await coleccionesDeGrupo(grupoId, 'actividades');
  if (colecciones.length === 0) {
    return { plantillas: [], sinColecciones: true };
  }

  const query = new Parse.Query('ActividadEvaluacion');
  query.equalTo('exists' as any, true as any);
  query.containedIn('coleccion' as any, colecciones as any);
  query.ascending('orden');
  query.limit(1000);
  const plantillas = await query.find({ useMasterKey: true });

  return { plantillas, sinColecciones: false };
}

/**
 * ¿El grupo comparte este módulo con sus alumnos?
 *
 * Es "tiene al menos una colección con el módulo encendido". Sin colecciones no
 * hay nada que compartir, así que responde false: un grupo sin colección no
 * tiene de dónde sacar competencias ni actividades.
 *
 * Lo usan el menú del alumno y los endpoints de su malla y sus competencias, que
 * antes no lo miraban: el ítem salía en el menú y la URL respondía aunque el
 * módulo estuviera apagado.
 */
export async function moduloActivoEnGrupo(
  grupoId: string,
  modulo: ModuloContenido | HerramientaGrupo,
): Promise<boolean> {
  // Scrum, Happiness Door y Entrevistas son del grupo, no de una materia.
  if (esHerramientaGrupo(modulo)) {
    return (await herramientasDeGrupo(grupoId)).includes(modulo);
  }
  const colecciones = await coleccionesDeGrupo(grupoId, modulo);
  return colecciones.length > 0;
}

/** Herramientas encendidas en el grupo (vacío si no existe). */
export async function herramientasDeGrupo(grupoId: string): Promise<HerramientaGrupo[]> {
  const query = new Parse.Query('Grupo');
  query.equalTo('exists' as any, true as any);
  try {
    const grupo = await query.get(grupoId, { useMasterKey: true });
    return herramientasDeGrupoObj(grupo);
  } catch {
    return [];
  }
}

/** Igual, con el grupo ya leído. No necesita el include de colecciones. */
export function herramientasDeGrupoObj(grupo: Parse.Object): HerramientaGrupo[] {
  const ids = ((grupo.get('colecciones') ?? []) as Parse.Object[])
    .filter((c) => c && c.get('exists') !== false)
    .map((c) => c.id!);
  return herramientasDelGrupo(
    grupo.get('herramientas'),
    ids,
    grupo.get('modulosDeshabilitados') as Record<string, string[]> | undefined,
  );
}

/**
 * Igual que `moduloActivoEnGrupo` pero para VARIOS módulos con UNA sola lectura
 * del grupo. Preguntarlos por separado traía el mismo grupo con sus colecciones
 * una vez por módulo, y esa consulta es la cara.
 */
export async function modulosActivosEnGrupo(
  grupoId: string,
  modulos: readonly ModuloContenido[],
): Promise<Record<string, boolean>> {
  const porModulo = await coleccionesDeGrupoPorModulo(grupoId, modulos);
  return Object.fromEntries(modulos.map((m) => [m, porModulo[m].length > 0]));
}

/**
 * Ids de las colecciones del grupo con cada módulo encendido, con UNA lectura.
 *
 * Hace falta cuando no basta el sí/no: Ejercicios y Diagramas se resuelven por
 * colección contra TODOS los grupos del alumno, y el menú de un grupo tiene que
 * quedarse solo con las colecciones de ESE grupo.
 */
export async function coleccionesDeGrupoPorModulo(
  grupoId: string,
  modulos: readonly ModuloContenido[],
): Promise<Record<string, string[]>> {
  const query = new Parse.Query('Grupo');
  query.equalTo('exists' as any, true as any);
  query.include('colecciones' as any);
  let grupo: Parse.Object;
  try {
    grupo = await query.get(grupoId, { useMasterKey: true });
  } catch {
    return Object.fromEntries(modulos.map((m) => [m, []]));
  }
  const cols = ((grupo.get('colecciones') ?? []) as Parse.Object[])
    .filter((c) => c && c.get('exists') !== false);
  const apagados = grupo.get('modulosDeshabilitados') as Record<string, string[]> | undefined;

  return Object.fromEntries(
    modulos.map((m) => [m, cols.filter((c) => moduloHabilitado(apagados, c.id!, m)).map((c) => c.id!)]),
  );
}
