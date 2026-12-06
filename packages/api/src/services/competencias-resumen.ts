/**
 * Resumen de competencias del grupo: lo que vale HOY cada competencia de cada
 * alumno, para la pestaña de solo lectura de la lista de alumnos.
 *
 * El criterio es el del paquete de evaluación —el mismo que suma la columna de
 * puntos y el que ve el alumno en su pantalla—, así que la tabla, la columna y
 * la vista del alumno no pueden contar historias distintas.
 */
import {
  esPenalizacion,
  parseValorCompetencia,
  periodoEvaluado,
  puntosCompetencia,
} from '@tc2005b/evaluacion';

export interface RegistroCompetencia {
  puntos?: number | string | null;
  valorPeriodo1?: string | number | null;
  valorPeriodo2?: string | number | null;
  retroPeriodo1?: string | null;
  retroPeriodo2?: string | null;
}

/** Un valor ya leído: el porcentaje del nivel, o la sanción. */
export interface ValorNivel {
  /** 0–100, o `null` si es la sanción (que no es un porcentaje). */
  porcentaje: number | null;
  penalizacion: boolean;
}

export interface CeldaResumen {
  /** El intento que cuenta; `null` = ninguno evaluado. */
  intento: 1 | 2 | null;
  /** Lo que vale el intento que cuenta; `null` si no hay ninguno. */
  actual: ValorNivel | null;
  /**
   * El 1.º intento cuando ya cuenta el 2.º: lo que sacó antes, para verlo en
   * chico. `null` si cuenta el 1.º o si el 1.º nunca se evaluó.
   */
  anterior: ValorNivel | null;
  /** Puntos que aporta al total (pueden ser negativos por la sanción). */
  obtenidos: number;
}

function leerValor(valor: unknown): ValorNivel {
  if (esPenalizacion(valor)) return { porcentaje: null, penalizacion: true };
  return { porcentaje: parseValorCompetencia(valor), penalizacion: false };
}

export function celdaResumen(reg: RegistroCompetencia): CeldaResumen {
  const { intento, obtenidos } = puntosCompetencia(reg);
  if (intento === null) return { intento, actual: null, anterior: null, obtenidos };
  const actual = leerValor(intento === 2 ? reg.valorPeriodo2 : reg.valorPeriodo1);
  const anterior = intento === 2 && periodoEvaluado(reg.valorPeriodo1, reg.retroPeriodo1)
    ? leerValor(reg.valorPeriodo1)
    : null;
  return { intento, actual, anterior, obtenidos };
}
