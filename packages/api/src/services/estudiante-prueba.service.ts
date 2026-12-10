import Parse from 'parse/node';
import { AppUser } from '../models/AppUser.js';
import { AppSession } from '../models/AppSession.js';
import { GrupoAlumno } from '../models/GrupoAlumno.js';
import type { Grupo } from '../models/Grupo.js';
import type { ActividadEvaluacionGrupo } from '../models/ActividadEvaluacionGrupo.js';
import { findGrupoAlumnoLink } from './grupo-alumno.service.js';
import { isStaffDeGrupo } from './grupo-admin.service.js';
import { competenciasDeGrupo } from './grupo-colecciones.service.js';
import { registrosDeMalla, registrosDeCompetencias } from './malla-alumno.service.js';
import { datosEstudiantePrueba, venceSesionPrueba } from './estudiante-prueba.js';

/**
 * Lo que toca la base para el estudiante de prueba. Las reglas puras están en
 * `estudiante-prueba.ts`.
 */

const M = { useMasterKey: true } as const;
const TEXTO_PERFIL = 'Estudiante de prueba';

const grupoPtr = (grupoId: string) => Parse.Object.extend('Grupo').createWithoutData(grupoId) as Grupo;

/** Ids de los estudiantes de prueba de un grupo (de todos sus profesores). */
export async function idsDePruebaDeGrupo(grupoId: string): Promise<Set<string>> {
  const q = new Parse.Query<AppUser>('AppUser');
  q.equalTo('esPrueba' as any, true as any);
  q.equalTo('pruebaGrupo' as any, grupoPtr(grupoId) as any);
  q.limit(1000);
  const lista = await q.find(M);
  return new Set(lista.map((u) => u.id!));
}

/** Para listas globales de alumnos: deja fuera a los de prueba. */
export function excluirPrueba<T extends Parse.Object>(q: Parse.Query<T>): Parse.Query<T> {
  q.notEqualTo('esPrueba' as any, true as any);
  return q;
}

/** El estudiante de prueba de ESTE profesor en ESTE grupo, o `undefined`. */
export async function buscarEstudiantePrueba(profesor: AppUser, grupoId: string): Promise<AppUser | undefined> {
  const q = new Parse.Query<AppUser>('AppUser');
  q.equalTo('esPrueba' as any, true as any);
  q.equalTo('pruebaDe' as any, profesor as any);
  q.equalTo('pruebaGrupo' as any, grupoPtr(grupoId) as any);
  return q.first(M);
}

/**
 * Devuelve el estudiante de prueba del profesor en el grupo, creándolo si hace
 * falta, con su vínculo al grupo (perfil completo, para que el menú no salga
 * bloqueado) y su malla. Idempotente: repetirlo no duplica nada.
 */
export async function asegurarEstudiantePrueba(profesor: AppUser, grupoId: string): Promise<AppUser> {
  let alumno = await buscarEstudiantePrueba(profesor, grupoId);
  if (!alumno) {
    const datos = datosEstudiantePrueba({ id: profesor.id!, name: profesor.getName() }, { id: grupoId });
    alumno = new AppUser().initDefaults();
    alumno.setUserType('alumno');
    alumno.setName(datos.name);
    alumno.setEmail(datos.email);
    alumno.setMatricula(datos.matricula);
    alumno.setPasswordAsignada(false);
    alumno.set('esPrueba', true);
    alumno.set('pruebaDe', profesor);
    alumno.set('pruebaGrupo', grupoPtr(grupoId));
    await alumno.save(null, M);
  }
  await asegurarVinculo(alumno, grupoId);
  await asegurarMalla(alumno, grupoId);
  return alumno;
}

async function asegurarVinculo(alumno: AppUser, grupoId: string): Promise<void> {
  const existente = await findGrupoAlumnoLink(alumno.id!, grupoId);
  const link = (existente as GrupoAlumno | undefined) ?? new GrupoAlumno().initDefaults();
  link.setAlumno(alumno);
  link.setGrupo(grupoPtr(grupoId));
  link.set('active', true);
  link.set('exists', true);
  link.setExperiencia(TEXTO_PERFIL);
  link.setExpectativas(TEXTO_PERFIL);
  link.setCompromiso(TEXTO_PERFIL);
  link.setRepositorioIndividual('https://github.com/');
  link.setSituacionesEspeciales('');
  link.setPerfilCompleto(true);
  await link.save(null, M);
}

/** Crea su malla y sus competencias si todavía no las tiene. */
async function asegurarMalla(alumno: AppUser, grupoId: string): Promise<void> {
  const grupo = grupoPtr(grupoId);
  const contar = (clase: string) => {
    const q = new Parse.Query(clase);
    q.equalTo('exists' as any, true as any);
    q.equalTo('alumno' as any, alumno as any);
    q.equalTo('grupo' as any, grupo as any);
    return q.count(M);
  };
  const [conMalla, conCompetencias] = await Promise.all([
    contar('ActividadEvaluacionAlumno'),
    contar('CompetenciaAlumno'),
  ]);

  const nuevos: Parse.Object[] = [];
  if (conMalla === 0) {
    const q = new Parse.Query<ActividadEvaluacionGrupo>('ActividadEvaluacionGrupo');
    q.equalTo('exists' as any, true as any);
    q.equalTo('grupo' as any, grupo as any);
    q.ascending('orden');
    q.limit(1000);
    nuevos.push(...registrosDeMalla(alumno, grupo, await q.find(M)));
  }
  if (conCompetencias === 0) {
    const { competencias } = await competenciasDeGrupo(grupoId);
    nuevos.push(...registrosDeCompetencias(alumno, grupo, competencias));
  }
  if (nuevos.length > 0) await Parse.Object.saveAll(nuevos, M);
}

/** Abre una sesión del estudiante de prueba, de pocas horas, a nombre del profesor. */
export async function abrirSesionPrueba(
  alumno: AppUser,
  profesor: AppUser,
  meta: { userAgent: string; ipAddress: string },
): Promise<AppSession> {
  const ahora = new Date();
  const sesion = new AppSession().initDefaults();
  sesion.generateToken();
  sesion.setUser(alumno);
  sesion.setExpiresAt(venceSesionPrueba(ahora));
  sesion.setLastActivity(ahora);
  sesion.setUserAgent(meta.userAgent);
  sesion.setIpAddress(meta.ipAddress);
  // Quién está detrás: queda en la sesión para la bitácora.
  sesion.set('actuaComo', profesor);
  await sesion.save(null, M);
  return sesion;
}

/* ------------------------------------------------------------------ */
/*  Reiniciar                                                          */
/* ------------------------------------------------------------------ */

/**
 * Lo que guarda un alumno, por clase y por el campo que lo apunta. El
 * estudiante de prueba es de UN solo grupo, así que basta con buscar por él.
 */
const SUYO: ReadonlyArray<[clase: string, campo: string]> = [
  ['ActividadEvaluacionAlumno', 'alumno'],
  ['CompetenciaAlumno', 'alumno'],
  ['EvidenciaCompetencia', 'alumno'],
  ['CitaEntrevista', 'alumno'],
  ['PreguntaAsignacion', 'alumno'],
  ['EvaluacionEntrevista', 'alumno'],
  ['EnvioEjercicio', 'alumno'],
  ['EnvioDiagrama', 'alumno'],
  ['AccesoWikiAlumno', 'alumno'],
  ['HappinessEntrada', 'autor'],
  ['DiagramaTaller', 'autor'],
];

async function todos(clase: string, campo: string, valor: Parse.Object): Promise<Parse.Object[]> {
  const q = new Parse.Query(clase);
  q.equalTo(campo as any, valor as any);
  q.limit(10000);
  return q.find(M);
}

/**
 * Borra TODO lo que hizo el estudiante de prueba y le devuelve una malla
 * limpia. Lo suyo se borra de verdad (no es un alumno): no tiene que quedar
 * rastro en las listas ni en las estadísticas. Idempotente.
 *
 * Devuelve cuántas cosas se quitaron por clase, para decírselo al profesor.
 */
export async function reiniciarEstudiantePrueba(alumno: AppUser, grupoId: string): Promise<Record<string, number>> {
  // Candado: esto BORRA. Jamás debe correr sobre un alumno real.
  if (!alumno.getEsPrueba()) throw new Error('Solo se reinicia un estudiante de prueba');
  const quitados: Record<string, number> = {
    ...(await borrarLoSuyo(alumno)),
    ...(await sacarDeEquipos(alumno)),
    DinamicaScrum: await cerrarPartidas(alumno),
  };
  await soltarResponsabilidades(alumno);
  await asegurarMalla(alumno, grupoId);
  return quitados;
}

/** Borra de verdad las filas que son suyas (no es un alumno: no deja rastro). */
async function borrarLoSuyo(alumno: AppUser): Promise<Record<string, number>> {
  const quitados: Record<string, number> = {};
  for (const [clase, campo] of SUYO) {
    const filas = await todos(clase, campo, alumno);
    if (filas.length > 0) await Parse.Object.destroyAll(filas, M);
    quitados[clase] = filas.length;
  }
  return quitados;
}

/** Lo saca de los equipos; uno que se queda vacío era solo suyo y se da de baja. */
async function sacarDeEquipos(alumno: AppUser): Promise<Record<string, number>> {
  const quitados: Record<string, number> = {};
  for (const clase of ['Equipo', 'EquipoScrum']) {
    const equipos = await todos(clase, 'miembros', alumno);
    for (const e of equipos) {
      const resto = ((e.get('miembros') ?? []) as Parse.Object[]).filter((m) => m.id !== alumno.id);
      e.set('miembros', resto);
      if (resto.length === 0) e.set('exists', false);
    }
    if (equipos.length > 0) await Parse.Object.saveAll(equipos, M);
    quitados[clase] = equipos.length;
  }
  return quitados;
}

/** Historias y tarjetas de retro de las que era responsable: se quedan sin él. */
async function soltarResponsabilidades(alumno: AppUser): Promise<void> {
  for (const clase of ['HistoriaUsuario', 'TarjetaRetro']) {
    const filas = await todos(clase, 'responsable', alumno);
    for (const f of filas) f.unset('responsable');
    if (filas.length > 0) await Parse.Object.saveAll(filas, M);
  }
}

/** Da de baja sus partidas de práctica de Scrum. */
async function cerrarPartidas(alumno: AppUser): Promise<number> {
  const partidas = await todos('DinamicaScrum', 'propietario', alumno);
  for (const p of partidas) p.set('exists', false);
  if (partidas.length > 0) await Parse.Object.saveAll(partidas, M);
  return partidas.length;
}

/**
 * ¿Sigue valiendo esta sesión de prueba? El profesor que la abrió tiene que
 * seguir existiendo, activo y con acceso al grupo (admin, o profesor del
 * grupo). Si a un profesor lo sacan del grupo, su vista de alumno se cierra.
 */
export async function sesionPruebaVigente(sesion: AppSession, alumno: AppUser): Promise<boolean> {
  const profesorId = (sesion.get('actuaComo') as AppUser | undefined)?.id;
  const grupoId = (alumno.get('pruebaGrupo') as Parse.Object | undefined)?.id;
  if (!profesorId || !grupoId) return false;
  const profesor = await leerProfesorVivo(profesorId);
  if (!profesor) return false;
  return profesor.isAdmin() || (profesor.isProfesor() && isStaffDeGrupo(profesor.id!, grupoId));
}

/** El usuario, si existe y está activo; `undefined` si no. */
async function leerProfesorVivo(id: string): Promise<AppUser | undefined> {
  const u = await new Parse.Query<AppUser>('AppUser').get(id, M).catch(() => undefined);
  return u && u.isActive() && u.get('exists') !== false ? u : undefined;
}
