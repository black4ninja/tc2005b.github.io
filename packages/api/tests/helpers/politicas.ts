/**
 * Las políticas de acceso (ABAC) que tiene la base real, para sembrarlas en la
 * base en memoria. Viven en la colección `Policy` y no en el código: sin ellas
 * todo endpoint protegido responde «default deny» y una prueba no distingue un
 * 403 bueno de uno por falta de datos.
 *
 * Copiadas de producción el 2026-12-11. Si se añade o cambia una política allá,
 * hay que reflejarla aquí.
 */
import Parse from 'parse/node.js';

export const POLITICAS = [
  {
    name: 'admin_panel_access',
    description: 'Permite acceso al panel de administración para admins',
    resource: 'admin_panel',
    action: 'access',
    effect: 'allow',
    priority: 10,
    conditions: { userAttributes: { userType: 'admin' } },
  },
  {
    name: 'alumnos_panel_access',
    description: 'Permite acceso al panel de alumnos para alumnos',
    resource: 'alumnos_panel',
    action: 'access',
    effect: 'allow',
    priority: 10,
    conditions: { userAttributes: { userType: 'alumno' } },
  },
  {
    name: 'admin_alumnos_access',
    description: 'Permite acceso al panel de alumnos para admins',
    resource: 'alumnos_panel',
    action: 'access',
    effect: 'allow',
    priority: 10,
    conditions: { userAttributes: { userType: 'admin' } },
  },
  {
    name: 'grades_read_own',
    description: 'Permite a alumnos leer sus propias calificaciones',
    resource: 'grades',
    action: 'read',
    effect: 'allow',
    priority: 10,
    conditions: { userAttributes: { userType: 'alumno' }, resourceAttributes: { owner: 'self' } },
  },
  {
    name: 'grades_write_admin',
    description: 'Permite a admins escribir calificaciones',
    resource: 'grades',
    action: 'write',
    effect: 'allow',
    priority: 10,
    conditions: { userAttributes: { userType: 'admin' } },
  },
] as const;

export async function sembrarPoliticas(): Promise<void> {
  const objetos = POLITICAS.map((p) => {
    const o = new Parse.Object('Policy');
    o.set({ ...p, active: true, exists: true });
    return o;
  });
  await Parse.Object.saveAll(objetos, { useMasterKey: true });
}
