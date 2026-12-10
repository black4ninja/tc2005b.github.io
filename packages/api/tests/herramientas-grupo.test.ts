/**
 * Herramientas del grupo (Entrevistas, Scrum, Happiness Door): viven en el
 * grupo, no en una materia. Los grupos configurados antes del campo se leen
 * como siempre. Corre sin servidor.
 */
import { describe, it, expect } from 'vitest';
import { herramientasDelGrupo, esHerramientaGrupo } from '../src/models/modulos-contenido.js';

describe('herramientasDelGrupo', () => {
  it('con la lista guardada, manda la lista', () => {
    expect(herramientasDelGrupo(['scrum'], ['c1'], { c1: ['happiness'] })).toEqual(['scrum']);
  });

  it('una lista vacía es «ninguna», no «como antes»', () => {
    expect(herramientasDelGrupo([], ['c1'], { c1: ['scrum', 'happiness'] })).toEqual([]);
  });

  it('ignora basura en la lista guardada', () => {
    expect(herramientasDelGrupo(['scrum', 'otra', 7], [], undefined)).toEqual(['scrum']);
  });

  it('sin el campo: Entrevistas siempre, como se comportaba', () => {
    expect(herramientasDelGrupo(undefined, [], undefined)).toEqual(['entrevistas']);
  });

  it('sin el campo: Scrum y Happiness si alguna colección los tenía', () => {
    expect(herramientasDelGrupo(undefined, ['c1', 'c2'], { c2: ['happiness'] }))
      .toEqual(['entrevistas', 'happiness']);
  });

  it('sin el campo: no cuenta colecciones que ya no son del grupo', () => {
    expect(herramientasDelGrupo(undefined, ['c1'], { c9: ['scrum'] })).toEqual(['entrevistas']);
  });
});

describe('esHerramientaGrupo', () => {
  it('reconoce solo las tres', () => {
    expect(['entrevistas', 'scrum', 'happiness'].every(esHerramientaGrupo)).toBe(true);
    expect(esHerramientaGrupo('preguntas')).toBe(false);
    expect(esHerramientaGrupo(undefined)).toBe(false);
  });
});
