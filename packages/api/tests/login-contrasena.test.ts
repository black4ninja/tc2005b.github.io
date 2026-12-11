/**
 * Inicio de sesión con contraseña, contra el API en memoria.
 *
 * Un alumno que copia su matrícula de un correo o de Canvas suele arrastrar un
 * espacio al final, y antes eso daba «Credenciales inválidas».
 */
import Parse from 'parse/node.js';
import bcrypt from 'bcryptjs';
import { arrancarApiEnMemoria, TIEMPO_ARRANQUE, type ApiEnMemoria } from './helpers/api-en-memoria';

let api: ApiEnMemoria;

async function crearAlumno(email: string, password: string): Promise<string> {
  const u = new Parse.Object('AppUser');
  u.set({ email, name: 'Alumno', userType: 'alumno', passwordHash: await bcrypt.hash(password, 4), active: true, exists: true });
  await u.save(null, { useMasterKey: true });
  return u.id!;
}

const cambiar = (userId: string, nueva: string) =>
  fetch(`${api.url}/api/alumno/cambiar-password`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'x-app-user-id': userId },
    body: JSON.stringify({ newPassword: nueva, confirmPassword: nueva }),
  }).then(async (r) => ({ status: r.status, body: await r.json() }));

const entrar = (email: string, password: string) =>
  fetch(`${api.url}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  }).then((r) => r.status);

beforeAll(async () => {
  api = await arrancarApiEnMemoria();
  await crearAlumno('a@prueba.mx', 'A01234567');
  await crearAlumno('espacios@prueba.mx', ' con espacios ');
}, TIEMPO_ARRANQUE);

afterAll(async () => {
  await api?.detener();
});

describe('POST /auth/login', () => {
  it('entra con la contraseña exacta', async () => {
    expect(await entrar('a@prueba.mx', 'A01234567')).toBe(200);
  });

  it('entra aunque la contraseña lleve espacios pegados al principio o al final', async () => {
    expect(await entrar('a@prueba.mx', ' A01234567 ')).toBe(200);
    expect(await entrar('a@prueba.mx', 'A01234567\n')).toBe(200);
  });

  it('una contraseña que de verdad lleva espacios sigue entrando tal cual', async () => {
    expect(await entrar('espacios@prueba.mx', ' con espacios ')).toBe(200);
  });

  it('no deja pasar una contraseña distinta', async () => {
    expect(await entrar('a@prueba.mx', 'A0123456')).toBe(401);
    expect(await entrar('a@prueba.mx', 'A01 234567')).toBe(401);
  });
});

describe('PUT /alumno/cambiar-password', () => {
  it('no acepta una contraseña nueva con espacios, y la anterior sigue sirviendo', async () => {
    const id = await crearAlumno('cambia@prueba.mx', 'Anterior1');
    const r = await cambiar(id, 'Nueva 2026');
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/espacios/);
    expect(await entrar('cambia@prueba.mx', 'Anterior1')).toBe(200);
  });

  it('acepta una sin espacios y con ella se entra', async () => {
    const id = await crearAlumno('cambia2@prueba.mx', 'Anterior1');
    expect((await cambiar(id, 'Nueva2026')).status).toBe(200);
    expect(await entrar('cambia2@prueba.mx', 'Nueva2026')).toBe(200);
  });
});
