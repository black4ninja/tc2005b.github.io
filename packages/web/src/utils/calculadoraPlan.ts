/**
 * Copiar el plan de la calculadora de OTRA materia a esta. Los rubros
 * adicionales pasan tal cual; los de competencias o actividades apuntan a
 * elementos de la otra materia, así que se emparejan por nombre con los de
 * esta y los que no tienen pareja se reportan para que el profesor decida.
 */

export type TipoRubro = 'competencias' | 'actividades' | 'adicional';
type TipoPlataforma = Exclude<TipoRubro, 'adicional'>;

export interface RubroPlan {
  id: string;
  nombre: string;
  peso: number;
  tipo: TipoRubro;
  descripcion?: string;
  ids?: string[];
  escala?: number;
}

export interface Elemento { id: string; nombre: string }

/** Un rubro de la materia origen, con los NOMBRES de sus elementos. */
export interface RubroOrigen extends Omit<RubroPlan, 'ids'> {
  elementos?: Elemento[];
}

export type OpcionesPlan = Record<TipoPlataforma, Elemento[]>;

const normalizar = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').trim().toLowerCase();

function emparejar(elementos: Elemento[], destino: Elemento[], sinPareja: string[]): string[] {
  const porNombre = new Map(destino.map((o) => [normalizar(o.nombre), o.id]));
  return elementos.flatMap((e) => {
    const id = porNombre.get(normalizar(e.nombre));
    if (!id) sinPareja.push(e.nombre);
    return id ? [id] : [];
  });
}

export function adaptarPlan(
  origen: RubroOrigen[],
  opciones: OpcionesPlan,
  nuevoId: () => string,
): { rubros: RubroPlan[]; sinPareja: string[] } {
  const sinPareja: string[] = [];
  const rubros = origen.map(({ elementos = [], ...r }): RubroPlan => {
    const base = { ...r, id: nuevoId() };
    return r.tipo === 'adicional' ? base : { ...base, ids: emparejar(elementos, opciones[r.tipo], sinPareja) };
  });
  return { rubros, sinPareja };
}
