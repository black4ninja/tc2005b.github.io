import type { Request, Response } from 'express';
import Parse from 'parse/node';
import { CompetenciaAlumno, ordenarComoElCatalogo } from '../models/CompetenciaAlumno.js';
import { Competencia } from '../models/Competencia.js';
import { AppUser } from '../models/AppUser.js';
import { Grupo } from '../models/Grupo.js';
import { getAlumnosDeGrupo, findGrupoAlumnoLink } from '../services/grupo-alumno.service.js';
import { scopeGrupo } from '../services/grupo-admin.service.js';
import { competenciasDeGrupo, moduloActivoEnGrupo } from '../services/grupo-colecciones.service.js';
import { celdaResumen } from '../services/competencias-resumen.js';
import { esPenalizacion, PENALIZACION_VALOR, sumarPuntosCompetencias } from '@tc2005b/evaluacion';
import { registrarLog } from '../models/AuditLog.js';

export async function crearCompetenciasAlumno(req: Request, res: Response): Promise<void> {
  const { grupoId } = req.params;

  try {
    const grupoPointer = Parse.Object.extend('Grupo').createWithoutData(grupoId) as Grupo;

    // La malla se materializa SOLO con las competencias de las colecciones del
    // grupo. Antes se usaba la lista global: todos los grupos recibían todas las
    // competencias, incluso las de otra materia.
    const { competencias, sinColecciones } = await competenciasDeGrupo(grupoId);

    // Los dos vacíos se distinguen a propósito: "el grupo no tiene materia" y
    // "la materia no tiene competencias" son problemas distintos, y un mensaje
    // genérico manda al admin a buscar en el sitio equivocado.
    if (sinColecciones) {
      res.status(400).json({
        status: 'error',
        message: 'El grupo no tiene colecciones asignadas: asígnale una materia en Editar Grupo para poder crear su malla.',
      });
      return;
    }
    if (competencias.length === 0) {
      res.status(404).json({
        status: 'error',
        message: 'Las colecciones de este grupo no tienen competencias activas.',
      });
      return;
    }

    // Fetch alumnos activos del grupo vía GrupoAlumno
    const alumnos = await getAlumnosDeGrupo(grupoId);

    if (alumnos.length === 0) {
      res.status(404).json({ status: 'error', message: 'No hay alumnos activos en el grupo' });
      return;
    }

    let created = 0;
    let skipped = 0;
    const toSave: CompetenciaAlumno[] = [];

    for (const item of alumnos) {
      const alumno = item.alumno;
      const countQuery = new Parse.Query<CompetenciaAlumno>('CompetenciaAlumno');
      countQuery.equalTo('exists' as any, true as any);
      countQuery.equalTo('alumno' as any, alumno as any);
      countQuery.equalTo('grupo' as any, grupoPointer as any);
      const count = await countQuery.count({ useMasterKey: true });

      if (count > 0) {
        skipped++;
        continue;
      }

      for (const comp of competencias) {
        const registro = new CompetenciaAlumno().initDefaults();
        registro.setGrupo(grupoPointer);
        registro.setAlumno(alumno);
        registro.setCompetencia(comp);
        // Numérico: con `'0'` Parse rechazaba el lote entero y «Crear mallas»
        // no funcionaba en absoluto.
        registro.setValorPeriodo1(0);
        registro.setValorPeriodo2(0);
        registro.setRetroPeriodo1('');
        registro.setRetroPeriodo2('');
        toSave.push(registro);
      }
      created++;
    }

    if (toSave.length > 0) {
      await Parse.Object.saveAll(toSave, { useMasterKey: true });
    }

    res.status(201).json({ status: 'ok', created, skipped });
  } catch (error: any) {
    console.error('[crearCompetenciasAlumno] Error:', error?.message ?? error);
    console.error('[crearCompetenciasAlumno] Stack:', error?.stack);
    res.status(500).json({ status: 'error', message: 'Error al crear competencias de alumnos', detail: error?.message });
  }
}

export async function getCompetenciasStatus(req: Request, res: Response): Promise<void> {
  const { grupoId } = req.params;

  try {
    const grupoPointer = Parse.Object.extend('Grupo').createWithoutData(grupoId) as Grupo;

    // Fetch alumnos activos del grupo vía GrupoAlumno
    const alumnos = await getAlumnosDeGrupo(grupoId);

    let alumnosConCompetencias = 0;
    let alumnosSinCompetencias = 0;

    for (const item of alumnos) {
      const alumno = item.alumno;
      const countQuery = new Parse.Query<CompetenciaAlumno>('CompetenciaAlumno');
      countQuery.equalTo('exists' as any, true as any);
      countQuery.equalTo('alumno' as any, alumno as any);
      countQuery.equalTo('grupo' as any, grupoPointer as any);
      const count = await countQuery.count({ useMasterKey: true });

      if (count > 0) {
        alumnosConCompetencias++;
      } else {
        alumnosSinCompetencias++;
      }
    }

    res.json({
      status: 'ok',
      totalAlumnos: alumnos.length,
      alumnosConCompetencias,
      alumnosSinCompetencias,
    });
  } catch (error) {
    res.status(500).json({ status: 'error', message: 'Error al obtener estado de competencias' });
  }
}

/**
 * GET /admin/grupos/:grupoId/competencias-alumno/puntos — cuántos puntos de
 * competencias lleva cada alumno del grupo, para la columna de la lista.
 *
 * Una sola consulta para todo el grupo en vez de una por alumno: la lista
 * tiene 30–40 filas y pedir la malla de cada uno la haría tardar segundos.
 * El cálculo es el del paquete (`sumarPuntosCompetencias`), el mismo que pinta
 * el modal de competencias, así que la lista y el modal no pueden diferir.
 */
export async function getPuntosCompetenciasGrupo(req: Request, res: Response): Promise<void> {
  const { grupoId } = req.params;

  try {
    const grupoPointer = Parse.Object.extend('Grupo').createWithoutData(grupoId) as Grupo;
    const query = new Parse.Query<CompetenciaAlumno>('CompetenciaAlumno');
    query.equalTo('exists' as any, true as any);
    query.equalTo('grupo' as any, grupoPointer as any);
    // Los puntos viven en el catálogo: sin el include todo pesaría 0.
    query.include('competencia' as any);
    query.limit(10000);
    const registros = await query.find({ useMasterKey: true });

    const porAlumno = new Map<string, Array<Record<string, unknown>>>();
    for (const r of registros) {
      const alumnoId = r.getAlumno()?.id;
      if (!alumnoId) continue;
      if (!porAlumno.has(alumnoId)) porAlumno.set(alumnoId, []);
      porAlumno.get(alumnoId)!.push(r.toSafeJSON());
    }

    res.json({
      status: 'ok',
      alumnos: [...porAlumno].map(([alumnoId, comps]) => ({
        alumnoId,
        ...sumarPuntosCompetencias(comps),
      })),
    });
  } catch (error) {
    res.status(500).json({ status: 'error', message: 'Error al calcular los puntos de competencias' });
  }
}

/**
 * GET /admin/grupos/:grupoId/competencias-alumno/resumen — la matriz de solo
 * lectura alumno × competencia, con lo que vale HOY cada una.
 *
 * Una sola consulta para todo el grupo, como la de puntos. No manda la retro
 * ni las evidencias: la pestaña solo necesita el nivel, y la retro de 30
 * alumnos por 9 competencias pesaría sin que nadie la lea aquí.
 */
export async function getResumenCompetenciasGrupo(req: Request, res: Response): Promise<void> {
  const { grupoId } = req.params;

  try {
    const grupoPointer = Parse.Object.extend('Grupo').createWithoutData(grupoId) as Grupo;
    const query = new Parse.Query<CompetenciaAlumno>('CompetenciaAlumno');
    query.equalTo('exists' as any, true as any);
    query.equalTo('grupo' as any, grupoPointer as any);
    query.include('competencia' as any);
    query.limit(10000);
    const [registros, porIntentos] = await Promise.all([
      query.find({ useMasterKey: true }),
      moduloActivoEnGrupo(grupoId, 'preguntas'),
    ]);

    // Las columnas: las competencias que de verdad tiene la malla del grupo, en
    // el orden del catálogo (el mismo que ve el alumno).
    const competencias = new Map<string, Record<string, unknown>>();
    for (const r of ordenarComoElCatalogo(registros)) {
      const comp = r.getCompetencia() as Competencia | undefined;
      if (!comp?.id || competencias.has(comp.id)) continue;
      competencias.set(comp.id, {
        id: comp.id,
        nombre: comp.getCompetencia(),
        puntos: comp.getPuntos(),
        esCalculada: comp.getEsCalculada(),
      });
    }

    const alumnos = new Map<string, Record<string, unknown>>();
    for (const r of registros) {
      const alumnoId = r.getAlumno()?.id;
      const compId = r.getCompetencia()?.id;
      if (!alumnoId || !compId) continue;
      if (!alumnos.has(alumnoId)) alumnos.set(alumnoId, {});
      alumnos.get(alumnoId)![compId] = celdaResumen(r.toSafeJSON());
    }

    res.json({
      status: 'ok',
      porIntentos,
      competencias: [...competencias.values()],
      alumnos: [...alumnos].map(([alumnoId, celdas]) => ({ alumnoId, celdas })),
    });
  } catch (error) {
    res.status(500).json({ status: 'error', message: 'Error al obtener el resumen de competencias' });
  }
}

export async function getCompetenciasAlumno(req: Request, res: Response): Promise<void> {
  const { grupoId, alumnoId } = req.params;

  try {
    // El alumno debe pertenecer a este grupo (candado profesor): si no, devolver
    // su nombre/email sería fuga de identidad de un usuario ajeno al grupo.
    const link = await findGrupoAlumnoLink(alumnoId, grupoId);
    if (!link) {
      res.status(404).json({ status: 'error', message: 'Alumno no encontrado en este grupo' });
      return;
    }

    const grupoPointer = Parse.Object.extend('Grupo').createWithoutData(grupoId) as Grupo;
    const alumnoPointer = Parse.Object.extend('AppUser').createWithoutData(alumnoId) as AppUser;

    // Fetch alumno data
    const alumnoQuery = new Parse.Query<AppUser>('AppUser');
    const alumno = await alumnoQuery.get(alumnoId, { useMasterKey: true });

    // Fetch competencias del alumno con include del pointer y dependencias
    const query = new Parse.Query<CompetenciaAlumno>('CompetenciaAlumno');
    query.equalTo('exists' as any, true as any);
    query.equalTo('grupo' as any, grupoPointer as any);
    query.equalTo('alumno' as any, alumnoPointer as any);
    query.include('competencia' as any);
    query.include('competencia.dependencias' as any);
    query.limit(1000);
    // Igual que en la pantalla del alumno: manda `Competencia.orden`.
    const competencias = ordenarComoElCatalogo(await query.find({ useMasterKey: true }));

    res.json({
      status: 'ok',
      competencias: competencias.map((c) => c.toSafeJSON()),
      alumno: {
        id: alumno.id,
        name: alumno.get('name') ?? '',
        email: alumno.get('email') ?? '',
      },
    });
  } catch (error) {
    res.status(500).json({ status: 'error', message: 'Error al obtener competencias del alumno' });
  }
}

/**
 * Recalculates all computed (esCalculada) CompetenciaAlumno records that depend
 * on the given competencia for the same alumno+grupo. Uses MIN logic:
 * - If any dependency has no value (empty/0) → leave as empty (sin evaluar)
 * - Otherwise → MIN of all dependency values
 */
async function recalcularCalculadas(
  competenciaId: string,
  alumnoPointer: Parse.Object,
  grupoPointer: Parse.Object,
): Promise<void> {
  // Find all calculated competencias that have this one as a dependency
  const compQuery = new Parse.Query<Competencia>('Competencia');
  compQuery.equalTo('exists' as any, true as any);
  compQuery.equalTo('esCalculada' as any, true as any);
  compQuery.equalTo('dependencias' as any, Parse.Object.extend('Competencia').createWithoutData(competenciaId) as any);
  compQuery.include('dependencias' as any);
  const calculadas = await compQuery.find({ useMasterKey: true });

  for (const calculada of calculadas) {
    const depIds: string[] = (calculada.getDependencias() ?? []).map((d) => d.id);
    if (depIds.length === 0) continue;

    // Get all CompetenciaAlumno records for the dependencies
    const depPointers = depIds.map((id) => Parse.Object.extend('Competencia').createWithoutData(id));
    const caQuery = new Parse.Query<CompetenciaAlumno>('CompetenciaAlumno');
    caQuery.equalTo('exists' as any, true as any);
    caQuery.equalTo('alumno' as any, alumnoPointer as any);
    caQuery.equalTo('grupo' as any, grupoPointer as any);
    caQuery.containedIn('competencia' as any, depPointers as any);
    caQuery.limit(1000);
    const depRecords = await caQuery.find({ useMasterKey: true });

    // Calculate MIN for each periodo
    for (const periodo of ['valorPeriodo1', 'valorPeriodo2'] as const) {
      const values: number[] = [];
      let allEvaluated = true;

      for (const depId of depIds) {
        const record = depRecords.find((r) => r.getCompetencia()?.id === depId);
        const rawVal = record ? record.get(periodo) : undefined;

        // '' or undefined/null = sin evaluar; 0 = Incipiente B (válido)
        if (!record || rawVal === '' || rawVal === undefined || rawVal === null) {
          allEvaluated = false;
          break;
        }
        // La sanción por conducta NO se hereda: para el mínimo vale 0, como el
        // Incipiente B que es. Si se propagara, la calculada también penalizaría
        // y el alumno perdería 60 puntos por una sola falta.
        const numVal = esPenalizacion(rawVal)
          ? 0
          : typeof rawVal === 'number'
            ? rawVal
            : Number(rawVal);
        values.push(numVal);
      }

      // Find or create the CompetenciaAlumno for the calculated competencia
      const calcQuery = new Parse.Query<CompetenciaAlumno>('CompetenciaAlumno');
      calcQuery.equalTo('exists' as any, true as any);
      calcQuery.equalTo('alumno' as any, alumnoPointer as any);
      calcQuery.equalTo('grupo' as any, grupoPointer as any);
      calcQuery.equalTo('competencia' as any, calculada as any);
      const calcRecord = await calcQuery.first({ useMasterKey: true });

      if (calcRecord) {
        const newValue = allEvaluated && values.length === depIds.length
          ? Math.min(...values)
          : '';
        calcRecord.set(periodo, newValue);
        await calcRecord.save(null, { useMasterKey: true });
      }
    }
  }
}

export async function propagarCompetencias(req: Request, res: Response): Promise<void> {
  const { grupoId } = req.params;
  const { periodoOrigen, periodoDestino, competenciaId } = req.body;

  const periodosValidos = ['valorPeriodo1', 'valorPeriodo2'];
  if (!periodosValidos.includes(periodoOrigen) || !periodosValidos.includes(periodoDestino)) {
    res.status(400).json({ status: 'error', message: 'Periodos inválidos' });
    return;
  }
  if (periodoOrigen === periodoDestino) {
    res.status(400).json({ status: 'error', message: 'El periodo origen y destino deben ser diferentes' });
    return;
  }

  try {
    const grupoPointer = Parse.Object.extend('Grupo').createWithoutData(grupoId) as Grupo;

    // Fetch CompetenciaAlumno del grupo, optionally filtered by competencia
    const query = new Parse.Query<CompetenciaAlumno>('CompetenciaAlumno');
    query.equalTo('exists' as any, true as any);
    query.equalTo('grupo' as any, grupoPointer as any);
    if (competenciaId) {
      const compPointer = Parse.Object.extend('Competencia').createWithoutData(competenciaId);
      query.equalTo('competencia' as any, compPointer as any);
    }
    query.include('competencia' as any);
    query.limit(10000);
    const registros = await query.find({ useMasterKey: true });

    let updated = 0;
    const toSave: CompetenciaAlumno[] = [];

    for (const registro of registros) {
      const comp = registro.getCompetencia();
      if (comp?.get('esCalculada') === true) continue; // skip calculadas

      const valorOrigen = registro.get(periodoOrigen);
      registro.set(periodoDestino, valorOrigen);
      toSave.push(registro);
      updated++;
    }

    if (toSave.length > 0) {
      await Parse.Object.saveAll(toSave, { useMasterKey: true });
    }

    // Recalcular calculadas para todos los alumnos
    const alumnoIds = [...new Set(registros.map(r => r.getAlumno()?.id).filter(Boolean))] as string[];
    const compIds = [...new Set(registros.map(r => r.getCompetencia()?.id).filter(Boolean))] as string[];

    for (const alumnoId of alumnoIds) {
      const alumnoPointer = Parse.Object.extend('AppUser').createWithoutData(alumnoId);
      for (const compId of compIds) {
        await recalcularCalculadas(compId, alumnoPointer, grupoPointer);
      }
    }

    res.json({ status: 'ok', updated });
  } catch (error) {
    res.status(500).json({ status: 'error', message: 'Error al propagar competencias' });
  }
}

export async function updateCompetenciaAlumno(req: Request, res: Response): Promise<void> {
  const { compAlumnoId, grupoId } = req.params;

  try {
    const query = new Parse.Query<CompetenciaAlumno>('CompetenciaAlumno');
    query.equalTo('exists' as any, true as any);
    scopeGrupo(query, grupoId); // el registro debe ser DE este grupo (candado profesor)
    query.include('competencia' as any);
    const registro = await query.get(compAlumnoId, { useMasterKey: true });

    const { valorPeriodo1, valorPeriodo2, retroPeriodo1, retroPeriodo2 } = req.body;

    // Validate: reject direct value edits on calculated competencias
    const competenciaObj = registro.getCompetencia();
    if (competenciaObj?.get('esCalculada') === true) {
      if (valorPeriodo1 !== undefined || valorPeriodo2 !== undefined) {
        res.status(400).json({
          status: 'error',
          message: 'No se puede evaluar una competencia calculada directamente',
        });
        return;
      }
    }

    /* ── La sanción «Incipiente B −30 pts» tiene dos condiciones ──
     *
     * Borra 30 puntos de la nota de un golpe, así que no puede depender solo de
     * que el front pinte o no la opción:
     *
     *   1. La competencia debe ADMITIRLA (y para eso su materia debe permitirla;
     *      lo garantiza el controlador del catálogo).
     *   2. Tiene que venir con retroalimentación. Es lo primero que un alumno va
     *      a reclamar, y sin motivo escrito la reclamación no se puede sostener.
     */
    const nuevos: Array<['valorPeriodo1' | 'valorPeriodo2', unknown, unknown]> = [];
    if (valorPeriodo1 !== undefined) nuevos.push(['valorPeriodo1', valorPeriodo1, retroPeriodo1]);
    if (valorPeriodo2 !== undefined) nuevos.push(['valorPeriodo2', valorPeriodo2, retroPeriodo2]);

    for (const [campo, valor, retro] of nuevos) {
      if (!esPenalizacion(valor)) continue;
      if (competenciaObj?.get('admitePenalizacion') !== true) {
        res.status(400).json({
          status: 'error',
          message: 'Esta competencia no admite el nivel «Incipiente B −30 pts».',
        });
        return;
      }
      const yaTenia = campo === 'valorPeriodo1'
        ? registro.getRetroPeriodo1()
        : registro.getRetroPeriodo2();
      const texto = typeof retro === 'string' ? retro.trim() : yaTenia.trim();
      if (!texto) {
        res.status(400).json({
          status: 'error',
          message: 'Para asignar «Incipiente B −30 pts» hay que escribir la retroalimentación: es la que sostiene la sanción.',
        });
        return;
      }
    }

    const antes = {
      valorPeriodo1: registro.get('valorPeriodo1'),
      valorPeriodo2: registro.get('valorPeriodo2'),
    };

    if (valorPeriodo1 !== undefined) {
      registro.setValorPeriodo1(valorPeriodo1 === '' ? undefined : Number(valorPeriodo1));
    }
    if (valorPeriodo2 !== undefined) {
      registro.setValorPeriodo2(valorPeriodo2 === '' ? undefined : Number(valorPeriodo2));
    }
    if (typeof retroPeriodo1 === 'string') registro.setRetroPeriodo1(retroPeriodo1);
    if (typeof retroPeriodo2 === 'string') registro.setRetroPeriodo2(retroPeriodo2);

    await registro.save(null, { useMasterKey: true });

    // Solo la sanción se registra en bitácora, no cada evaluación: es la única
    // que quita 30 puntos de golpe y la única que se va a reclamar.
    for (const [campo, valor] of nuevos) {
      if (!esPenalizacion(valor)) continue;
      const usuario = (req as any).appUser;
      registrarLog({
        entidad: 'CompetenciaAlumno',
        entidadId: registro.id!,
        grupoId,
        alumnoId: registro.getAlumno()?.id ?? '',
        usuarioId: usuario?.id ?? '',
        usuarioNombre: usuario?.getName?.() ?? '',
        rol: 'admin',
        accion: 'penalizacion-incipiente-b',
        cambios: { [campo]: { antes: antes[campo], despues: PENALIZACION_VALOR } },
      });
    }

    // Auto-recalculate computed competencias if a valor was changed
    if (valorPeriodo1 !== undefined || valorPeriodo2 !== undefined) {
      const competenciaObj = registro.getCompetencia();
      const alumnoObj = registro.getAlumno();
      const grupoObj = registro.getGrupo();
      if (competenciaObj && alumnoObj && grupoObj) {
        await recalcularCalculadas(competenciaObj.id, alumnoObj, grupoObj);
      }
    }

    // Re-fetch with include to return full data
    const fetchQuery = new Parse.Query<CompetenciaAlumno>('CompetenciaAlumno');
    fetchQuery.include('competencia' as any);
    const updated = await fetchQuery.get(registro.id, { useMasterKey: true });

    res.json({ status: 'ok', competencia: updated.toSafeJSON() });
  } catch (error: any) {
    // El scope por grupo hace que un id ajeno lance OBJECT_NOT_FOUND: es un 404
    // (no encontrado en este grupo), no un 500.
    if (error?.code === Parse.Error.OBJECT_NOT_FOUND) {
      res.status(404).json({ status: 'error', message: 'Competencia del alumno no encontrada en este grupo' });
      return;
    }
    res.status(500).json({ status: 'error', message: 'Error al actualizar competencia del alumno' });
  }
}

/**
 * POST /admin/grupos/:grupoId/competencias-alumno/asignar-grupo — pone el mismo
 * nivel (y, si viene, la misma retro) de UNA competencia a todos los alumnos
 * activos del grupo.
 *
 * Es para las competencias que se evalúan en equipo: antes había que pasar
 * alumno por alumno eligiendo el mismo nivel y pegando el mismo comentario.
 *
 * - Solo alumnos ACTIVOS: a uno dado de baja no se le evalúa.
 * - Una retro vacía no borra nada: deja la que cada alumno ya tuviera. Así se
 *   puede poner solo el nivel sin perder comentarios individuales.
 * - Nunca la sanción «Incipiente B −30 pts»: es por conducta, individual y
 *   con motivo propio; aplicarla a un grupo entero de un clic no tiene sentido.
 * - Nunca una calculada: su valor sale de sus dependencias.
 */
export async function asignarCompetenciaAlGrupo(req: Request, res: Response): Promise<void> {
  const { grupoId } = req.params;
  const { competenciaId, periodo, valor, retro } = req.body ?? {};

  if (periodo !== 'valorPeriodo1' && periodo !== 'valorPeriodo2') {
    res.status(400).json({ status: 'error', message: 'Evaluación inválida' });
    return;
  }
  if (typeof competenciaId !== 'string' || !competenciaId) {
    res.status(400).json({ status: 'error', message: 'Falta la competencia' });
    return;
  }
  const valorTexto = valor === undefined || valor === null ? '' : String(valor);
  if (esPenalizacion(valorTexto)) {
    res.status(400).json({
      status: 'error',
      message: '«Incipiente B −30 pts» es una sanción individual: se asigna alumno por alumno.',
    });
    return;
  }
  const NIVELES_VALIDOS = ['', '0', '15', '70', '85', '100'];
  if (!NIVELES_VALIDOS.includes(valorTexto)) {
    res.status(400).json({ status: 'error', message: 'Nivel inválido' });
    return;
  }
  const retroTexto = typeof retro === 'string' ? retro.trim() : '';
  const campoRetro = periodo === 'valorPeriodo1' ? 'retroPeriodo1' : 'retroPeriodo2';

  try {
    const grupoPointer = Parse.Object.extend('Grupo').createWithoutData(grupoId) as Grupo;
    const compPointer = Parse.Object.extend('Competencia').createWithoutData(competenciaId);

    const [alumnos, registros] = await Promise.all([
      getAlumnosDeGrupo(grupoId),
      (() => {
        const q = new Parse.Query<CompetenciaAlumno>('CompetenciaAlumno');
        q.equalTo('exists' as any, true as any);
        q.equalTo('grupo' as any, grupoPointer as any);
        q.equalTo('competencia' as any, compPointer as any);
        q.include('competencia' as any);
        q.limit(10000);
        return q.find({ useMasterKey: true });
      })(),
    ]);

    if (registros.length === 0) {
      res.status(404).json({ status: 'error', message: 'Ningún alumno del grupo tiene esa competencia en su malla' });
      return;
    }
    if (registros[0].getCompetencia()?.get('esCalculada') === true) {
      res.status(400).json({ status: 'error', message: 'No se puede evaluar una competencia calculada directamente' });
      return;
    }

    const activos = new Set(alumnos.map((a) => a.alumno.id));
    const aActualizar = registros.filter((r) => activos.has(r.getAlumno()?.id ?? ''));

    const antes = new Map(aActualizar.map((r) => [r.id, { valor: r.get(periodo), retro: r.get(campoRetro) }]));
    const nuevoValor = valorTexto === '' ? undefined : Number(valorTexto);
    for (const r of aActualizar) {
      if (periodo === 'valorPeriodo1') r.setValorPeriodo1(nuevoValor);
      else r.setValorPeriodo2(nuevoValor);
      if (retroTexto) {
        if (campoRetro === 'retroPeriodo1') r.setRetroPeriodo1(retroTexto);
        else r.setRetroPeriodo2(retroTexto);
      }
    }
    if (aActualizar.length > 0) {
      await Parse.Object.saveAll(aActualizar, { useMasterKey: true });
    }

    // Las calculadas que dependen de esta, alumno por alumno.
    for (const r of aActualizar) {
      const alumnoObj = r.getAlumno();
      if (alumnoObj) await recalcularCalculadas(competenciaId, alumnoObj, grupoPointer);
    }

    // Un cambio masivo de notas tiene que poder rastrearse.
    const usuario = (req as any).appUser;
    for (const r of aActualizar) {
      registrarLog({
        entidad: 'CompetenciaAlumno',
        entidadId: r.id!,
        grupoId,
        alumnoId: r.getAlumno()?.id ?? '',
        usuarioId: usuario?.id ?? '',
        usuarioNombre: usuario?.getName?.() ?? '',
        rol: 'admin',
        accion: 'asignacion-grupal',
        cambios: {
          [periodo]: { antes: antes.get(r.id)?.valor ?? '', despues: valorTexto },
          ...(retroTexto ? { [campoRetro]: { antes: antes.get(r.id)?.retro ?? '', despues: retroTexto } } : {}),
        },
      });
    }

    res.json({ status: 'ok', updated: aActualizar.length });
  } catch (error: any) {
    console.error('[asignarCompetenciaAlGrupo] Error:', error?.message ?? error);
    res.status(500).json({ status: 'error', message: 'Error al asignar la competencia al grupo' });
  }
}
