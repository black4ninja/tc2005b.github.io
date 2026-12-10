/** Validación del plan de la calculadora de una materia. Corre sin servidor. */
import { describe, it, expect } from 'vitest';
import { normalizarPlanCalculadora } from '../src/models/calculadora.js';

const ok = (r: ReturnType<typeof normalizarPlanCalculadora>) => {
  if ('error' in r) throw new Error(r.error);
  return r.plan;
};

describe('normalizarPlanCalculadora', () => {
  it('un plan vacío vale: la materia simplemente no tiene calculadora', () => {
    expect(ok(normalizarPlanCalculadora({ rubros: [] })).rubros).toEqual([]);
  });

  it('acepta los tres tipos, limpia y conserva el orden', () => {
    const plan = ok(normalizarPlanCalculadora({ rubros: [
      { id: 'a', nombre: '  Competencias  ', peso: 60, tipo: 'competencias', ids: ['c1', 'c1', 'c2'] },
      { id: 'b', nombre: 'Actividades', peso: 20, tipo: 'actividades', ids: ['x'] },
      { nombre: 'Examen Canvas', peso: 20, tipo: 'adicional', escala: 10, descripcion: 'Parcial 1' },
    ] }));
    expect(plan.rubros.map((r) => r.nombre)).toEqual(['Competencias', 'Actividades', 'Examen Canvas']);
    expect(plan.rubros[0].ids).toEqual(['c1', 'c2']);
    expect(plan.rubros[2].escala).toBe(10);
    expect(plan.rubros[2].id).toMatch(/\w+/);
    expect(plan.rubros[2].ids).toBeUndefined();
  });

  it('los pesos tienen que sumar 100', () => {
    const r = normalizarPlanCalculadora({ rubros: [
      { id: 'a', nombre: 'A', peso: 60, tipo: 'adicional' },
      { id: 'b', nombre: 'B', peso: 30, tipo: 'adicional' },
    ] });
    expect('error' in r && r.error).toMatch(/100/);
  });

  it('rechaza tipo inválido, nombre vacío y rubro de plataforma sin nada elegido', () => {
    expect('error' in normalizarPlanCalculadora({ rubros: [{ nombre: 'A', peso: 100, tipo: 'otro' }] })).toBe(true);
    expect('error' in normalizarPlanCalculadora({ rubros: [{ nombre: ' ', peso: 100, tipo: 'adicional' }] })).toBe(true);
    expect('error' in normalizarPlanCalculadora({ rubros: [{ nombre: 'A', peso: 100, tipo: 'competencias', ids: [] }] })).toBe(true);
  });

  it('rechaza pesos fuera de rango y escalas inválidas', () => {
    expect('error' in normalizarPlanCalculadora({ rubros: [{ nombre: 'A', peso: -5, tipo: 'adicional' }, { nombre: 'B', peso: 105, tipo: 'adicional' }] })).toBe(true);
    expect('error' in normalizarPlanCalculadora({ rubros: [{ nombre: 'A', peso: 100, tipo: 'adicional', escala: 0 }] })).toBe(true);
  });

  it('rechaza lo que no es un plan', () => {
    expect('error' in normalizarPlanCalculadora(null)).toBe(true);
    expect('error' in normalizarPlanCalculadora({ rubros: 'x' })).toBe(true);
  });
});
