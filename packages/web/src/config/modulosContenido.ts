/**
 * Catálogo de módulos de contenido que una colección puede habilitar por grupo.
 * Espejo de `packages/api/src/models/modulos-contenido.ts`. Los iconos son los
 * mismos que usa el sidebar para cada sección.
 *
 * Dos clases según su default:
 *  - **default ON** (los 4 primeros): la lista guardada por colección enumera lo
 *    APAGADO; un módulo nuevo default-on nace encendido sin migración.
 *  - **opt-in / default OFF** (`ejercicios`, `diagramas`, `preguntas`): la lista enumera lo
 *    ENCENDIDO; nacen apagados y se encienden por grupo.
 * `moduloEsOptIn` desambigua ambas semánticas sobre el mismo mapa.
 */
/** Quién nota que el módulo está encendido. Se dice en pantalla al configurarlo. */
export type Audiencia = 'alumnos' | 'profesor' | 'ambos';

export interface ModuloContenido {
  key: string;
  label: string;
  icon: string;
  /** Qué pasa al encenderlo, en una línea y en palabras del profesor. */
  descripcion: string;
  audiencia: Audiencia;
  /** Qué hace el profesor con él, cuando cada parte lo usa distinto. */
  paraProfesor?: string;
  /** Qué hace el alumno con él, cuando cada parte lo usa distinto. */
  paraAlumnos?: string;
  /** true = nace apagado (opt-in). Ausente/false = nace encendido. */
  optIn?: boolean;
}

/**
 * Lo que una MATERIA (colección) puede compartir con un grupo: todo sale del
 * contenido de esa materia. Lo que no depende de ninguna materia está en
 * `HERRAMIENTAS_GRUPO`.
 */
export const MODULOS_CONTENIDO: ModuloContenido[] = [
  // La key sigue siendo `documentacion` (la usa el backend); solo cambia cómo
  // se llama en pantalla.
  {
    key: 'documentacion', label: 'Wiki', icon: 'menu_book', audiencia: 'ambos',
    descripcion: 'Las guías y tutoriales publicados de la materia.',
  },
  {
    key: 'paginas', label: 'Páginas', icon: 'article', audiencia: 'profesor',
    descripcion: 'Sus páginas se ofrecen al armar actividades del calendario.',
  },
  // Excluyente entre materias: se elige aparte, como una sola opción.
  {
    key: 'competencias', label: 'Competencias', icon: 'emoji_events', audiencia: 'alumnos',
    descripcion: 'Las competencias que se evalúan en la malla del alumno.',
  },
  // "Actividades" es también la fuente de la malla del alumno y de su
  // calificación acumulada: apagarlo le quita las tres cosas.
  {
    key: 'actividades', label: 'Actividades y malla', icon: 'assignment', audiencia: 'ambos',
    descripcion: 'Actividades de evaluación, la malla y la calificación acumulada.',
    paraProfesor: 'calificas actividades y competencias.',
    paraAlumnos: 'ven su malla y su calificación.',
  },
  {
    key: 'ejercicios', label: 'Ejercicios', icon: 'terminal', audiencia: 'ambos', optIn: true,
    descripcion: 'Ejercicios de programación que se resuelven y califican en línea.',
  },
  {
    key: 'diagramas', label: 'Diagramas', icon: 'schema', audiencia: 'ambos', optIn: true,
    descripcion: 'Ejercicios de diagramas y un lienzo libre para dibujar.',
  },
  // La key sigue siendo `preguntas` (banco de preguntas de la materia); en el
  // grupo es la dinámica de entrevistas individuales de TC2007B.
  {
    key: 'preguntas', label: 'Entrevistas TC2007B', icon: 'quiz', audiencia: 'ambos', optIn: true,
    descripcion: 'Entrevista individual por competencia con el banco de preguntas de la materia.',
    paraProfesor: 'asignas preguntas, las proyectas y calificas.',
    paraAlumnos: 'agendan su cita.',
  },
  // Default ENCENDIDA, como el wiki: si la materia no tiene plan, no sale.
  {
    key: 'calculadora', label: 'Calculadora de calificación', icon: 'calculate', audiencia: 'ambos',
    descripcion: 'Estima la calificación final con el plan de la materia, más lo que falte (p. ej. Canvas).',
    paraProfesor: 'haces la corrida por un alumno que te pide apoyo.',
    paraAlumnos: 'ven su calificación real y prueban escenarios.',
  },
];

/**
 * Lo que usa el GRUPO sin sacar nada de una materia. Se guarda en
 * `Grupo.herramientas` (lista de lo encendido). Espejo de `HERRAMIENTAS_GRUPO`
 * en `packages/api/src/models/modulos-contenido.ts`.
 */
export const HERRAMIENTAS_GRUPO: ModuloContenido[] = [
  {
    key: 'entrevistas', label: 'Entrevistas TC2005B', icon: 'record_voice_over', audiencia: 'ambos',
    descripcion: 'Entrevistas por equipo con los profesores, evaluadas por competencia.',
  },
  {
    key: 'scrum', label: 'Actividad de Scrum', icon: 'view_kanban', audiencia: 'ambos',
    descripcion: 'Dinámica de Scrum por equipos.',
    paraProfesor: 'configuras las dinámicas y sigues los tableros.',
    paraAlumnos: 'trabajan en el tablero de su equipo.',
  },
  {
    key: 'happiness', label: 'Happiness Door', icon: 'sentiment_satisfied', audiencia: 'ambos',
    descripcion: 'Retroalimentación de cómo les fue en la sesión.',
    paraProfesor: 'ves el tablero con todas las respuestas.',
    paraAlumnos: 'escriben cómo les fue.',
  },
];

/** Opt-in: los del catálogo, más Scrum y Happiness, que antes vivían en las materias. */
const OPT_IN = new Set([
  ...MODULOS_CONTENIDO.filter((m) => m.optIn).map((m) => m.key),
  'scrum',
  'happiness',
]);

/** ¿El módulo es opt-in (default apagado)? */
export function moduloEsOptIn(moduloKey: string): boolean {
  return OPT_IN.has(moduloKey);
}

/**
 * True si el módulo está habilitado para esa colección. La lista guarda solo
 * overrides al default: para default-on, presente = apagado; para opt-in,
 * presente = encendido.
 */
export function moduloHabilitado(
  modulosDeshabilitados: Record<string, string[]> | undefined,
  coleccionId: string,
  moduloKey: string,
): boolean {
  const lista = modulosDeshabilitados?.[coleccionId];
  const presente = !!lista && lista.includes(moduloKey);
  return moduloEsOptIn(moduloKey) ? presente : !presente;
}
