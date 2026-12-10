/**
 * Catálogo de MÓDULOS de contenido que una colección puede habilitar por grupo.
 *
 * Un grupo tiene colecciones asignadas (`Grupo.colecciones`) y, por colección,
 * un mapa `Grupo.modulosDeshabilitados` con overrides al DEFAULT de cada módulo.
 *
 * Hay dos clases de módulo según su default:
 *  - **default ON** (Documentación/Páginas/Competencias/Actividades): un módulo
 *    nuevo aquí nace encendido en todos los grupos sin migrar nada. La lista
 *    guardada para la colección lista lo que está APAGADO.
 *  - **opt-in / default OFF** (`ejercicios`): nace apagado; hay que encenderlo por
 *    grupo. Para estos, la lista guardada lista lo que está ENCENDIDO.
 *
 * En ambos casos se guarda solo lo que DIFIERE del default (grupos sin el campo =
 * todo en su default, cero migración). El mismo mapa mezcla ambas semánticas sin
 * ambigüedad porque las keys son únicas y `moduloEsOptIn` desambigua.
 *
 * Para agregar un módulo futuro: añade su key aquí (y a MODULOS_OPT_IN si aplica)
 * más su gate en el read-path correspondiente. El front espeja este catálogo.
 */
export const MODULOS_CONTENIDO = [
  'documentacion',
  'paginas',
  'competencias',
  'actividades',
  'ejercicios',
  'diagramas',
  'preguntas',
  'scrum',
  'happiness',
  // Calculadora de calificación: default ENCENDIDO, como el wiki. Sin plan
  // configurado en la materia no se le enseña a nadie.
  'calculadora',
] as const;

export type ModuloContenido = (typeof MODULOS_CONTENIDO)[number];

/** Módulos que nacen APAGADOS y se encienden explícitamente por grupo. */
const MODULOS_OPT_IN: ReadonlySet<ModuloContenido> = new Set<ModuloContenido>([
  'ejercicios',
  'diagramas',
  'preguntas',
  'scrum',
  'happiness',
]);

export function esModuloValido(v: unknown): v is ModuloContenido {
  return typeof v === 'string' && (MODULOS_CONTENIDO as readonly string[]).includes(v);
}

/** ¿El módulo es opt-in (default apagado)? Si no, es default encendido. */
export function moduloEsOptIn(modulo: ModuloContenido): boolean {
  return MODULOS_OPT_IN.has(modulo);
}

/**
 * ¿Está habilitado `modulo` para `coleccionId` en este grupo? Puro (recibe el
 * mapa `modulosDeshabilitados`, no el Grupo) para poder probarlo sin Parse.
 *
 * La lista de la colección guarda solo overrides al default:
 *  - default ON  → habilitado salvo que la key esté en la lista (= apagado).
 *  - opt-in/OFF  → habilitado solo si la key está en la lista (= encendido).
 * Ausente o sin entrada = cada módulo en su default.
 */
export function moduloHabilitado(
  modulosDeshabilitados: Record<string, string[]> | undefined,
  coleccionId: string,
  modulo: ModuloContenido,
): boolean {
  const lista = modulosDeshabilitados?.[coleccionId];
  const presente = !!lista && lista.includes(modulo);
  return moduloEsOptIn(modulo) ? presente : !presente;
}

/**
 * Colecciones del grupo que aportan competencias.
 *
 * Un grupo puede tener varias colecciones —así el alumno llega al wiki de varias
 * materias—, pero **evalúa las competencias de UNA sola**: la malla es una
 * lista, no una por materia. Con dos encendidas, `competenciasDeGrupo` mezcla
 * los dos catálogos y a cada alumno le nacen las competencias de ambas
 * asignaturas, que no es lo que nadie quiere ver en una malla.
 *
 * Ojo con el default: `competencias` nace ENCENDIDO, así que asignar una segunda
 * colección sin tocar nada deja las dos activas. Por eso hace falta el candado.
 */
export function coleccionesConCompetencias(
  coleccionIds: readonly string[],
  modulosDeshabilitados: Record<string, string[]> | undefined,
): string[] {
  return coleccionIds.filter((id) => moduloHabilitado(modulosDeshabilitados, id, 'competencias'));
}

/**
 * Módulos que se pueden abrir a un alumno POR PERMISO INDIVIDUAL
 * (`AccesoWikiAlumno.modulos`), sin grupo de por medio.
 *
 * El wiki, los ejercicios y los diagramas cuelgan de la COLECCIÓN y se abren
 * tal cual. Scrum se abre como PRÁCTICA PERSONAL: partidas de una sola persona,
 * sin grupo (`GRUPO_PERSONAL`); no da acceso a la dinámica de ninguna clase.
 * Competencias, actividades, preguntas y Happiness Door viven en un grupo —su
 * malla, su agenda, su tablero— y sin grupo no tienen dónde guardarse.
 */
export const MODULOS_INDIVIDUALES = ['documentacion', 'ejercicios', 'diagramas', 'scrum'] as const;
export type ModuloIndividual = (typeof MODULOS_INDIVIDUALES)[number];

export function esModuloIndividual(v: unknown): v is ModuloIndividual {
  return typeof v === 'string' && (MODULOS_INDIVIDUALES as readonly string[]).includes(v);
}

/**
 * Los módulos que abre un permiso individual. Los permisos anteriores a este
 * campo no lo tienen y solo abrían el wiki: siguen igual.
 */
export function modulosDelPermiso(guardados: unknown): ModuloIndividual[] {
  if (!Array.isArray(guardados)) return ['documentacion'];
  return MODULOS_INDIVIDUALES.filter((m) => guardados.includes(m));
}

/* ------------------------------------------------------------------ */
/*  Herramientas del GRUPO                                             */
/* ------------------------------------------------------------------ */

/**
 * Lo que un grupo usa SIN sacar nada de una materia: su tablero, su agenda,
 * sus equipos. Antes Scrum y Happiness Door colgaban de una colección como si
 * fueran contenido, y para dárselos a un grupo había que entrar a una materia y
 * encenderlos «ahí» — y un grupo sin materia no podía tenerlos. Entrevistas
 * (por equipo, TC2005B) ni siquiera tenía interruptor: salía en todos.
 *
 * Se guardan en `Grupo.herramientas` como lista de lo ENCENDIDO, sin defaults
 * cruzados. Un grupo que todavía no tiene el campo se lee como antes (ver
 * `herramientasDelGrupo`), así que no hace falta migrar nada para desplegar.
 */
export const HERRAMIENTAS_GRUPO = ['entrevistas', 'scrum', 'happiness'] as const;
export type HerramientaGrupo = (typeof HERRAMIENTAS_GRUPO)[number];

export function esHerramientaGrupo(v: unknown): v is HerramientaGrupo {
  return typeof v === 'string' && (HERRAMIENTAS_GRUPO as readonly string[]).includes(v);
}

/**
 * Herramientas encendidas en un grupo. Puro, para poder probarlo sin Parse.
 *
 * - Con `Grupo.herramientas` guardado (una lista, aunque esté vacía): eso, tal cual.
 * - Sin el campo —grupos configurados antes de que existiera—, lo de siempre:
 *   Scrum y Happiness Door si alguna de sus colecciones los tiene encendidos, y
 *   Entrevistas siempre, que es como se comportaba.
 */
export function herramientasDelGrupo(
  guardadas: unknown,
  coleccionIds: readonly string[],
  modulosDeshabilitados: Record<string, string[]> | undefined,
): HerramientaGrupo[] {
  if (Array.isArray(guardadas)) {
    return HERRAMIENTAS_GRUPO.filter((h) => guardadas.includes(h));
  }
  return HERRAMIENTAS_GRUPO.filter((h) =>
    h === 'entrevistas'
      ? true
      : coleccionIds.some((id) => moduloHabilitado(modulosDeshabilitados, id, h)),
  );
}
