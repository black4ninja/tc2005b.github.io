import { describe, it, expect } from 'vitest';
import {
  codigoCompetencia,
  coincideBusqueda,
  nivelDe,
  nombreSinCodigo,
  promedioCompetencia,
  totalAlumno,
  valorOrden,
  type CeldaResumen,
} from './resumenCompetencias';

const celda = (porcentaje: number | null, penalizacion = false, obtenidos = 0): CeldaResumen => ({
  intento: 1,
  actual: { porcentaje, penalizacion },
  anterior: null,
  obtenidos,
});
const sinEvaluar: CeldaResumen = { intento: null, actual: null, anterior: null, obtenidos: 0 };

describe('codigoCompetencia', () => {
  it('saca la clave con punto, dos puntos o espacio', () => {
    expect(codigoCompetencia('SICT0203. Desarrollo de escenarios', 0)).toBe('SICT0203');
    expect(codigoCompetencia('STC0204: Desarrollo de componentes', 0)).toBe('STC0204');
    expect(codigoCompetencia('STC0201 \nAplicación de metodologías', 0)).toBe('STC0201');
  });
  it('sin clave cae a la posición', () => {
    expect(codigoCompetencia('Bloqueo y etiquetado de energías (LOTO)', 2)).toBe('C3');
  });
});

describe('nombreSinCodigo', () => {
  it('quita clave, separador y punto final', () => {
    expect(nombreSinCodigo('STC0303. Integración de seguridad en proyectos.')).toBe('Integración de seguridad en proyectos');
    expect(nombreSinCodigo('STC0201 \nAplicación de metodologías')).toBe('Aplicación de metodologías');
  });
  it('sin clave deja el nombre', () => {
    expect(nombreSinCodigo('Arranque y paro seguro')).toBe('Arranque y paro seguro');
  });
});

describe('nivelDe', () => {
  it('reparte por los cortes de la rúbrica', () => {
    expect(nivelDe({ porcentaje: 100, penalizacion: false }).clave).toBe('destacado');
    expect(nivelDe({ porcentaje: 85, penalizacion: false }).clave).toBe('solido');
    expect(nivelDe({ porcentaje: 70, penalizacion: false }).clave).toBe('basico');
    expect(nivelDe({ porcentaje: 15, penalizacion: false }).clave).toBe('incipienteA');
    expect(nivelDe({ porcentaje: 0, penalizacion: false }).clave).toBe('incipienteB');
    expect(nivelDe({ porcentaje: null, penalizacion: true }).clave).toBe('penalizacion');
  });
});

describe('promedioCompetencia', () => {
  it('promedia solo a los evaluados y la sanción vale 0', () => {
    const r = promedioCompetencia([celda(100), celda(70), celda(null, true), sinEvaluar, undefined]);
    expect(r.evaluados).toBe(3);
    expect(r.total).toBe(5);
    expect(r.promedio).toBeCloseTo(170 / 3);
  });
  it('sin evaluados no hay promedio', () => {
    expect(promedioCompetencia([sinEvaluar]).promedio).toBeNull();
  });
});

describe('totalAlumno y valorOrden', () => {
  it('suma lo obtenido, sanciones incluidas', () => {
    expect(totalAlumno({ a: celda(85, false, 17), b: celda(null, true, -30) })).toBe(-13);
    expect(totalAlumno(undefined)).toBe(0);
  });
  it('la sanción ordena por debajo del 0 y sin evaluar es null', () => {
    expect(valorOrden(celda(null, true))).toBe(-1);
    expect(valorOrden(celda(0))).toBe(0);
    expect(valorOrden(sinEvaluar)).toBeNull();
  });
});

describe('coincideBusqueda', () => {
  const a = { name: 'Acosta Ruiz, Ana Sofía', matricula: 'A01234567' };
  it('sin búsqueda pasan todos', () => {
    expect(coincideBusqueda(a, '  ')).toBe(true);
  });
  it('ignora acentos, mayúsculas y el orden de las palabras', () => {
    expect(coincideBusqueda(a, 'SOFIA acosta')).toBe(true);
    expect(coincideBusqueda(a, 'ana ruiz')).toBe(true);
  });
  it('busca también por matrícula', () => {
    expect(coincideBusqueda(a, 'a0123')).toBe(true);
  });
  it('todas las palabras tienen que estar', () => {
    expect(coincideBusqueda(a, 'ana lopez')).toBe(false);
  });
});
