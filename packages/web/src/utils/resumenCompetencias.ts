/**
 * La pestaña «Competencias» de la lista de alumnos: una matriz de solo lectura
 * alumno × competencia con lo que vale HOY cada una.
 *
 * Qué intento cuenta lo decide el servidor con el paquete de evaluación (el
 * mismo criterio que la columna de puntos y la vista del alumno); aquí solo se
 * decide cómo se enseña.
 */

/** Un valor ya leído: el porcentaje del nivel, o la sanción. */
export interface ValorNivel {
  porcentaje: number | null;
  penalizacion: boolean;
}

export interface CeldaResumen {
  intento: 1 | 2 | null;
  actual: ValorNivel | null;
  anterior: ValorNivel | null;
  obtenidos: number;
}

export interface CompetenciaResumen {
  id: string;
  nombre: string;
  puntos: number;
  esCalculada: boolean;
}

export interface ResumenGrupo {
  porIntentos: boolean;
  competencias: CompetenciaResumen[];
  alumnos: { alumnoId: string; celdas: Record<string, CeldaResumen> }[];
}

export type ClaveNivel =
  | 'destacado' | 'solido' | 'basico' | 'incipienteA' | 'incipienteB' | 'penalizacion';

export interface Nivel {
  clave: ClaveNivel;
  /** Nombre entero, para el tooltip y la leyenda. */
  nombre: string;
  /** Lo que cabe en la celda. */
  corto: string;
}

/** De más a menos: es el orden de la leyenda. */
export const NIVELES_RESUMEN: Nivel[] = [
  { clave: 'destacado', nombre: 'Destacado (100%)', corto: '100' },
  { clave: 'solido', nombre: 'Sólido (85%)', corto: '85' },
  { clave: 'basico', nombre: 'Básico (70%)', corto: '70' },
  { clave: 'incipienteA', nombre: 'Incipiente A (15%)', corto: '15' },
  { clave: 'incipienteB', nombre: 'Incipiente B (0%)', corto: '0' },
  { clave: 'penalizacion', nombre: 'Incipiente B −30 pts', corto: '−30' },
];

/** A qué nivel cae un valor. Mismos cortes que la pantalla del alumno. */
export function nivelDe(valor: ValorNivel): Nivel {
  const clave: ClaveNivel = valor.penalizacion
    ? 'penalizacion'
    : (valor.porcentaje ?? 0) >= 100 ? 'destacado'
      : (valor.porcentaje ?? 0) >= 85 ? 'solido'
        : (valor.porcentaje ?? 0) >= 70 ? 'basico'
          : (valor.porcentaje ?? 0) >= 15 ? 'incipienteA'
            : 'incipienteB';
  return NIVELES_RESUMEN.find((n) => n.clave === clave)!;
}

/**
 * «STC0204: Desarrollo de componentes» → «STC0204». Es lo que cabe en la
 * cabecera sin empujar la tabla a lo ancho. Sin clave delante (hay materias
 * que no la usan) se queda en «C3», por su posición, y el nombre entero va en
 * la leyenda y en el tooltip.
 */
export function codigoCompetencia(nombre: string, posicion: number): string {
  const m = /^([a-z]{2,5}\s?\d{3,4})/i.exec(nombre.trim());
  return m ? m[1].replace(/\s+/g, '').toUpperCase() : `C${posicion + 1}`;
}

/** ¿Lleva clave delante? Las que no, no la enseñan: «C3» no le dice nada a nadie. */
export function tieneCodigo(nombre: string): boolean {
  return /^[a-z]{2,5}\s?\d{3,4}/i.test(nombre.trim());
}

/** El nombre sin la clave ni la puntuación que la separa. */
export function nombreSinCodigo(nombre: string): string {
  const limpio = nombre.trim().replace(/^[a-z]{2,5}\s?\d{3,4}\s*[.:\-–]?\s*/i, '').trim();
  return limpio.replace(/\.$/, '') || nombre.trim();
}

export interface PromedioCompetencia {
  /** Porcentaje medio de los evaluados (la sanción cuenta como 0); `null` si nadie. */
  promedio: number | null;
  evaluados: number;
  total: number;
}

/**
 * Lo del pie de cada columna. Solo con los evaluados: promediar los «sin
 * evaluar» como 0 hundiría la competencia que aún no toca, y lo que el
 * profesor quiere leer ahí es cómo les fue a los que ya pasaron.
 */
export function promedioCompetencia(celdas: (CeldaResumen | undefined)[]): PromedioCompetencia {
  let suma = 0;
  let evaluados = 0;
  for (const c of celdas) {
    if (!c?.actual) continue;
    evaluados++;
    suma += c.actual.penalizacion ? 0 : (c.actual.porcentaje ?? 0);
  }
  return { promedio: evaluados ? suma / evaluados : null, evaluados, total: celdas.length };
}

/** Puntos que suma un alumno con las celdas que tenga. */
export function totalAlumno(celdas: Record<string, CeldaResumen> | undefined): number {
  return Object.values(celdas ?? {}).reduce((s, c) => s + c.obtenidos, 0);
}

/**
 * Valor por el que se ordena una columna de competencia: el porcentaje que
 * cuenta, la sanción por debajo de todo y los «sin evaluar» al final siempre,
 * se ordene hacia donde se ordene (se resuelven fuera, con `null`).
 */
export function valorOrden(c: CeldaResumen | undefined): number | null {
  if (!c?.actual) return null;
  return c.actual.penalizacion ? -1 : (c.actual.porcentaje ?? 0);
}

/** Sin acentos y en minúsculas: «garcia» encuentra a «García». */
function normalizar(t: string): string {
  return t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

/**
 * ¿El alumno coincide con lo buscado? Por nombre o por matrícula, y cada
 * palabra por separado: «ana ruiz» encuentra a «Acosta Ruiz, Ana Sofía».
 */
export function coincideBusqueda(alumno: { name: string; matricula: string }, busqueda: string): boolean {
  const palabras = normalizar(busqueda).split(/\s+/).filter(Boolean);
  if (palabras.length === 0) return true;
  const texto = normalizar(`${alumno.name} ${alumno.matricula}`);
  return palabras.every((p) => texto.includes(p));
}
