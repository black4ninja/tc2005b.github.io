import type { Request, Response } from 'express';
import Parse from 'parse/node';
import bcrypt from 'bcryptjs';
import { ActividadEvaluacionAlumno } from '../models/ActividadEvaluacionAlumno.js';
import { CompetenciaAlumno, ordenarComoElCatalogo } from '../models/CompetenciaAlumno.js';
import { IndicacionMalla } from '../models/IndicacionMalla.js';
import { PlanEvaluacion } from '../models/PlanEvaluacion.js';
import { AppUser } from '../models/AppUser.js';
import { Grupo } from '../models/Grupo.js';
import { GrupoAlumno } from '../models/GrupoAlumno.js';
import { validarPerfil } from '../models/campos-perfil.js';
import { getVinculoConGrupoActivo, olvidarGruposDeAlumno } from '../services/grupo-alumno.service.js';
import { coleccionesDeGrupo, moduloActivoEnGrupo, coleccionesDeGrupoPorModulo, herramientasDeGrupo } from '../services/grupo-colecciones.service.js';
import { grupoTieneCalculadora } from '../services/calculadora.service.js';
import { getColeccionesPermitidas, coleccionesPorPermisoIndividual } from '../services/contenidos.service.js';
import { coleccionesConEjerciciosPublicados } from '../services/ejercicios-alumno.service.js';
import { coleccionesConDiagramasPublicados } from '../services/diagramas-alumno.service.js';
import { tieneScrumPersonal } from '../services/scrum-acceso.service.js';
import { evidenciasDeAlumno } from '../services/evidencias.service.js';
import { competenciasDelBanco } from './agenda-entrevistas.controller.js';
import { citaParaEvidencia } from '../services/agenda-entrevistas.service.js';
import { BaseModel } from '../models/BaseModel.js';
import { registrarLog } from '../models/AuditLog.js';
import { sanitizarUrlHref } from '../utils/url.js';
import { ordenarWikisPorGrupo } from '../utils/orden-wikis.js';

/** Tope de evidencias de la malla por competencia: sin él, pegar enlaces no tiene fondo. */
const MAX_EVIDENCIAS_MALLA = 30;

/**
 * Corta con 404 si el grupo no comparte ese módulo con sus alumnos. 404 y no 403
 * a propósito: para el alumno ese contenido no existe, igual que responde el
 * visor de Contenidos cuando la colección no le toca.
 */
async function moduloDisponible(
  grupoId: string,
  modulo: 'competencias' | 'actividades',
  res: Response,
): Promise<boolean> {
  if (await moduloActivoEnGrupo(grupoId, modulo)) return true;
  res.status(404).json({ status: 'error', message: 'Esta sección no está disponible en tu grupo' });
  return false;
}

/**
 * Campos del perfil que este grupo NO pide. El pointer que devuelve
 * `validateAlumnoInGrupo` viene sin datos, así que hay que traerlo.
 */
async function camposApagadosDelGrupo(grupoId: string): Promise<string[]> {
  const q = new Parse.Query<Grupo>('Grupo');
  const grupo = await q.get(grupoId, { useMasterKey: true });
  return grupo.getCamposPerfilDeshabilitados();
}

/* ------------------------------------------------------------------ */
/*  Helper: validate alumno belongs to grupo                           */
/* ------------------------------------------------------------------ */

async function validateAlumnoInGrupo(
  req: Request,
  res: Response,
): Promise<Grupo | null> {
  const { grupoId } = req.params;
  const alumnoId = (req as any).appUser?.id;

  if (!alumnoId || !grupoId) {
    res.status(400).json({ status: 'error', message: 'Datos incompletos' });
    return null;
  }

  const grupoPointer = Parse.Object.extend('Grupo').createWithoutData(grupoId) as Grupo;
  const link = await getVinculoConGrupoActivo(alumnoId, grupoId);

  if (!link) {
    res.status(403).json({ status: 'error', message: 'No perteneces a este grupo' });
    return null;
  }

  return grupoPointer;
}

/**
 * Igual que `validateAlumnoInGrupo`, pero devuelve TAMBIÉN el vínculo que la
 * validación ya trajo de la BD. Para quien necesita leer algo de él (el menú lee
 * `perfilCompleto`) y si no repetiría la misma consulta.
 *
 * Va como función aparte y no como variable compartida de módulo: el servidor
 * atiende varias peticiones a la vez, y un `let` global haría que un alumno
 * acabara leyendo el vínculo de otro.
 */
async function validateAlumnoInGrupoConLink(
  req: Request,
  res: Response,
): Promise<{ grupo: Grupo; link: GrupoAlumno } | null> {
  const { grupoId } = req.params;
  const alumnoId = (req as any).appUser?.id;

  if (!alumnoId || !grupoId) {
    res.status(400).json({ status: 'error', message: 'Datos incompletos' });
    return null;
  }

  const grupoPointer = Parse.Object.extend('Grupo').createWithoutData(grupoId) as Grupo;
  const link = await getVinculoConGrupoActivo(alumnoId, grupoId);

  if (!link) {
    res.status(403).json({ status: 'error', message: 'No perteneces a este grupo' });
    return null;
  }

  return { grupo: grupoPointer, link };
}

/* ------------------------------------------------------------------ */
/*  GET /alumno/grupos/:grupoId/malla                                  */
/* ------------------------------------------------------------------ */

export async function getMyMalla(req: Request, res: Response): Promise<void> {
  try {
    const grupoPointer = await validateAlumnoInGrupo(req, res);
    if (!grupoPointer) return;
    if (!(await moduloDisponible(grupoPointer.id, 'actividades', res))) return;

    const alumnoId = (req as any).appUser.id;
    const alumnoPointer = Parse.Object.extend('AppUser').createWithoutData(alumnoId) as AppUser;

    // Fetch alumno data
    const alumnoQuery = new Parse.Query<AppUser>('AppUser');
    const alumno = await alumnoQuery.get(alumnoId, { useMasterKey: true });

    // Fetch actividades del alumno en este grupo
    const actQuery = new Parse.Query<ActividadEvaluacionAlumno>('ActividadEvaluacionAlumno');
    actQuery.equalTo('exists' as any, true as any);
    actQuery.equalTo('grupo' as any, grupoPointer as any);
    actQuery.equalTo('alumno' as any, alumnoPointer as any);
    actQuery.include('actividadGrupo' as any);
    actQuery.ascending('orden');
    actQuery.limit(1000);
    const actividades = await actQuery.find({ useMasterKey: true });

    res.json({
      status: 'ok',
      actividades: actividades.map((a) => a.toSafeJSON()),
      alumno: {
        id: alumno.id,
        name: alumno.get('name') ?? '',
        email: alumno.get('email') ?? '',
      },
    });
  } catch (error) {
    res.status(500).json({ status: 'error', message: 'Error al obtener malla' });
  }
}

/* ------------------------------------------------------------------ */
/*  GET /alumno/grupos/:grupoId/plan-evaluacion                        */
/* ------------------------------------------------------------------ */

export async function getMyPlanEvaluacion(req: Request, res: Response): Promise<void> {
  try {
    const grupoPointer = await validateAlumnoInGrupo(req, res);
    if (!grupoPointer) return;
    if (!(await moduloDisponible(grupoPointer.id, 'actividades', res))) return;

    const { grupoId } = req.params;

    const query = new Parse.Query<PlanEvaluacion>('PlanEvaluacion');
    query.equalTo('exists' as any, true as any);
    query.equalTo('grupo', Grupo.createWithoutData(grupoId) as any);
    const plan = await query.first({ useMasterKey: true });

    if (!plan) {
      res.json({ status: 'ok', plan: null });
      return;
    }

    res.json({ status: 'ok', plan: plan.toSafeJSON() });
  } catch (error) {
    res.status(500).json({ status: 'error', message: 'Error al obtener plan de evaluación' });
  }
}

/* ------------------------------------------------------------------ */
/*  PUT /alumno/grupos/:grupoId/malla/:actividadId                     */
/* ------------------------------------------------------------------ */

export async function updateMyActividad(req: Request, res: Response): Promise<void> {
  try {
    const grupoPointer = await validateAlumnoInGrupo(req, res);
    if (!grupoPointer) return;
    if (!(await moduloDisponible(grupoPointer.id, 'actividades', res))) return;

    const { actividadId } = req.params;
    const alumnoId = (req as any).appUser.id;
    const alumnoPointer = Parse.Object.extend('AppUser').createWithoutData(alumnoId) as AppUser;

    const query = new Parse.Query<ActividadEvaluacionAlumno>('ActividadEvaluacionAlumno');
    query.equalTo('exists' as any, true as any);
    query.equalTo('alumno' as any, alumnoPointer as any);
    query.equalTo('objectId' as any, actividadId as any);
    query.include('actividadGrupo' as any);
    const registro = await query.first({ useMasterKey: true });

    if (!registro) {
      res.status(403).json({ status: 'error', message: 'No tienes acceso a este recurso' });
      return;
    }

    // Bloquear si la actividad está congelada por el profesor
    if (registro.getActividadGrupo()?.get('congelada') === true) {
      res.status(403).json({
        status: 'error',
        message: 'Esta actividad está congelada por el profesor y no puede modificarse.',
      });
      return;
    }

    // Solo permite actualizar semanaCompletada
    const { semanaCompletada } = req.body;
    const antesSemana = registro.getSemanaCompletada();

    if (typeof semanaCompletada === 'number') {
      registro.setSemanaCompletada(semanaCompletada);

      // Auto-asignar aprendizaje ganado (excepto proyectos)
      // Si el admin ya asignó una calificación parcial (ganado > 0), no sobrescribir
      const tipo = registro.getActividadGrupo()?.get('tipo');
      const currentGanado = registro.getAprendizajeGanado();
      if (tipo !== 'proyecto') {
        if (semanaCompletada > 0 && currentGanado === 0) {
          registro.setAprendizajeGanado(registro.getAprendizajePlaneado());
        } else if (semanaCompletada === 0) {
          registro.setAprendizajeGanado(0);
        }
      }
    }

    await registro.save(null, { useMasterKey: true });

    // Audit log (fire-and-forget)
    const user = req.appUser;
    if (user && typeof semanaCompletada === 'number') {
      const { grupoId } = req.params;
      registrarLog({
        entidad: 'ActividadEvaluacionAlumno',
        entidadId: actividadId,
        grupoId: grupoId ?? '',
        alumnoId,
        usuarioId: user.id,
        usuarioNombre: user.get('name') ?? '',
        rol: 'alumno',
        accion: `Marcó semana completada: ${semanaCompletada} (antes: ${antesSemana})`,
        cambios: { semanaCompletada: { antes: antesSemana, despues: semanaCompletada } },
      }).catch(console.error);
    }

    res.json({ status: 'ok', actividad: registro.toSafeJSON() });
  } catch (error) {
    res.status(500).json({ status: 'error', message: 'Error al actualizar actividad' });
  }
}

/* ------------------------------------------------------------------ */
/*  GET /alumno/grupos/:grupoId/competencias                           */
/* ------------------------------------------------------------------ */

export async function getMyCompetencias(req: Request, res: Response): Promise<void> {
  try {
    const grupoPointer = await validateAlumnoInGrupo(req, res);
    if (!grupoPointer) return;
    if (!(await moduloDisponible(grupoPointer.id, 'competencias', res))) return;

    const alumnoId = (req as any).appUser.id;
    const alumnoPointer = Parse.Object.extend('AppUser').createWithoutData(alumnoId) as AppUser;

    // Fetch alumno data
    const alumnoQuery = new Parse.Query<AppUser>('AppUser');
    const alumno = await alumnoQuery.get(alumnoId, { useMasterKey: true });

    const query = new Parse.Query<CompetenciaAlumno>('CompetenciaAlumno');
    query.equalTo('exists' as any, true as any);
    query.equalTo('grupo' as any, grupoPointer as any);
    query.equalTo('alumno' as any, alumnoPointer as any);
    query.include('competencia' as any);
    query.limit(1000);
    // El orden lo pone el catálogo de la materia, no el campo `orden` de estas
    // filas, que nadie escribe. Ver `ordenarComoElCatalogo`.
    const competencias = ordenarComoElCatalogo(await query.find({ useMasterKey: true }));

    // Lo que entregó, repartido por competencia. Se lee del servicio de
    // evidencias y no con una consulta propia: es la misma tabla que enseña la
    // agenda, y dos consultas para lo mismo acaban con dos criterios distintos
    // sobre qué cuenta como entregado.
    const porCompetencia = new Map<string, Record<string, unknown>[]>();
    for (const e of await evidenciasDeAlumno(grupoPointer.id!, alumnoId)) {
      const id = e.getCompetencia()?.id;
      if (!id) continue;
      const ya = porCompetencia.get(id);
      if (ya) ya.push(e.toSafeJSON());
      else porCompetencia.set(id, [e.toSafeJSON()]);
    }

    // Con Preguntas encendido, el 1 y el 2 de la malla son INTENTOS de entrevista
    // (el 2.º reemplaza al 1.º); sin él son periodos del curso y cuentan los dos.
    // La pantalla necesita saberlo para decir cuál cuenta.
    const porIntentos = await moduloActivoEnGrupo(grupoPointer.id!, 'preguntas');

    // Para el formulario de evidencias: las competencias que se evalúan por
    // entrevista guardan sus evidencias como las de la agenda —con hora, y
    // pegadas a la próxima cita para juzgar la antelación—; las demás, en la
    // malla. Y de las primeras, cuándo es esa próxima cita, para poder avisar.
    const deEntrevista = new Set(
      porIntentos ? (await competenciasDelBanco(grupoPointer.id!)).map((c) => c.id) : [],
    );
    const citasQ = new Parse.Query('CitaEntrevista');
    citasQ.equalTo('exists' as any, true as any);
    citasQ.equalTo('grupo' as any, grupoPointer as any);
    citasQ.equalTo('alumno' as any, alumnoPointer as any);
    citasQ.limit(200);
    const misCitas = deEntrevista.size > 0 ? await citasQ.find({ useMasterKey: true }) : [];
    const ahora = new Date();
    function proximaEntrevista(competenciaId: string): string | null {
      const suyas = misCitas
        .filter((c) => c.get('competencia')?.id === competenciaId)
        .map((c) => ({ id: c.id!, inicio: c.get('inicio') as Date }));
      const id = citaParaEvidencia(suyas, ahora);
      return id ? (suyas.find((c) => c.id === id)!.inicio.toISOString()) : null;
    }

    res.json({
      status: 'ok',
      porIntentos,
      competencias: competencias.map((c) => ({
        ...c.toSafeJSON(),
        // Aparte de `evidencias`, que son las URLs sueltas que la malla ya
        // guardaba: estas son las de las entrevistas, con su hora.
        entregas: porCompetencia.get(c.getCompetencia()?.id ?? '') ?? [],
        conEntrevista: deEntrevista.has(c.getCompetencia()?.id ?? ''),
        proximaEntrevista: deEntrevista.has(c.getCompetencia()?.id ?? '')
          ? proximaEntrevista(c.getCompetencia()!.id!)
          : null,
      })),
      alumno: {
        id: alumno.id,
        name: alumno.get('name') ?? '',
        email: alumno.get('email') ?? '',
      },
    });
  } catch (error) {
    res.status(500).json({ status: 'error', message: 'Error al obtener competencias' });
  }
}

/* ------------------------------------------------------------------ */
/*  PUT /alumno/grupos/:grupoId/competencias/:compAlumnoId             */
/* ------------------------------------------------------------------ */

export async function updateMyCompetenciaEvidencias(req: Request, res: Response): Promise<void> {
  try {
    const grupoPointer = await validateAlumnoInGrupo(req, res);
    if (!grupoPointer) return;
    if (!(await moduloDisponible(grupoPointer.id, 'competencias', res))) return;

    const { compAlumnoId } = req.params;
    const alumnoId = (req as any).appUser.id;
    const alumnoPointer = Parse.Object.extend('AppUser').createWithoutData(alumnoId) as AppUser;

    const query = new Parse.Query<CompetenciaAlumno>('CompetenciaAlumno');
    query.equalTo('exists' as any, true as any);
    query.equalTo('alumno' as any, alumnoPointer as any);
    query.equalTo('objectId' as any, compAlumnoId as any);
    const registro = await query.first({ useMasterKey: true });

    if (!registro) {
      res.status(403).json({ status: 'error', message: 'No tienes acceso a este recurso' });
      return;
    }

    // Solo permite actualizar evidencias
    const { evidencias } = req.body;
    if (Array.isArray(evidencias)) {
      // Validate all items are strings
      const valid = evidencias.every((e: unknown) => typeof e === 'string');
      if (!valid) {
        res.status(400).json({ status: 'error', message: 'Todas las evidencias deben ser URLs válidas' });
        return;
      }
      // Las NUEVAS tienen que ser http(s): el profesor las abre como enlace, y
      // un `javascript:` ahí se ejecutaría en su sesión. Las que ya estaban se
      // dejan pasar tal cual para no bloquear a quien guardó algo antes.
      const yaEstaban = new Set(registro.getEvidencias());
      const nuevas = (evidencias as string[]).filter((e) => !yaEstaban.has(e));
      if (nuevas.some((e) => !sanitizarUrlHref(e) || e.length > 2000)) {
        res.status(400).json({ status: 'error', message: 'Pon un enlace que empiece por http:// o https://' });
        return;
      }
      if (evidencias.length > MAX_EVIDENCIAS_MALLA) {
        res.status(400).json({ status: 'error', message: `Como mucho ${MAX_EVIDENCIAS_MALLA} evidencias por competencia` });
        return;
      }
      registro.setEvidencias(evidencias);
    }

    await registro.save(null, { useMasterKey: true });

    // Re-fetch with include to return full data
    const fetchQuery = new Parse.Query<CompetenciaAlumno>('CompetenciaAlumno');
    fetchQuery.include('competencia' as any);
    const updated = await fetchQuery.get(registro.id, { useMasterKey: true });

    res.json({ status: 'ok', competencia: updated.toSafeJSON() });
  } catch (error) {
    res.status(500).json({ status: 'error', message: 'Error al actualizar evidencias' });
  }
}

/* ------------------------------------------------------------------ */
/*  GET /alumno/grupos/:grupoId/perfil                                 */
/* ------------------------------------------------------------------ */

/**
 * GET /alumno/grupos/:grupoId/menu — TODO lo que el menú del alumno necesita
 * para pintarse una sola vez.
 *
 * Antes el sidebar lo sacaba de cinco peticiones sueltas (perfil, módulos,
 * colecciones, ejercicios, diagramas), cada una desde su propio efecto. Como
 * tardan entre medio segundo y segundo y medio, el menú se pintaba por etapas y
 * los ítems aparecían y desaparecían mientras llegaban las respuestas.
 *
 * Aquí se resuelve lo mismo en paralelo y en un viaje. Se reutilizan los helpers
 * de siempre, no copias: el alcance de cada dato no cambia. Ojo con eso —
 * `colecciones`, `ejercicios` y `diagramas` son de TODOS los grupos del alumno
 * (así funciona el visor), mientras que `modulos` y `perfilCompleto` son de ESTE
 * grupo.
 */
export async function getMyMenu(req: Request, res: Response): Promise<void> {
  try {
    // Con vínculo: `perfilCompleto` sale de él y así no se consulta dos veces.
    const validado = await validateAlumnoInGrupoConLink(req, res);
    if (!validado) return;
    const { grupo: grupoPointer, link } = validado;

    const user = (req as any).appUser as AppUser;

    // Los dos módulos salen de UNA lectura del grupo: preguntarlos por separado
    // traía el mismo grupo con sus colecciones dos veces.
    const [
      porModulo, herramientas, conCalculadora, permitidas, wikisDelGrupo, ejerciciosDelAlumno, diagramasDelAlumno, ejerciciosPropios, diagramasPropios,
    ] = await Promise.all([
      coleccionesDeGrupoPorModulo(grupoPointer.id, [
        'competencias', 'actividades', 'preguntas', 'ejercicios', 'diagramas',
      ]),
      herramientasDeGrupo(grupoPointer.id),
      grupoTieneCalculadora(grupoPointer.id),
      getColeccionesPermitidas(user),
      coleccionesDeGrupo(grupoPointer.id, 'documentacion'),
      coleccionesConEjerciciosPublicados(user),
      coleccionesConDiagramasPublicados(user),
      coleccionesPorPermisoIndividual(user.id, 'ejercicios'),
      coleccionesPorPermisoIndividual(user.id, 'diagramas'),
    ]);
    const modulos: Record<string, boolean> = Object.fromEntries(Object.entries(porModulo).map(([m, ids]) => [m, ids.length > 0]));
    // Scrum y Happiness Door son herramientas del grupo, no de una materia.
    modulos.scrum = herramientas.includes('scrum');
    modulos.happiness = herramientas.includes('happiness');
    // La calculadora solo sale si alguna materia del grupo tiene plan.
    modulos.calculadora = conCalculadora;
    // Ejercicios y Diagramas se resuelven contra TODOS los grupos del alumno: el
    // menú de este grupo se queda con las colecciones que lo tienen encendido
    // AQUÍ. Sin el filtro, un alumno con otro grupo que sí los usa los veía
    // también en un grupo que los tiene apagados.
    // Las que se le abrieron a ÉL por permiso individual no son de ningún grupo
    // y se le ofrecen en todos.
    const delGrupo = <T extends { id: string }>(lista: T[], modulo: string, propias: Parse.Object[]) =>
      lista.filter((c) => porModulo[modulo].includes(c.id) || propias.some((p) => p.id === c.id));
    const ejercicios = delGrupo(ejerciciosDelAlumno, 'ejercicios', ejerciciosPropios);
    const diagramas = delGrupo(diagramasDelAlumno, 'diagramas', diagramasPropios);
    const competencias = modulos.competencias === true;
    const actividades = modulos.actividades === true;
    // El alumno no ve nada del módulo "Preguntas" salvo UNA cosa: la agenda,
    // donde elige su hora. De ahí sale el orden de las entrevistas.
    const preguntas = modulos.preguntas === true;
    // Este SÍ le añade una pantalla al alumno: el tablero kanban de su equipo.
    const scrum = modulos.scrum === true;
    // Happiness Door: el alumno escribe y relee SUS entradas; el tablero, no.
    const happiness = modulos.happiness === true;
    // Las wikis del grupo abierto, primero: el enlace directo del menú lleva a
    // la primera, y antes podía ser la de OTRO grupo del alumno.
    const colecciones = ordenarWikisPorGrupo(permitidas, wikisDelGrupo.map((c) => c.id!));

    res.json({
      status: 'ok',
      menu: {
        // `malla` sale del mismo interruptor que las actividades: es de donde se
        // estampa. Se nombra aparte para que el consumidor no tenga que saberlo.
        modulos: { competencias, actividades, malla: actividades, preguntas, scrum, happiness },
        perfilCompleto: link.getPerfilCompleto(),
        coleccionSlug: colecciones[0]?.slug ?? null,
        // Todas, para que con más de una el menú las ofrezca por separado.
        wikis: colecciones.map(({ slug, clave, nombre }) => ({ slug, clave, nombre })),
        ejerciciosSlug: ejercicios[0]?.slug ?? null,
        diagramasSlug: diagramas[0]?.slug ?? null,
      },
    });
  } catch (error) {
    res.status(500).json({ status: 'error', message: 'Error al obtener el menú' });
  }
}

/**
 * PUT /alumno/grupos/:grupoId/activo — recuerda que este es el grupo con el que
 * el alumno estaba trabajando, para reabrirle el panel donde lo dejó.
 *
 * Pasa por `validateAlumnoInGrupo`, así que solo puede apuntar a un grupo suyo:
 * aunque es solo una preferencia, dejar escribir cualquier id sería dejar que
 * el cliente meta basura en el usuario.
 */
export async function setMyGrupoActivo(req: Request, res: Response): Promise<void> {
  try {
    const grupoPointer = await validateAlumnoInGrupo(req, res);
    if (!grupoPointer) return;

    const user = (req as any).appUser as AppUser;
    // Ya es el suyo: nada que escribir.
    if (user.getUltimoGrupoId() === grupoPointer.id) {
      res.json({ status: 'ok' });
      return;
    }

    const query = new Parse.Query<AppUser>('AppUser');
    const alumno = await query.get(user.id, { useMasterKey: true });
    alumno.setUltimoGrupoId(grupoPointer.id);
    await alumno.save(null, { useMasterKey: true });

    res.json({ status: 'ok' });
  } catch (error) {
    res.status(500).json({ status: 'error', message: 'Error al guardar el grupo activo' });
  }
}

export async function getMyPerfil(req: Request, res: Response): Promise<void> {
  try {
    const grupoPointer = await validateAlumnoInGrupo(req, res);
    if (!grupoPointer) return;

    const alumnoId = (req as any).appUser.id;
    const alumnoPointer = Parse.Object.extend('AppUser').createWithoutData(alumnoId) as AppUser;

    const query = new Parse.Query<GrupoAlumno>('GrupoAlumno');
    query.equalTo('exists' as any, true as any);
    query.equalTo('active' as any, true as any);
    query.equalTo('alumno' as any, alumnoPointer as any);
    query.equalTo('grupo' as any, grupoPointer as any);
    const link = await query.first({ useMasterKey: true });

    if (!link) {
      res.status(404).json({ status: 'error', message: 'GrupoAlumno no encontrado' });
      return;
    }

    res.json({
      status: 'ok',
      perfil: {
        experiencia: link.getExperiencia(),
        expectativas: link.getExpectativas(),
        compromiso: link.getCompromiso(),
        repositorioIndividual: link.getRepositorioIndividual(),
        situacionesEspeciales: link.getSituacionesEspeciales(),
        perfilCompleto: link.getPerfilCompleto(),
        // Para que el formulario esconda lo que este grupo no pide (y no lo exija).
        camposDeshabilitados: await camposApagadosDelGrupo(grupoPointer.id),
      },
    });
  } catch (error) {
    res.status(500).json({ status: 'error', message: 'Error al obtener perfil' });
  }
}

/* ------------------------------------------------------------------ */
/*  PUT /alumno/grupos/:grupoId/perfil                                 */
/* ------------------------------------------------------------------ */

export async function updateMyPerfil(req: Request, res: Response): Promise<void> {
  try {
    const grupoPointer = await validateAlumnoInGrupo(req, res);
    if (!grupoPointer) return;

    const alumnoId = (req as any).appUser.id;
    const alumnoPointer = Parse.Object.extend('AppUser').createWithoutData(alumnoId) as AppUser;

    const query = new Parse.Query<GrupoAlumno>('GrupoAlumno');
    query.equalTo('exists' as any, true as any);
    query.equalTo('active' as any, true as any);
    query.equalTo('alumno' as any, alumnoPointer as any);
    query.equalTo('grupo' as any, grupoPointer as any);
    const link = await query.first({ useMasterKey: true });

    if (!link) {
      res.status(404).json({ status: 'error', message: 'GrupoAlumno no encontrado' });
      return;
    }

    const { experiencia, expectativas, compromiso, repositorioIndividual, situacionesEspeciales } = req.body;

    // La validación vive en `campos-perfil.ts` y se salta los campos que este
    // grupo tiene apagados: si no se piden, no pueden bloquear el perfil.
    const apagados = await camposApagadosDelGrupo(grupoPointer.id);
    const errors = validarPerfil(
      { experiencia, expectativas, compromiso, repositorioIndividual, situacionesEspeciales },
      apagados,
    );

    if (Object.keys(errors).length > 0) {
      res.status(400).json({ status: 'error', message: 'Errores de validación', errors });
      return;
    }

    // Solo se guardan los campos que el grupo pide. Un campo apagado conserva lo
    // que ya tuviera (si el grupo vuelve a pedirlo, no se ha perdido nada).
    if (!apagados.includes('experiencia')) link.setExperiencia(experiencia.trim());
    if (!apagados.includes('expectativas')) link.setExpectativas(expectativas.trim());
    if (!apagados.includes('compromiso')) link.setCompromiso(compromiso.trim());
    if (!apagados.includes('repositorioIndividual')) link.setRepositorioIndividual(repositorioIndividual.trim());
    if (!apagados.includes('situacionesEspeciales')) link.setSituacionesEspeciales(situacionesEspeciales.trim());
    link.setPerfilCompleto(true);

    await link.save(null, { useMasterKey: true });
    // El perfil completo viaja en la lista de grupos que se guarda un instante.
    olvidarGruposDeAlumno(link.getAlumno()?.id ?? '');

    res.json({
      status: 'ok',
      perfil: {
        experiencia: link.getExperiencia(),
        expectativas: link.getExpectativas(),
        compromiso: link.getCompromiso(),
        repositorioIndividual: link.getRepositorioIndividual(),
        situacionesEspeciales: link.getSituacionesEspeciales(),
        perfilCompleto: link.getPerfilCompleto(),
      },
    });
  } catch (error) {
    res.status(500).json({ status: 'error', message: 'Error al actualizar perfil' });
  }
}

/* ------------------------------------------------------------------ */
/*  PUT /alumno/grupos/:grupoId/cambiar-password                       */
/* ------------------------------------------------------------------ */

export async function changeMyPassword(req: Request, res: Response): Promise<void> {
  try {
    const grupoPointer = await validateAlumnoInGrupo(req, res);
    if (!grupoPointer) return;
  } catch (error) {
    res.status(500).json({ status: 'error', message: 'Error al cambiar contraseña' });
    return;
  }
  await changeMyPasswordSinGrupo(req, res);
}

/**
 * PUT /alumno/cambiar-password — la misma operación, sin pasar por un grupo.
 *
 * La contraseña es de la CUENTA, no del vínculo con un grupo. Hace falta para el
 * alumno que entra sin grupo activo (solo con wikis por permiso individual): si
 * no, se quedaría para siempre con la contraseña que le asignamos.
 */
export async function changeMyPasswordSinGrupo(req: Request, res: Response): Promise<void> {
  try {
    const { newPassword, confirmPassword } = req.body ?? {};

    if (!newPassword || typeof newPassword !== 'string') {
      res.status(400).json({ status: 'error', message: 'La contraseña es requerida' });
      return;
    }
    if (newPassword.length < 8) {
      res.status(400).json({ status: 'error', message: 'La contraseña debe tener al menos 8 caracteres' });
      return;
    }
    if (newPassword !== confirmPassword) {
      res.status(400).json({ status: 'error', message: 'Las contraseñas no coinciden' });
      return;
    }

    const alumnoId = (req as any).appUser.id;
    const alumnoQuery = new Parse.Query<AppUser>('AppUser');
    const alumno = await alumnoQuery.get(alumnoId, { useMasterKey: true });

    const hash = await bcrypt.hash(newPassword, 10);
    alumno.set('passwordHash', hash);
    // La eligió la persona: se levanta la marca de "contraseña de fábrica" para
    // no volver a exigirle el cambio al entrar a otro grupo.
    alumno.setPasswordAsignada(false);
    await alumno.save(null, { useMasterKey: true });

    res.json({ status: 'ok', message: 'Contraseña actualizada exitosamente' });
  } catch (error) {
    res.status(500).json({ status: 'error', message: 'Error al cambiar contraseña' });
  }
}

/**
 * GET /alumno/wikis — las wikis que el alumno puede leer, sin pasar por un grupo.
 *
 * Es el menú del alumno SIN grupo activo: el que entra solo porque se le abrió
 * algo por permiso individual. Sale de las mismas funciones que el visor y que
 * los ejercicios y diagramas, así que el menú no puede ofrecer algo que luego
 * no abra. Ejercicios y diagramas salen solo si la colección tiene alguno
 * publicado.
 */
export async function getMisWikis(req: Request, res: Response): Promise<void> {
  try {
    const user = (req as any).appUser as AppUser;
    const [wikis, ejercicios, diagramas, scrumPersonal] = await Promise.all([
      getColeccionesPermitidas(user),
      coleccionesConEjerciciosPublicados(user),
      coleccionesConDiagramasPublicados(user),
      tieneScrumPersonal(user.id),
    ]);
    const breve = ({ slug, clave, nombre }: { slug: string; clave: string | null; nombre: string }) => ({ slug, clave, nombre });
    res.json({
      status: 'ok',
      wikis: wikis.map(breve),
      ejercicios: ejercicios.map(breve),
      diagramas: diagramas.map(breve),
      // Su práctica personal de Scrum, sin grupo (`GRUPO_PERSONAL`).
      scrumPersonal,
    });
  } catch {
    res.status(500).json({ status: 'error', message: 'Error al obtener tus wikis' });
  }
}

/* ------------------------------------------------------------------ */
/*  GET /alumno/grupos/:grupoId/indicaciones-malla                     */
/* ------------------------------------------------------------------ */

/**
 * Las indicaciones de las materias que ese grupo EVALÚA.
 *
 * Antes devolvía todas las de la base sin mirar el grupo, así que un alumno de
 * TC2007B leía las trece reglas de TC2005B —cuántos intentos tiene, cuánto dura
 * su entrevista— que no son las suyas. Las reglas de evaluación son del curso,
 * no del sistema.
 *
 * El criterio son las materias de las COMPETENCIAS que se le evalúan al grupo, y
 * no las materias asignadas: un grupo de TC2007B puede llevar también TC2005B
 * por su documentación —el wiki, los laboratorios— sin que se le evalúe ni una
 * competencia de ella, y filtrando por lo asignado se le colaban sus reglas. Lo
 * que decide es de qué se le va a evaluar, que es de lo que hablan estas
 * indicaciones.
 *
 * Sin competencias en la malla, la lista viene vacía y la pantalla no enseña el
 * bloque, que es lo correcto: unas reglas para «leer antes de evaluar» sin nada
 * que evaluar no dicen nada.
 */
export async function getIndicacionesMalla(req: Request, res: Response): Promise<void> {
  const { grupoId } = req.params;
  try {
    // De qué materias son las competencias que este grupo evalúa. Se mira el
    // GRUPO y no el alumno concreto: las reglas son las mismas para toda la
    // clase, y así no cambian según lo que a uno le hayan cargado ya.
    const qComp = new Parse.Query('CompetenciaAlumno');
    qComp.equalTo('grupo' as any, Grupo.createWithoutData(grupoId) as any);
    qComp.equalTo('exists' as any, true as any);
    qComp.include('competencia.coleccion' as any);
    qComp.limit(1000);
    const competenciasDelGrupo = await qComp.find({ useMasterKey: true });

    const colecciones = new Map<string, Parse.Object>();
    for (const ca of competenciasDelGrupo) {
      const col = (ca.get('competencia') as Parse.Object | undefined)?.get('coleccion') as
        | Parse.Object
        | undefined;
      if (col && col.get('exists') !== false) colecciones.set(col.id!, col);
    }

    if (colecciones.size === 0) {
      res.json({ status: 'ok', indicaciones: [] });
      return;
    }

    const query = new Parse.Query<IndicacionMalla>('IndicacionMalla');
    query.equalTo('exists' as any, true as any);
    query.containedIn('coleccion' as any, [...colecciones.values()] as any);
    query.include('coleccion' as any);
    query.descending('createdAt');
    const indicaciones = await query.find({ useMasterKey: true });

    res.json({
      status: 'ok',
      indicaciones: indicaciones.map((i) => i.toSafeJSON()),
    });
  } catch (error) {
    res.status(500).json({ status: 'error', message: 'Error al obtener indicaciones' });
  }
}
