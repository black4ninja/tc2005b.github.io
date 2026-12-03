import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import Icon from '../../atoms/Icon/Icon';
import { useAuth } from '../../../../context/AuthContext';
import { useGrupoActivo } from '../../../../context/GrupoActivoContext';
import { hora } from '../../../../utils/agenda';
import styles from './TurnoEntrevista.module.css';

/** Cada cuánto se pregunta. Es lo que tarda, como mucho, en verse que entró el siguiente. */
const PERIODO = 20000;

interface Turno {
  enTurno: { nombre: string; inicio: string } | null;
  miCita: string;
  antesDeTi: number;
  esTuTurno: boolean;
}

/**
 * El turno del alumno en la barra superior: quién está en entrevista y cuántos
 * faltan para él. Un sistema de turnos, a la vista desde cualquier pantalla.
 *
 * Solo para alumnos y solo del grupo ABIERTO: lo que pase en otro grupo no le
 * dice nada. Y solo si tiene cita HOY que todavía no pasó; fuera de eso no se
 * pinta nada, porque un «faltan 0» que no es para él confunde más que ayuda.
 * Quién está dentro sale del visor de preguntas del profesor.
 */
export default function TurnoEntrevista() {
  const { sessionToken } = useAuth();
  const { grupoActivoId } = useGrupoActivo();
  const [turno, setTurno] = useState<Turno | null>(null);

  const leer = useCallback(async () => {
    if (!grupoActivoId || !sessionToken) { setTurno(null); return; }
    try {
      const res = await fetch(`/api/alumno/grupos/${grupoActivoId}/agenda-entrevistas/turno`, {
        headers: { 'x-session-token': sessionToken },
      });
      // Un grupo sin agenda, o sin permiso: no hay turno que enseñar.
      if (!res.ok) { setTurno(null); return; }
      const data = await res.json() as { turno: Turno | null };
      setTurno(data.turno);
    } catch {
      // Un fallo de red no borra lo que ya se ve: se reintenta en el siguiente.
    }
  }, [grupoActivoId, sessionToken]);

  useEffect(() => {
    setTurno(null);
    void leer();
    const id = window.setInterval(() => {
      // Con la pestaña escondida no se pregunta: al volver se pone al día.
      if (document.visibilityState === 'visible') void leer();
    }, PERIODO);
    function alVolver() { if (document.visibilityState === 'visible') void leer(); }
    document.addEventListener('visibilitychange', alVolver);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', alVolver);
    };
  }, [leer]);

  if (!turno || !grupoActivoId) return null;

  const destino = `/alumno/grupos/${grupoActivoId}/entrevistas`;

  if (turno.esTuTurno) {
    return (
      <Link to={destino} className={`${styles.turno} ${styles.tuyo}`} aria-live="polite">
        <Icon name="campaign" size="sm" />
        <strong className={styles.largo}>¡Es tu turno!</strong>
        <strong className={styles.corto}>¡Tu turno!</strong>
      </Link>
    );
  }

  const cuantos = turno.antesDeTi === 0
    ? 'Sigues tú'
    : `Faltan ${turno.antesDeTi} para ti`;

  return (
    <Link
      to={destino}
      className={styles.turno}
      aria-live="polite"
      title={`Tu entrevista: hoy a las ${hora(turno.miCita)}`}
    >
      {turno.enTurno ? (
        <span className={styles.dentro}>
          <span className={styles.punto} aria-hidden />
          <span className={styles.etiqueta}>En entrevista:</span>
          <span className={styles.nombre}>{turno.enTurno.nombre || 'alguien'}</span>
        </span>
      ) : (
        <span className={styles.dentro}>
          <Icon name="schedule" size="sm" />
          <span className={styles.etiqueta}>Tu entrevista: {hora(turno.miCita)}</span>
        </span>
      )}
      <span className={styles.separador} aria-hidden>·</span>
      <strong className={turno.antesDeTi === 0 ? styles.siguiente : styles.faltan}>
        <span className={styles.largo}>{cuantos}</span>
        {/* En el móvil, sin «para ti»: no cabe junto al perfil. */}
        <span className={styles.corto}>
          {turno.antesDeTi === 0 ? 'Sigues tú' : `Faltan ${turno.antesDeTi}`}
        </span>
      </strong>
    </Link>
  );
}
