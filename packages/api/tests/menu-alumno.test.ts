import { describe, it, expect } from 'vitest';
import { modulosDelMenu } from '../src/services/menu-alumno.js';

const vacio = { competencias: [], actividades: [], preguntas: [], ejercicios: [], diagramas: [] };

describe('modulosDelMenu', () => {
  it('enseña la Calculadora cuando alguna materia del grupo tiene plan', () => {
    expect(modulosDelMenu(vacio, [], true).calculadora).toBe(true);
  });

  it('la oculta si ninguna materia tiene plan', () => {
    expect(modulosDelMenu(vacio, [], false).calculadora).toBe(false);
  });

  it('las secciones de materia salen de si alguna colección las tiene encendidas', () => {
    const m = modulosDelMenu({ ...vacio, actividades: ['c1'], preguntas: ['c1'] }, [], false);
    expect(m).toMatchObject({ competencias: false, actividades: true, malla: true, preguntas: true });
  });

  it('Scrum y Happiness Door salen de las herramientas del grupo', () => {
    expect(modulosDelMenu(vacio, ['happiness'], false)).toMatchObject({ scrum: false, happiness: true });
  });
});
