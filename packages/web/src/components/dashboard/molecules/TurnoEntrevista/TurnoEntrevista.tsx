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

interface Props {
  /**
   * Dónde va. `barra`: una píldora en la barra superior (escritorio). `menu`:
   * una tarjeta en el sidebar (celular), donde en la barra no cabe.
   */
  variante?: 'barra' | 'menu';
  /** Al pulsarlo. En el celular cierra el cajón del sidebar. */
  onNavegar?: () => void;
}

/**
 * El turno del alumno: quién está en entrevista y cuántos faltan para él. Un
 * sistema de turnos, a la vista desde cualquier pantalla.
 *
 * Solo para alumnos y solo del grupo ABIERTO: lo que pase en otro grupo no le
 * dice nada. Y solo si tiene cita HOY que todavía no pasó; fuera de eso no se
 * pinta nada, porque un «faltan 0» que no es para él confunde más que ayuda.
 * Quién está dentro sale del visor de preguntas del profesor.
 */
export default function TurnoEntrevista({ variante = 'barra', onNavegar }: Props) {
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
  const cuantos = turno.antesDeTi === 0 ? 'Sigues tú' : `Faltan ${turno.antesDeTi} para ti`;
  const quien = turno.enTurno?.nombre || 'alguien';

  if (variante === 'menu') {
    return (
      <Link
        to={destino}
        onClick={onNavegar}
        className={`${styles.tarjeta} ${turno.esTuTurno ? styles.tuyo : ''}`}
        aria-live="polite"
      >
        {turno.esTuTurno ? (
          <strong className={styles.tarjetaGrande}>
            <Icon name="campaign" size="sm" /> ¡Es tu turno!
          </strong>
        ) : (
          <>
            <span className={styles.tarjetaFila}>
              {turno.enTurno ? (
                <>
                  <span className={styles.punto} aria-hidden />
                  <span className={styles.etiqueta}>En entrevista</span>
                </>
              ) : (
                <span className={styles.etiqueta}>Todavía no hay nadie en entrevista</span>
              )}
            </span>
            {/* El nombre en su línea: en el ancho del sidebar no cabe al lado. */}
            {turno.enTurno && <span className={styles.tarjetaNombre}>{quien}</span>}
            <strong
              className={`${styles.tarjetaGrande} ${turno.antesDeTi === 0 ? styles.siguiente : styles.faltan}`}
            >
              {cuantos}
            </strong>
          </>
        )}
        <span className={styles.etiqueta}>Tu entrevista: hoy a las {hora(turno.miCita)}</span>
      </Link>
    );
  }

  if (turno.esTuTurno) {
    return (
      <Link to={destino} className={`${styles.turno} ${styles.tuyo}`} aria-live="polite">
        <Icon name="campaign" size="sm" />
        <strong>¡Es tu turno!</strong>
      </Link>
    );
  }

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
          <span className={styles.nombre}>{quien}</span>
        </span>
      ) : (
        <span className={styles.dentro}>
          <Icon name="schedule" size="sm" />
          <span className={styles.etiqueta}>Tu entrevista: {hora(turno.miCita)}</span>
        </span>
      )}
      <span className={styles.separador} aria-hidden>·</span>
      <strong className={turno.antesDeTi === 0 ? styles.siguiente : styles.faltan}>{cuantos}</strong>
    </Link>
  );
}
