import bcrypt from 'bcryptjs';
import { refrescoDeSesion } from './estudiante-prueba.js';
import { sesionPruebaVigente } from './estudiante-prueba.service.js';
import { config } from '../config/index.js';
import { AppUser, MagicToken, AppSession } from '../models/index.js';
import { BaseModel } from '../models/BaseModel.js';
import { emailService } from './email.service.js';

/*
 * Un alumno SIN grupo activo también entra. Antes se le cerraba la puerta en
 * las tres entradas (contraseña, enlace mágico y cada sesión viva), pero hay
 * alumnos a los que solo se les abre una wiki por permiso individual
 * (`AccesoWikiAlumno`), sin grupo. Lo que cuelga de un grupo lo sigue cuidando
 * cada endpoint (`getVinculoConGrupoActivo`): sin grupo no ve ninguno.
 */

function normalizeEmail(input: string): string {
  let email = input.toLowerCase().trim();
  if (/^[a-z]\d{8}$/.test(email)) {
    email = `${email}@tec.mx`;
  }
  return email;
}


/**
 * Cada cuánto se vuelve a sellar la actividad de una sesión. Es el grano de la
 * ventana deslizante de caducidad, que se mide en días: cinco minutos no la
 * cambian en nada y ahorran una escritura por petición.
 */
const REFRESCO_SESION_MS = 5 * 60 * 1000;

/**
 * Primero la contraseña tal cual; si no coincide, sin los espacios de los
 * extremos. Quien copia su matrícula de un correo o de Canvas suele arrastrar
 * un espacio o un salto de línea, y eso daba «Credenciales inválidas». Se
 * prueba en ese orden, y no recortando siempre, para que quien sí eligió una
 * contraseña con espacios en los extremos siga entrando.
 */
async function contrasenaCoincide(password: string, hash: string): Promise<boolean> {
  if (await bcrypt.compare(password, hash)) return true;
  const recortada = password.trim();
  return recortada !== password && recortada.length > 0 && bcrypt.compare(recortada, hash);
}

class AuthService {
  async requestMagicLink(email: string): Promise<{ success: boolean; message: string }> {
    const genericResponse = {
      success: true,
      message: 'Si el correo está registrado, recibirás un enlace de acceso.',
    };

    try {
      const query = BaseModel.queryActive<AppUser>('AppUser');
      query.equalTo('email', normalizeEmail(email));
      const user = await query.first({ useMasterKey: true });

      // El estudiante de prueba no inicia sesión por su cuenta: solo se entra
      // a él desde el panel del profesor.
      if (!user || user.getEsPrueba()) {
        return genericResponse;
      }

      const magicToken = new MagicToken().initDefaults();
      const token = magicToken.generateToken();
      magicToken.setUser(user);
      magicToken.setEmail(user.getEmail());

      const expiryMinutes = config.auth.magicLinkExpiryMinutes;
      const expiresAt = new Date(Date.now() + expiryMinutes * 60 * 1000);
      magicToken.setExpiresAt(expiresAt);

      await magicToken.save(null, { useMasterKey: true });

      const magicLinkUrl = `${config.auth.frontendUrl}/auth/verify?token=${token}`;

      await emailService.sendMagicLinkEmail({
        email: user.getEmail(),
        name: user.getName(),
        magicLinkUrl,
        expirationTime: `${expiryMinutes} minutos`,
      });

      return genericResponse;
    } catch (error) {
      console.error('[AuthService] requestMagicLink error:', error);
      return genericResponse;
    }
  }

  async verifyMagicLink(
    token: string,
    meta: { userAgent: string; ipAddress: string },
  ): Promise<{ session: AppSession; user: AppUser }> {
    const query = BaseModel.queryActive<MagicToken>('MagicToken');
    query.equalTo('token', token);
    query.include('user');
    const magicToken = await query.first({ useMasterKey: true });

    if (!magicToken || !magicToken.isValid()) {
      throw new Error('Token inválido o expirado');
    }

    const user = magicToken.getUser();
    if (!user || !user.isActive()) {
      throw new Error('Usuario no encontrado o inactivo');
    }

    magicToken.markUsed();
    await magicToken.save(null, { useMasterKey: true });

    user.setLastLogin(new Date());
    await user.save(null, { useMasterKey: true });

    const session = new AppSession().initDefaults();
    session.generateToken();
    session.setUser(user);

    const expiryDays = config.auth.sessionExpiryDays;
    const expiresAt = new Date(Date.now() + expiryDays * 24 * 60 * 60 * 1000);
    session.setExpiresAt(expiresAt);
    session.setLastActivity(new Date());
    session.setUserAgent(meta.userAgent);
    session.setIpAddress(meta.ipAddress);

    await session.save(null, { useMasterKey: true });

    return { session, user };
  }

  async validateSession(
    sessionToken: string,
  ): Promise<{ session: AppSession; user: AppUser } | null> {
    const query = BaseModel.queryActive<AppSession>('AppSession');
    query.equalTo('token', sessionToken);
    query.include('user');
    const session = await query.first({ useMasterKey: true });

    if (!session) {
      return null;
    }

    if (session.isExpired()) {
      session.softDelete();
      await session.save(null, { useMasterKey: true });
      return null;
    }

    const user = session.getUser();
    if (!user || !user.isActive()) {
      return null;
    }

    // La sesión se refrescaba en CADA petición, así que toda llamada al API
    // llevaba dentro una escritura a la base —unos 80 ms contra Atlas—, y una
    // pantalla que sondea la pagaba una vez por segundo. Con la caducidad medida
    // en días, refrescar como mucho cada `REFRESCO_SESION_MS` mantiene la ventana
    // deslizante igual de viva y quita la escritura de casi todas.
    const ultima = session.getLastActivity()?.getTime() ?? 0;
    const esPrueba = user.getEsPrueba() || !!session.get('actuaComo');
    const accion = refrescoDeSesion({ esPrueba, ahora: Date.now(), ultima, cadaMs: REFRESCO_SESION_MS });
    if (accion === 'deslizar') {
      session.refreshActivity(config.auth.sessionExpiryDays);
      await session.save(null, { useMasterKey: true });
    } else if (accion === 'verificar') {
      // La de prueba no se alarga: vence a las pocas horas de abrirse. Y se
      // cierra si quien la abrió ya no tiene acceso al grupo.
      if (!(await sesionPruebaVigente(session, user))) {
        session.softDelete();
        await session.save(null, { useMasterKey: true });
        return null;
      }
      session.setLastActivity(new Date());
      await session.save(null, { useMasterKey: true });
    }

    return { session, user };
  }

  async loginWithPassword(
    email: string,
    password: string,
    meta: { userAgent: string; ipAddress: string },
  ): Promise<{ session: AppSession; user: AppUser }> {
    const query = BaseModel.queryActive<AppUser>('AppUser');
    query.equalTo('email', normalizeEmail(email));
    const user = await query.first({ useMasterKey: true });

    if (!user || !user.isActive() || user.getEsPrueba()) {
      throw new Error('Credenciales inválidas');
    }

    const hash = user.getPasswordHash();
    if (!hash) {
      throw new Error('Credenciales inválidas');
    }

    if (!(await contrasenaCoincide(password, hash))) {
      throw new Error('Credenciales inválidas');
    }

    user.setLastLogin(new Date());
    await user.save(null, { useMasterKey: true });

    const session = new AppSession().initDefaults();
    session.generateToken();
    session.setUser(user);

    const expiryDays = config.auth.sessionExpiryDays;
    const expiresAt = new Date(Date.now() + expiryDays * 24 * 60 * 60 * 1000);
    session.setExpiresAt(expiresAt);
    session.setLastActivity(new Date());
    session.setUserAgent(meta.userAgent);
    session.setIpAddress(meta.ipAddress);

    await session.save(null, { useMasterKey: true });

    return { session, user };
  }

  async logout(sessionToken: string): Promise<void> {
    const query = BaseModel.queryActive<AppSession>('AppSession');
    query.equalTo('token', sessionToken);
    const session = await query.first({ useMasterKey: true });

    if (session) {
      session.softDelete();
      await session.save(null, { useMasterKey: true });
    }
  }
}

export const authService = new AuthService();
