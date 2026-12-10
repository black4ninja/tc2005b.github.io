/**
 * Calculadora de calificación: cálculo puro, igual para el alumno y para el
 * profesor que hace la corrida por él.
 *
 * Glosario:
 *  - **rubro**: una parte del plan de la materia con su peso (%). Puede salir
 *    de la plataforma (competencias o actividades elegidas) o ser **adicional**
 *    (algo que la plataforma no tiene, p. ej. un examen de Canvas: lo escribe el
 *    alumno).
 *  - **real**: lo que vale hoy cada cosa en la plataforma, más los adicionales
 *    que el alumno capturó.
 *  - **escenario**: una copia en la que el alumno prueba «¿y si…?». Nunca
 *    toca lo real.
 *
 * Regla de lo no evaluado: cuenta 0. La calculadora dice a dónde se llega con
 * lo que hay; el escenario es para imaginar lo que falta.
 */

export type TipoRubro = 'competencias' | 'actividades' | 'adicional';

export interface ItemCompetencia {
  id: string;
  nombre?: string;
  /** Peso de la competencia (catálogo). 0 = sin asignar. */
  puntos: number;
  /** 0–100; `null` = sin evaluar. */
  valor: number | null;
  /** «Incipiente B −30 pts». */
  penalizacion: boolean;
}

export interface ItemActividad {
  id: string;
  nombre?: string;
  planeado: number;
  ganado: number;
}

export interface RubroResuelto {
  id: string;
  nombre: string;
  peso: number;
  tipo: TipoRubro;
  descripcion?: string;
  /** Adicional: sobre cuánto se califica (10, 100…). */
  escala?: number;
  competencias?: ItemCompetencia[];
  actividades?: ItemActividad[];
}

/** Lo que el escenario cambia, por id. Lo que no está, se queda como lo real. */
export interface Escenario {
  /** id de competencia → nivel 0–100. */
  competencias: Record<string, number>;
  /** id de actividad → % de lo planeado (0–100). */
  actividades: Record<string, number>;
  /** id de rubro adicional → valor en su escala. */
  adicionales: Record<string, number>;
  /** id de rubro → score 0–100 del rubro entero (el deslizador). Gana a sus elementos. */
  rubros: Record<string, number>;
}

export function escenarioVacio(): Escenario {
  return { competencias: {}, actividades: {}, adicionales: {}, rubros: {} };
}

export const PUNTOS_SANCION = 30;

const recortar = (n: number) => Math.min(100, Math.max(0, n));

/** Con puntos en alguna, pesa por puntos (las que no tienen no cuentan); sin puntos en ninguna, todas igual. */
function pesoDeCompetencia(items: readonly ItemCompetencia[]): (c: ItemCompetencia) => number {
  const conPuntos = items.some((c) => c.puntos > 0);
  return (c) => (conPuntos ? Math.max(0, c.puntos) : 1);
}

export function scoreCompetencias(items: readonly ItemCompetencia[]): { score: number; penalizaciones: number } {
  // Igual que la malla: ponderado por puntos, o promedio simple si no hay.
  const peso = pesoDeCompetencia(items);
  const total = items.reduce((s, c) => s + peso(c), 0);
  const obtenido = items.reduce((s, c) => s + peso(c) * (c.penalizacion ? 0 : c.valor ?? 0), 0);
  const penalizaciones = items.filter((c) => c.penalizacion).length;
  const base = total > 0 ? obtenido / total : 0;
  return { score: recortar(base - penalizaciones * PUNTOS_SANCION), penalizaciones };
}

export function scoreActividades(items: readonly ItemActividad[]): number {
  const planeado = items.reduce((s, a) => s + a.planeado, 0);
  const ganado = items.reduce((s, a) => s + a.ganado, 0);
  return planeado > 0 ? recortar((ganado / planeado) * 100) : 0;
}

export function scoreAdicional(valor: number | null | undefined, escala = 100): number {
  if (valor === null || valor === undefined || !Number.isFinite(valor) || escala <= 0) return 0;
  return recortar((valor / escala) * 100);
}

export interface RubroCalculado {
  id: string;
  /** 0–100. */
  score: number;
  /** Puntos que aporta a la final: score × peso / 100. */
  aporte: number;
  penalizaciones: number;
}

const redondear = (n: number) => Math.round(n * 100) / 100;

function scoreDeRubro(r: RubroResuelto, adicionales: Readonly<Record<string, number>>): { score: number; penalizaciones: number } {
  if (r.tipo === 'competencias') return scoreCompetencias(r.competencias ?? []);
  if (r.tipo === 'actividades') return { score: scoreActividades(r.actividades ?? []), penalizaciones: 0 };
  return { score: scoreAdicional(adicionales[r.id], r.escala), penalizaciones: 0 };
}

/**
 * La calificación final con estos rubros. `adicionales` son los valores de
 * los rubros adicionales (por id de rubro), en su escala; `fijos`, rubros cuyo
 * score (0–100) se fija entero, sin mirar sus elementos.
 */
export function calcularPlan(
  rubros: readonly RubroResuelto[],
  adicionales: Readonly<Record<string, number>>,
  fijos: Readonly<Record<string, number>> = {},
): { rubros: RubroCalculado[]; final: number } {
  const calculados = rubros.map((r) => {
    const propio = scoreDeRubro(r, adicionales);
    const fijo = r.id in fijos;
    const score = fijo ? recortar(fijos[r.id]) : propio.score;
    const penalizaciones = fijo ? 0 : propio.penalizaciones;
    return { id: r.id, score: redondear(score), aporte: redondear((score * r.peso) / 100), penalizaciones };
  });
  return { rubros: calculados, final: redondear(calculados.reduce((s, r) => s + r.aporte, 0)) };
}

/** Una copia de los rubros con lo que cambia el escenario. No toca la original. */
export function aplicarEscenario(rubros: readonly RubroResuelto[], esc: Escenario): RubroResuelto[] {
  return rubros.map((r) => ({
    ...r,
    competencias: r.competencias?.map((c) =>
      c.id in esc.competencias ? { ...c, valor: esc.competencias[c.id], penalizacion: false } : { ...c }),
    actividades: r.actividades?.map((a) =>
      a.id in esc.actividades ? { ...a, ganado: (a.planeado * esc.actividades[a.id]) / 100 } : { ...a }),
  }));
}

/** Parte del rubro (0–1) que todavía no tiene calificación. */
function fraccionPendiente(r: RubroResuelto, reales: Readonly<Record<string, number>>): number {
  if (r.tipo === 'adicional') return r.id in reales ? 0 : 1;
  if (r.tipo === 'actividades') return 0;
  const items = r.competencias ?? [];
  const peso = pesoDeCompetencia(items);
  const total = items.reduce((s, c) => s + peso(c), 0);
  const sinEvaluar = items.filter((c) => c.valor === null && !c.penalizacion).reduce((s, c) => s + peso(c), 0);
  return total > 0 ? sinEvaluar / total : 0;
}

/**
 * Puntos de la final que todavía no tienen calificación: competencias sin
 * evaluar (su parte del rubro) y adicionales sin capturar. Las actividades
 * cuentan como calificadas: la plataforma no distingue «0» de «pendiente».
 */
export function pesoPendiente(rubros: readonly RubroResuelto[], reales: Readonly<Record<string, number>>): number {
  return redondear(rubros.reduce((s, r) => s + r.peso * fraccionPendiente(r, reales), 0));
}

export type Necesario =
  | { tipo: 'logrado' }
  | { tipo: 'necesitas'; pct: number }
  | { tipo: 'imposible'; maximo: number };

/** Qué promedio hace falta en lo pendiente para llegar a `meta`, si lo real va en `final`. */
export function necesarioParaMeta(final: number, pendiente: number, meta: number): Necesario {
  if (final >= meta) return { tipo: 'logrado' };
  const pct = pendiente > 0 ? ((meta - final) / pendiente) * 100 : Infinity;
  if (pct > 100) return { tipo: 'imposible', maximo: redondear(final + pendiente) };
  return { tipo: 'necesitas', pct: Math.ceil(pct) };
}
