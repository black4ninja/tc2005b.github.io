import { describe, it, expect } from 'vitest';
import { PENALIZACION_VALOR } from '@tc2005b/evaluacion';
import { celdaResumen } from '../src/services/competencias-resumen.js';

describe('celdaResumen', () => {
  it('sin ningún intento evaluado no hay valor (el 0 con el que nace la malla no cuenta)', () => {
    const c = celdaResumen({ puntos: 20, valorPeriodo1: 0, valorPeriodo2: 0, retroPeriodo1: '', retroPeriodo2: '' });
    expect(c).toEqual({ intento: null, actual: null, anterior: null, obtenidos: 0 });
  });

  it('solo con el 1.º evaluado, cuenta el 1.º y no hay anterior', () => {
    const c = celdaResumen({ puntos: 20, valorPeriodo1: 85, valorPeriodo2: 0 });
    expect(c.intento).toBe(1);
    expect(c.actual).toEqual({ porcentaje: 85, penalizacion: false });
    expect(c.anterior).toBeNull();
    expect(c.obtenidos).toBe(17);
  });

  it('con el 2.º evaluado cuenta el 2.º aunque sea más bajo, y el 1.º queda como anterior', () => {
    const c = celdaResumen({ puntos: 10, valorPeriodo1: 100, valorPeriodo2: 70 });
    expect(c.intento).toBe(2);
    expect(c.actual).toEqual({ porcentaje: 70, penalizacion: false });
    expect(c.anterior).toEqual({ porcentaje: 100, penalizacion: false });
    expect(c.obtenidos).toBe(7);
  });

  it('un Incipiente B con retro sí está evaluado', () => {
    const c = celdaResumen({ puntos: 10, valorPeriodo1: 0, retroPeriodo1: 'Le faltó X' });
    expect(c.intento).toBe(1);
    expect(c.actual).toEqual({ porcentaje: 0, penalizacion: false });
  });

  it('la sanción del 1.º se ve como anterior y deja de restar si hay 2.º', () => {
    const c = celdaResumen({ puntos: 10, valorPeriodo1: PENALIZACION_VALOR, valorPeriodo2: 85 });
    expect(c.anterior).toEqual({ porcentaje: null, penalizacion: true });
    expect(c.obtenidos).toBe(8.5);
  });

  it('la sanción vigente resta sus puntos directos', () => {
    const c = celdaResumen({ puntos: 10, valorPeriodo1: PENALIZACION_VALOR });
    expect(c.actual).toEqual({ porcentaje: null, penalizacion: true });
    expect(c.obtenidos).toBeLessThan(0);
  });
});
