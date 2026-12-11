/**
 * Estudiante de prueba, como el «Test Student» de Canvas: un alumno falso con
 * el que el profesor entra a SU grupo para ver lo que ve un alumno y probar
 * cosas sobre él (calificarlo, asignarle preguntas…).
 *
 * Glosario:
 *  - **estudiante de prueba**: `AppUser` con `esPrueba: true`, uno por profesor
 *    y grupo (`pruebaDe`, `pruebaGrupo`). Sin contraseña: nadie inicia sesión
 *    con él, solo se entra desde el panel.
 *  - **sesión de prueba**: `AppSession` de ese alumno abierta por un profesor
 *    (`actuaComo`), de pocas horas.
 *
 * La regla de oro: los alumnos reales nunca lo ven ni comparten nada con él.
 * Aquí viven las reglas puras; lo que toca Parse está en
 * `estudiante-prueba.service.ts`.
 */

/** Horas que dura una sesión de prueba. Una sesión normal dura días. */
export const SESION_PRUEBA_HORAS = 4;

export const MATRICULA_PRUEBA = 'PRUEBA';

/** Dominio reservado (RFC 2606): ningún correo puede llegar a él. */
const DOMINIO_PRUEBA = 'estudiante-prueba.invalid';

export function datosEstudiantePrueba(
  profesor: { id: string; name: string },
  grupo: { id: string },
): { name: string; email: string; matricula: string } {
  const nombre = profesor.name.trim();
  return {
    name: nombre ? `Estudiante de prueba (${nombre})` : 'Estudiante de prueba',
    email: `prueba.${profesor.id}.${grupo.id}@${DOMINIO_PRUEBA}`.toLowerCase(),
    matricula: MATRICULA_PRUEBA,
  };
}

/**
 * Un equipo (de proyecto o de Scrum) con un estudiante de prueba solo puede
 * tenerlo a él: así se prueba el tablero sin meter a nadie real en la misma
 * dinámica. `null` = el equipo vale.
 */
export function errorEquipoConPrueba(miembroIds: readonly string[], idsPrueba: ReadonlySet<string>): string | null {
  const hayPrueba = miembroIds.some((id) => idsPrueba.has(id));
  if (!hayPrueba || miembroIds.length === 1) return null;
  return 'El estudiante de prueba solo puede estar en un equipo propio, sin nadie más.';
}

/** La lista sin los estudiantes de prueba, en el mismo orden. */
export function sinPrueba<T>(lista: readonly T[], id: (t: T) => string, idsPrueba: ReadonlySet<string>): T[] {
  return lista.filter((x) => !idsPrueba.has(id(x)));
}

/**
 * Nombre de un alumno tal como se le enseña a OTRO alumno (p. ej. quién tiene
 * un hueco de la agenda). El de prueba se queda sin nombre para los demás.
 */
export function nombreParaOtroAlumno(
  titularId: string,
  quienMiraId: string,
  nombre: string,
  idsPrueba: ReadonlySet<string>,
): string {
  return idsPrueba.has(titularId) && titularId !== quienMiraId ? '' : nombre;
}

export function venceSesionPrueba(ahora: Date): Date {
  return new Date(ahora.getTime() + SESION_PRUEBA_HORAS * 3600_000);
}

/**
 * Ids de prueba dentro de una lista de alumnos ya leída (p. ej. la de
 * `getAlumnosDeGrupo`): la marca viaja con el alumno, no hace falta consultar.
 */
export function idsPruebaEnLista(
  lista: ReadonlyArray<{ alumno: { id?: string; get(campo: string): unknown } }>,
): Set<string> {
  return new Set(lista.filter((a) => a.alumno.get('esPrueba') === true).map((a) => a.alumno.id!));
}

/**
 * Qué hacer con una sesión al validarla. Las normales se deslizan (cada uso las
 * alarga días); la de prueba NO: vence a las `SESION_PRUEBA_HORAS` de abrirse
 * pase lo que pase, y cada tanto se vuelve a comprobar que el profesor que la
 * abrió siga teniendo acceso al grupo.
 */
export function refrescoDeSesion(p: {
  esPrueba: boolean;
  ahora: number;
  ultima: number;
  cadaMs: number;
}): 'nada' | 'deslizar' | 'verificar' {
  if (p.ahora - p.ultima < p.cadaMs) return 'nada';
  return p.esPrueba ? 'verificar' : 'deslizar';
}

/**
 * Si una entrada (de Happiness Door, p. ej.) sale en el tablero de quien mira.
 * Las de alumnos reales, siempre; las de un estudiante de prueba, solo para el
 * profesor que lo creó: así comprueba lo que escribió sin que las vean los
 * demás profesores del grupo.
 */
export function visibleEnTablero(
  autor: { get(campo: string): unknown } | undefined,
  quienMiraId: string,
): boolean {
  if (autor?.get('esPrueba') !== true) return true;
  return (autor.get('pruebaDe') as { id?: string } | undefined)?.id === quienMiraId;
}
