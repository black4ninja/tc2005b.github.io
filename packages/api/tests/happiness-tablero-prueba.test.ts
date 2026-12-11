/**
 * Tablero de Happiness Door y el estudiante de prueba, contra el API en
 * memoria: cada profesor ve las entradas de SU estudiante de prueba, marcadas;
 * las del de otro profesor no salen, y la exportación no lleva ninguna.
 */
import Parse from 'parse/node.js';
import { arrancarApiEnMemoria, TIEMPO_ARRANQUE, type ApiEnMemoria } from './helpers/api-en-memoria';

let api: ApiEnMemoria;
let grupoId: string;
const ids: Record<string, string> = {};
const DIA = '2026-12-10';

async function crear(clase: string, attrs: Record<string, unknown>): Promise<Parse.Object> {
  const o = new Parse.Object(clase);
  o.set({ ...attrs, active: true, exists: true });
  return o.save(null, { useMasterKey: true });
}

const comoStaff = (userId: string, ruta: string) =>
  fetch(`${api.url}/api/admin/grupos/${grupoId}/happiness/${ruta}`, { headers: { 'x-app-user-id': userId } })
    .then((r) => r.json());

beforeAll(async () => {
  api = await arrancarApiEnMemoria();
  const grupo = await crear('Grupo', { name: 'Grupo Happiness', herramientas: ['happiness'] });
  grupoId = grupo.id!;
  const prof1 = await crear('AppUser', { email: 'p1@prueba.mx', name: 'Prof Uno', userType: 'admin' });
  const prof2 = await crear('AppUser', { email: 'p2@prueba.mx', name: 'Prof Dos', userType: 'admin' });
  const alumno = await crear('AppUser', { email: 'a@prueba.mx', name: 'Alumno Real', userType: 'alumno' });
  const prueba1 = await crear('AppUser', { email: 'x1@prueba.invalid', name: 'Estudiante de prueba (Prof Uno)', userType: 'alumno', esPrueba: true, pruebaDe: prof1 });
  const prueba2 = await crear('AppUser', { email: 'x2@prueba.invalid', name: 'Estudiante de prueba (Prof Dos)', userType: 'alumno', esPrueba: true, pruebaDe: prof2 });
  Object.assign(ids, { prof1: prof1.id, prof2: prof2.id });
  for (const [autor, texto] of [[alumno, 'del alumno'], [prueba1, 'prueba de Uno'], [prueba2, 'prueba de Dos']] as const) {
    await crear('HappinessEntrada', { grupo, autor, rolAutor: 'alumno', dia: DIA, estado: 'feliz', texto });
  }
}, TIEMPO_ARRANQUE);

afterAll(async () => {
  await api?.detener();
});

const textos = (entradas: { texto: string }[]) => entradas.map((e) => e.texto).sort();

describe('GET /admin/grupos/:grupoId/happiness/tablero', () => {
  it('el profesor ve las de los alumnos y las de SU estudiante de prueba, marcadas', async () => {
    const r = await comoStaff(ids.prof1, `tablero?dia=${DIA}`);
    expect(textos(r.entradas)).toEqual(['del alumno', 'prueba de Uno']);
    const suya = r.entradas.find((e: { texto: string }) => e.texto === 'prueba de Uno');
    expect(suya.autor.esPrueba).toBe(true);
  });

  it('cada profesor ve solo su propio estudiante de prueba', async () => {
    const r = await comoStaff(ids.prof2, `tablero?dia=${DIA}`);
    expect(textos(r.entradas)).toEqual(['del alumno', 'prueba de Dos']);
  });

  it('la exportación (histórico) no lleva ninguna entrada de prueba', async () => {
    const r = await comoStaff(ids.prof1, 'historico');
    expect(textos(r.entradas)).toEqual(['del alumno']);
  });
});
