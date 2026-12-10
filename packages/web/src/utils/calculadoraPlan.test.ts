import { describe, it, expect } from 'vitest';
import { adaptarPlan, type RubroOrigen } from './calculadoraPlan';

const opciones = {
  competencias: [{ id: 'c1', nombre: 'Diseño de software' }, { id: 'c2', nombre: 'Pruebas' }],
  actividades: [{ id: 'a1', nombre: 'Examen práctico' }],
};

let n = 0;
const ids = () => `n${++n}`;

describe('adaptarPlan', () => {
  it('copia nombre, peso, escala e indicación de los adicionales', () => {
    const origen: RubroOrigen[] = [{ id: 'x', nombre: 'Canvas', peso: 40, tipo: 'adicional', escala: 10, descripcion: 'Tu parcial' }];
    const { rubros, sinPareja } = adaptarPlan(origen, opciones, ids);
    expect(rubros).toEqual([{ id: expect.any(String), nombre: 'Canvas', peso: 40, tipo: 'adicional', escala: 10, descripcion: 'Tu parcial' }]);
    expect(sinPareja).toEqual([]);
  });

  it('empareja los elementos por nombre, sin importar acentos ni mayúsculas', () => {
    const origen: RubroOrigen[] = [{
      id: 'x', nombre: 'Técnicas', peso: 60, tipo: 'competencias',
      elementos: [{ id: 'otra1', nombre: 'DISENO DE SOFTWARE ' }, { id: 'otra2', nombre: 'pruebas' }],
    }];
    expect(adaptarPlan(origen, opciones, ids).rubros[0].ids).toEqual(['c1', 'c2']);
  });

  it('avisa de los elementos que la materia no tiene y no los copia', () => {
    const origen: RubroOrigen[] = [{
      id: 'x', nombre: 'Prácticas', peso: 100, tipo: 'actividades',
      elementos: [{ id: 'z', nombre: 'Examen práctico' }, { id: 'y', nombre: 'Laboratorio 9' }],
    }];
    const { rubros, sinPareja } = adaptarPlan(origen, opciones, ids);
    expect(rubros[0].ids).toEqual(['a1']);
    expect(sinPareja).toEqual(['Laboratorio 9']);
  });

  it('da ids nuevos a los rubros para no mezclar lo capturado en otra materia', () => {
    const origen: RubroOrigen[] = [
      { id: 'x', nombre: 'A', peso: 50, tipo: 'adicional' },
      { id: 'y', nombre: 'B', peso: 50, tipo: 'adicional' },
    ];
    const r = adaptarPlan(origen, opciones, ids).rubros;
    expect(r.map((x) => x.id)).not.toContain('x');
    expect(new Set(r.map((x) => x.id)).size).toBe(2);
  });
});
