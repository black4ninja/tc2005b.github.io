import type { Request, Response } from 'express';
import Parse from 'parse/node';
import type { AppUser } from '../models/AppUser.js';
import { construirGruposDeSesion } from '../services/sesion-payload.service.js';
import {
  asegurarEstudiantePrueba,
  abrirSesionPrueba,
  buscarEstudiantePrueba,
  reiniciarEstudiantePrueba,
} from '../services/estudiante-prueba.service.js';
import { registrarLog } from '../models/AuditLog.js';

/** El grupo existe (aunque esté inactivo: ahí el alumno no entra, y se dice). */
async function leerGrupo(grupoId: string): Promise<Parse.Object | undefined> {
  const q = new Parse.Query('Grupo');
  q.equalTo('exists' as any, true as any);
  try {
    return await q.get(grupoId, { useMasterKey: true });
  } catch {
    return undefined;
  }
}

/**
 * POST /admin/grupos/:grupoId/estudiante-prueba/entrar — abre una sesión como
 * el estudiante de prueba del profesor en este grupo (lo crea si no existe).
 * Responde lo mismo que un login: el panel cambia de sesión con eso.
 */
export async function entrarComoEstudiantePrueba(req: Request, res: Response): Promise<void> {
  const { grupoId } = req.params;
  const profesor = req.appUser as AppUser;
  try {
    const grupo = await leerGrupo(grupoId);
    if (!grupo) {
      res.status(404).json({ status: 'error', message: 'Grupo no encontrado' });
      return;
    }
    // Un grupo inactivo está cerrado para los alumnos, y el de prueba es uno más.
    if (grupo.get('active') === false) {
      res.status(409).json({
        status: 'error',
        message: 'El grupo está inactivo: sus alumnos no lo ven, así que tampoco el estudiante de prueba.',
      });
      return;
    }

    const alumno = await asegurarEstudiantePrueba(profesor, grupoId);
    const sesion = await abrirSesionPrueba(alumno, profesor, {
      userAgent: req.headers['user-agent'] ?? 'unknown',
      ipAddress: req.ip ?? 'unknown',
    });
    const grupos = await construirGruposDeSesion(alumno);
    res.json({ status: 'ok', sessionToken: sesion.getToken(), user: alumno.toSafeJSON({ grupos }) });
  } catch (error: any) {
    console.error('[entrarComoEstudiantePrueba]', error?.message ?? error);
    res.status(500).json({ status: 'error', message: 'No se pudo abrir la vista de estudiante' });
  }
}

/**
 * POST /admin/grupos/:grupoId/estudiante-prueba/reiniciar — borra todo lo que
 * hizo el estudiante de prueba del profesor en este grupo y le deja una malla
 * limpia.
 */
export async function reiniciarMiEstudiantePrueba(req: Request, res: Response): Promise<void> {
  const { grupoId } = req.params;
  const profesor = req.appUser as AppUser;
  try {
    const alumno = await buscarEstudiantePrueba(profesor, grupoId);
    if (!alumno) {
      res.status(404).json({ status: 'error', message: 'Todavía no tienes estudiante de prueba en este grupo' });
      return;
    }
    const quitados = await reiniciarEstudiantePrueba(alumno, grupoId);
    registrarLog({
      entidad: 'AppUser',
      entidadId: alumno.id!,
      grupoId,
      alumnoId: alumno.id!,
      usuarioId: profesor.id!,
      usuarioNombre: profesor.getName(),
      rol: 'admin',
      accion: 'reiniciar-estudiante-prueba',
      cambios: { quitados: { antes: quitados, despues: 0 } },
    });
    res.json({ status: 'ok', quitados });
  } catch (error: any) {
    console.error('[reiniciarMiEstudiantePrueba]', error?.message ?? error);
    res.status(500).json({ status: 'error', message: 'No se pudo reiniciar el estudiante de prueba' });
  }
}
