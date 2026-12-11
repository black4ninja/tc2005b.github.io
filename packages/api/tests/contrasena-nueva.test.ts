import { describe, it, expect } from 'vitest';
import { errorDeNuevaContrasena } from '../src/utils/contrasena.js';

describe('errorDeNuevaContrasena', () => {
  it('acepta una de 8 o más caracteres que coincide con la confirmación', () => {
    expect(errorDeNuevaContrasena('Secreta1', 'Secreta1')).toBeNull();
  });

  it('no deja espacios en ningún lado: con el recorte del login no se distinguiría', () => {
    expect(errorDeNuevaContrasena('Secreta1 ', 'Secreta1 ')).toMatch(/espacios/);
    expect(errorDeNuevaContrasena(' Secreta1', ' Secreta1')).toMatch(/espacios/);
    expect(errorDeNuevaContrasena('Secr eta1', 'Secr eta1')).toMatch(/espacios/);
    expect(errorDeNuevaContrasena('Secreta1\t', 'Secreta1\t')).toMatch(/espacios/);
  });

  it('pide al menos 8 caracteres', () => {
    expect(errorDeNuevaContrasena('corta', 'corta')).toMatch(/8 caracteres/);
  });

  it('exige que coincida con la confirmación', () => {
    expect(errorDeNuevaContrasena('Secreta1', 'Secreta2')).toMatch(/no coinciden/);
  });

  it('sin confirmación (alta por un admin) solo revisa la contraseña', () => {
    expect(errorDeNuevaContrasena('Secreta1')).toBeNull();
    expect(errorDeNuevaContrasena('Secreta 1')).toMatch(/espacios/);
  });

  it('la pide si falta o no es texto', () => {
    expect(errorDeNuevaContrasena(undefined, undefined)).toMatch(/requerida/);
    expect(errorDeNuevaContrasena(12345678 as unknown, 12345678 as unknown)).toMatch(/requerida/);
  });
});
