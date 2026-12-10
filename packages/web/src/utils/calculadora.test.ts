import { describe, it, expect } from 'vitest';
import {
  scoreCompetencias,
  scoreActividades,
  scoreAdicional,
  calcularPlan,
  aplicarEscenario,
  escenarioVacio,
  pesoPendiente,
  necesarioParaMeta,
  type RubroResuelto,
} from './calculadora';

describe('scoreCompetencias', () => {
  it('pondera por puntos', () => {
    // 10 pts al 100 % y 30 pts al 70 % → (10 + 21) / 40 = 77.5
    expect(scoreCompetencias([
      { id: 'a', puntos: 10, valor: 100, penalizacion: false },
      { id: 'b', puntos: 30, valor: 70, penalizacion: false },
    ]).score).toBeCloseTo(77.5);
  });

  it('sin puntos en ninguna, promedio simple', () => {
    expect(scoreCompetencias([
      { id: 'a', puntos: 0, valor: 100, penalizacion: false },
      { id: 'b', puntos: 0, valor: 70, penalizacion: false },
    ]).score).toBeCloseTo(85);
  });

  it('sin evaluar cuenta 0', () => {
    expect(scoreCompetencias([
      { id: 'a', puntos: 10, valor: null, penalizacion: false },
      { id: 'b', puntos: 10, valor: 100, penalizacion: false },
    ]).score).toBeCloseTo(50);
  });

  it('la sanción vale 0 y resta 30 al rubro, con suelo en 0', () => {
    const r = scoreCompetencias([
      { id: 'a', puntos: 10, valor: null, penalizacion: true },
      { id: 'b', puntos: 10, valor: 100, penalizacion: false },
    ]);
    expect(r.penalizaciones).toBe(1);
    expect(r.score).toBeCloseTo(20);
    expect(scoreCompetencias([{ id: 'a', puntos: 1, valor: null, penalizacion: true }]).score).toBe(0);
  });

  it('vacío es 0, no NaN', () => {
    expect(scoreCompetencias([]).score).toBe(0);
  });
});

describe('scoreActividades', () => {
  it('ganado sobre planeado', () => {
    expect(scoreActividades([{ id: 'x', planeado: 10, ganado: 5 }, { id: 'y', planeado: 10, ganado: 10 }])).toBeCloseTo(75);
  });
  it('sin planeado es 0', () => {
    expect(scoreActividades([{ id: 'x', planeado: 0, ganado: 0 }])).toBe(0);
  });
});

describe('scoreAdicional', () => {
  it('escala a 100 y recorta', () => {
    expect(scoreAdicional(8, 10)).toBeCloseTo(80);
    expect(scoreAdicional(12, 10)).toBe(100);
    expect(scoreAdicional(-1, 10)).toBe(0);
    expect(scoreAdicional(null, 10)).toBe(0);
  });
});

const plan: RubroResuelto[] = [
  { id: 'r1', nombre: 'Competencias', peso: 60, tipo: 'competencias', competencias: [
    { id: 'c1', nombre: 'C1', puntos: 10, valor: 70, penalizacion: false },
    { id: 'c2', nombre: 'C2', puntos: 10, valor: null, penalizacion: false },
  ] },
  { id: 'r2', nombre: 'Actividades', peso: 20, tipo: 'actividades', actividades: [
    { id: 'a1', nombre: 'A1', planeado: 10, ganado: 10 },
  ] },
  { id: 'r3', nombre: 'Examen Canvas', peso: 20, tipo: 'adicional', escala: 100 },
];

describe('calcularPlan', () => {
  it('suma las aportaciones por peso; el adicional sin capturar cuenta 0', () => {
    const r = calcularPlan(plan, {});
    // r1: 35 × 0.6 = 21 · r2: 100 × 0.2 = 20 · r3: 0
    expect(r.rubros.map((x) => x.aporte)).toEqual([21, 20, 0]);
    expect(r.final).toBeCloseTo(41);
  });

  it('con el adicional real capturado', () => {
    expect(calcularPlan(plan, { r3: 90 }).final).toBeCloseTo(59);
  });
});

describe('aplicarEscenario', () => {
  it('cambia solo lo que el escenario toca y no muta lo real', () => {
    const esc = { ...escenarioVacio(), competencias: { c2: 100 }, actividades: { a1: 50 }, adicionales: { r3: 80 } };
    const r = calcularPlan(aplicarEscenario(plan, esc), esc.adicionales);
    // r1: (70+100)/2 = 85 × .6 = 51 · r2: 50 × .2 = 10 · r3: 80 × .2 = 16
    expect(r.final).toBeCloseTo(77);
    expect(plan[0].competencias![1].valor).toBeNull();
    expect(plan[1].actividades![0].ganado).toBe(10);
  });

  it('subir una sancionada a un nivel le quita la sanción', () => {
    const conSancion: RubroResuelto[] = [{ id: 'r', nombre: 'C', peso: 100, tipo: 'competencias', competencias: [
      { id: 'c', nombre: 'C', puntos: 1, valor: null, penalizacion: true },
    ] }];
    const esc = { ...escenarioVacio(), competencias: { c: 85 } };
    expect(calcularPlan(aplicarEscenario(conSancion, esc), {}).final).toBeCloseTo(85);
  });
});

describe('escenario por rubro', () => {
  const rubros: RubroResuelto[] = [
    { id: 'r1', nombre: 'A', peso: 60, tipo: 'competencias', competencias: [{ id: 'k', puntos: 0, valor: 50, penalizacion: false }] },
    { id: 'r2', nombre: 'B', peso: 40, tipo: 'adicional', escala: 10 },
  ];
  it('fija el score de un rubro sin mirar sus elementos', () => {
    const r = calcularPlan(rubros, { r2: 5 }, { r1: 100 });
    expect(r.rubros[0].score).toBe(100);
    expect(r.final).toBe(80); // 60 + 40·50 %
  });
});

describe('pesoPendiente', () => {
  it('suma lo que aún no tiene calificación: competencias sin evaluar (por su parte) y adicionales sin capturar', () => {
    const rubros: RubroResuelto[] = [
      { id: 'r1', nombre: 'A', peso: 50, tipo: 'competencias', competencias: [
        { id: 'k1', puntos: 30, valor: 85, penalizacion: false },
        { id: 'k2', puntos: 10, valor: null, penalizacion: false },
        { id: 'k3', puntos: 10, valor: null, penalizacion: true },
      ] },
      { id: 'r2', nombre: 'B', peso: 30, tipo: 'adicional' },
      { id: 'r3', nombre: 'C', peso: 20, tipo: 'adicional' },
    ];
    // r1: 10 de 50 puntos sin evaluar (la sanción sí cuenta como evaluada) → 10 %; r3 sin capturar → 20
    expect(pesoPendiente(rubros, { r2: 90 })).toBe(30);
  });
});

describe('necesarioParaMeta', () => {
  it('dice el promedio que hace falta en lo pendiente', () => {
    expect(necesarioParaMeta(50, 40, 70)).toEqual({ tipo: 'necesitas', pct: 50 });
  });
  it('ya logrado', () => {
    expect(necesarioParaMeta(75, 20, 70)).toEqual({ tipo: 'logrado' });
  });
  it('imposible: ni con 100 en todo lo pendiente', () => {
    expect(necesarioParaMeta(20, 30, 70)).toEqual({ tipo: 'imposible', maximo: 50 });
  });
  it('sin pendiente y sin llegar', () => {
    expect(necesarioParaMeta(60, 0, 70)).toEqual({ tipo: 'imposible', maximo: 60 });
  });
});
