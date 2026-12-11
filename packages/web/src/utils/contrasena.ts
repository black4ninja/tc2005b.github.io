/**
 * Reglas para una contraseña NUEVA (cambio de contraseña o alta por un admin).
 * Espejo de `packages/api/src/utils/contrasena.ts`, que es la que manda: ésta
 * solo avisa antes de enviar.
 *
 * Sin espacios en ningún lado: el login acepta la contraseña sin los espacios
 * de los extremos (por quien la copia y arrastra uno), así que una que los
 * llevara no se distinguiría de la que no. Y un espacio en medio casi siempre
 * es un error de dedo.
 */
export const MIN_CONTRASENA = 8;
export const CONTRASENAS_NO_COINCIDEN = 'Las contraseñas no coinciden';

export function errorDeNuevaContrasena(nueva: unknown, confirmacion?: unknown): string | null {
  if (!nueva || typeof nueva !== 'string') return 'La contraseña es requerida';
  if (/\s/.test(nueva)) return 'La contraseña no puede llevar espacios';
  if (nueva.length < MIN_CONTRASENA) return `La contraseña debe tener al menos ${MIN_CONTRASENA} caracteres`;
  if (confirmacion !== undefined && nueva !== confirmacion) return CONTRASENAS_NO_COINCIDEN;
  return null;
}
