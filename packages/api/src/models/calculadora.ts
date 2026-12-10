import crypto from 'node:crypto';

/**
 * Plan de la calculadora de calificación de una MATERIA (`Coleccion.calculadora`).
 *
 * Vale para todos los grupos que tienen la materia, como el wiki. Es una lista
 * de rubros que suman 100 %:
 *  - `competencias` / `actividades`: salen de la plataforma; `ids` son las
 *    competencias (`Competencia`) o las plantillas de actividad
 *    (`ActividadEvaluacion`) de la materia que cuentan en el rubro.
 *  - `adicional`: algo que la plataforma no tiene (un examen de Canvas…); lo
 *    escribe el alumno en su calculadora. `escala` = sobre cuánto se califica.
 *
 * El cálculo vive en el front (`web/src/utils/calculadora.ts`): aquí solo se
 * valida lo que se guarda.
 */
export const TIPOS_RUBRO = ['competencias', 'actividades', 'adicional'] as const;
export type TipoRubro = (typeof TIPOS_RUBRO)[number];

export interface RubroCalculadora {
  id: string;
  nombre: string;
  peso: number;
  tipo: TipoRubro;
  descripcion?: string;
  ids?: string[];
  escala?: number;
}

export interface PlanCalculadora {
  rubros: RubroCalculadora[];
}

const MAX_RUBROS = 20;
const MAX_NOMBRE = 80;
const MAX_DESCRIPCION = 200;
const TOLERANCIA = 0.01;

type Resultado = { plan: PlanCalculadora } | { error: string };

function texto(v: unknown, max: number): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

function leerPeso(v: unknown): number | null {
  const peso = Number(v);
  return Number.isFinite(peso) && peso >= 0 && peso <= 100 ? Math.round(peso * 100) / 100 : null;
}

/** El id que manda el cliente, o uno nuevo: el rubro lo conserva entre guardados. */
function leerId(v: unknown): string {
  return typeof v === 'string' && v.trim() ? v.trim().slice(0, 40) : crypto.randomBytes(6).toString('hex');
}

/** Nombre, tipo y peso: lo que todo rubro necesita. */
function base(r: any, n: number): RubroCalculadora | string {
  if (!r || typeof r !== 'object') return `El rubro ${n} no es válido.`;
  const nombre = texto(r.nombre, MAX_NOMBRE);
  if (!nombre) return `El rubro ${n} necesita un nombre.`;
  if (!TIPOS_RUBRO.includes(r.tipo)) return `«${nombre}»: tipo de rubro inválido.`;
  const peso = leerPeso(r.peso);
  if (peso === null) return `«${nombre}»: el peso va de 0 a 100.`;
  const rubro: RubroCalculadora = { id: leerId(r.id), nombre, peso, tipo: r.tipo };
  const descripcion = texto(r.descripcion, MAX_DESCRIPCION);
  if (descripcion) rubro.descripcion = descripcion;
  return rubro;
}

/** Adicional: sobre cuánto se califica (100 si no se dice). */
function conEscala(rubro: RubroCalculadora, escalaIn: unknown): RubroCalculadora | string {
  const escala = escalaIn === undefined || escalaIn === null || escalaIn === '' ? 100 : Number(escalaIn);
  if (!Number.isFinite(escala) || escala <= 0 || escala > 1000) return `«${rubro.nombre}»: la escala va de 1 a 1000.`;
  return { ...rubro, escala };
}

/** De la plataforma: lo elegido, sin repetidos y al menos uno. */
function conIds(rubro: RubroCalculadora, idsIn: unknown): RubroCalculadora | string {
  const ids = Array.isArray(idsIn)
    ? [...new Set(idsIn.filter((x): x is string => typeof x === 'string' && x.trim() !== ''))]
    : [];
  if (ids.length > 0) return { ...rubro, ids };
  return `«${rubro.nombre}»: elige al menos una ${rubro.tipo === 'competencias' ? 'competencia' : 'actividad'}.`;
}

function normalizarRubro(r: any, i: number): RubroCalculadora | string {
  const rubro = base(r, i + 1);
  if (typeof rubro === 'string') return rubro;
  return rubro.tipo === 'adicional' ? conEscala(rubro, r.escala) : conIds(rubro, r.ids);
}

/** Valida y limpia un plan que llega del cliente. */
export function normalizarPlanCalculadora(entrada: unknown): Resultado {
  const rubrosIn = (entrada as { rubros?: unknown } | null)?.rubros;
  if (!Array.isArray(rubrosIn)) return { error: 'Se espera un plan con su lista de rubros.' };
  if (rubrosIn.length > MAX_RUBROS) return { error: `Como máximo ${MAX_RUBROS} rubros.` };

  const rubros: RubroCalculadora[] = [];
  for (const [i, r] of rubrosIn.entries()) {
    const limpio = normalizarRubro(r, i);
    if (typeof limpio === 'string') return { error: limpio };
    rubros.push(limpio);
  }

  const suma = rubros.reduce((s, r) => s + r.peso, 0);
  if (rubros.length > 0 && Math.abs(suma - 100) > TOLERANCIA) {
    return { error: `Los pesos suman ${Math.round(suma * 100) / 100} %; tienen que sumar 100 %.` };
  }
  return { plan: { rubros } };
}

/** El plan guardado en una colección (Parse.Object cualquiera); vacío si no tiene. */
export function planDe(coleccion: { get(campo: string): unknown }): PlanCalculadora {
  const plan = coleccion.get('calculadora') as PlanCalculadora | undefined;
  return plan && Array.isArray(plan.rubros) ? plan : { rubros: [] };
}
