/**
 * Estudiante de prueba (estilo Canvas): uno por profesor y grupo, que nunca se
 * mezcla con alumnos reales. Reglas puras; corre sin servidor.
 */
import { describe, it, expect } from 'vitest';
import {
  datosEstudiantePrueba,
  errorEquipoConPrueba,
  sinPrueba,
  nombreParaOtroAlumno,
  venceSesionPrueba,
  SESION_PRUEBA_HORAS,
  idsPruebaEnLista,
  refrescoDeSesion,
  visibleEnTablero,
} from '../src/services/estudiante-prueba.js';

describe('datosEstudiantePrueba', () => {
  it('un estudiante por profesor y grupo, reconocible y sin correo real', () => {
    const d = datosEstudiantePrueba({ id: 'Prof1', name: 'Ana López' }, { id: 'Grp9' });
    expect(d.name).toBe('Estudiante de prueba (Ana López)');
    expect(d.email).toBe('prueba.prof1.grp9@estudiante-prueba.invalid');
    expect(d.matricula).toBe('PRUEBA');
  });

  it('dos profesores en el mismo grupo no comparten estudiante', () => {
    const a = datosEstudiantePrueba({ id: 'p1', name: 'A' }, { id: 'g' });
    const b = datosEstudiantePrueba({ id: 'p2', name: 'B' }, { id: 'g' });
    expect(a.email).not.toBe(b.email);
  });

  it('sin nombre del profesor sigue siendo reconocible', () => {
    expect(datosEstudiantePrueba({ id: 'p', name: '' }, { id: 'g' }).name).toBe('Estudiante de prueba');
  });
});

describe('errorEquipoConPrueba', () => {
  const prueba = new Set(['t1', 't2']);

  it('un equipo solo de alumnos reales vale', () => {
    expect(errorEquipoConPrueba(['a', 'b'], prueba)).toBeNull();
  });

  it('el estudiante de prueba solo en su equipo vale', () => {
    expect(errorEquipoConPrueba(['t1'], prueba)).toBeNull();
  });

  it('mezclarlo con un alumno real no vale', () => {
    expect(errorEquipoConPrueba(['a', 't1'], prueba)).toMatch(/solo/i);
  });

  it('dos estudiantes de prueba juntos tampoco: cada uno va solo', () => {
    expect(errorEquipoConPrueba(['t1', 't2'], prueba)).toMatch(/solo/i);
  });
});

describe('sinPrueba', () => {
  it('quita a los de prueba y deja el orden de los demás', () => {
    const lista = [{ id: 'a' }, { id: 't1' }, { id: 'b' }];
    expect(sinPrueba(lista, (x) => x.id, new Set(['t1']))).toEqual([{ id: 'a' }, { id: 'b' }]);
  });
});

describe('nombreParaOtroAlumno', () => {
  const prueba = new Set(['t1']);
  it('a otro alumno no se le dice quién es el de prueba', () => {
    expect(nombreParaOtroAlumno('t1', 'a', 'Estudiante de prueba (Ana)', prueba)).toBe('');
  });
  it('el propio estudiante de prueba sí ve su nombre', () => {
    expect(nombreParaOtroAlumno('t1', 't1', 'Estudiante de prueba (Ana)', prueba)).toBe('Estudiante de prueba (Ana)');
  });
  it('los alumnos reales se ven como siempre', () => {
    expect(nombreParaOtroAlumno('b', 'a', 'Beto', prueba)).toBe('Beto');
  });
});

describe('venceSesionPrueba', () => {
  it('dura unas horas, no los días de una sesión normal', () => {
    const ahora = new Date('2026-12-10T10:00:00Z');
    expect(venceSesionPrueba(ahora).getTime() - ahora.getTime()).toBe(SESION_PRUEBA_HORAS * 3600_000);
    expect(SESION_PRUEBA_HORAS).toBeLessThanOrEqual(8);
  });
});

describe('idsPruebaEnLista', () => {
  const u = (id: string, esPrueba?: boolean) => ({ alumno: { id, get: (k: string) => (k === 'esPrueba' ? esPrueba : undefined) } });
  it('reconoce a los de prueba por su marca, sin otra consulta', () => {
    expect([...idsPruebaEnLista([u('a'), u('t', true), u('b', false)])]).toEqual(['t']);
  });
});

describe('refrescoDeSesion', () => {
  const MIN5 = 5 * 60_000;
  it('una sesión normal se desliza cuando toca', () => {
    expect(refrescoDeSesion({ esPrueba: false, ahora: MIN5 + 1, ultima: 0, cadaMs: MIN5 })).toBe('deslizar');
  });
  it('antes de tiempo no se toca ninguna', () => {
    expect(refrescoDeSesion({ esPrueba: false, ahora: 10, ultima: 0, cadaMs: MIN5 })).toBe('nada');
    expect(refrescoDeSesion({ esPrueba: true, ahora: 10, ultima: 0, cadaMs: MIN5 })).toBe('nada');
  });
  it('la de prueba NUNCA se desliza: se vuelve a verificar al profesor', () => {
    expect(refrescoDeSesion({ esPrueba: true, ahora: MIN5 + 1, ultima: 0, cadaMs: MIN5 })).toBe('verificar');
  });
});

describe('visibleEnTablero', () => {
  const prof = { id: 'Prof1' };
  const pruebaDe = (dueno: string) => ({ get: (c: string) => (c === 'esPrueba' ? true : c === 'pruebaDe' ? { id: dueno } : undefined) });
  const real = { get: () => undefined };

  it('las entradas de alumnos reales se ven siempre', () => {
    expect(visibleEnTablero(real, prof.id)).toBe(true);
  });

  it('el profesor ve las de SU estudiante de prueba', () => {
    expect(visibleEnTablero(pruebaDe('Prof1'), prof.id)).toBe(true);
  });

  it('las del estudiante de prueba de otro profesor no salen', () => {
    expect(visibleEnTablero(pruebaDe('Prof2'), prof.id)).toBe(false);
  });

  it('sin autor (borrado) no se esconde', () => {
    expect(visibleEnTablero(undefined, prof.id)).toBe(true);
  });
});
