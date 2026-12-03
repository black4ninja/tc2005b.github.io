import { useEffect, useId, useRef, useState } from 'react';
import Icon from '../../atoms/Icon/Icon';
import {
  HORAS_ANTELACION_EVIDENCIA, fechaYHoraCorta, horasDeAntelacion, horasHabilesEntre, limiteDeEntrega,
} from '../../../../utils/agenda';
import styles from './MotivoTarde.module.css';

interface Props {
  /** Cuándo se subió la evidencia. */
  subida: string;
  /** La hora de su entrevista. */
  cita: string;
  /** Quién lo lee: el alumno («tu entrevista», «la subiste») o el profesor. */
  voz?: 'alumno' | 'profesor';
}

/**
 * «solo 17 h hábiles antes», «solo 20 min hábiles antes», «después de la
 * entrevista». En horas HÁBILES, que es lo que mide la regla: contadas de reloj,
 * sábado → lunes daba «50 h antes» y parecía que sobraba tiempo.
 */
function cuantoAntes(subida: string, cita: string, voz: 'alumno' | 'profesor'): string {
  if (horasDeAntelacion(subida, cita) <= 0) {
    return voz === 'alumno' ? 'después de tu entrevista' : 'después de la entrevista';
  }
  const horas = horasHabilesEntre(subida, cita);
  if (horas < 1) return `solo ${Math.round(horas * 60)} min hábiles antes`;
  return `solo ${Math.floor(horas)} h hábiles antes`;
}

/** ¿Hay un sábado o un domingo entre el límite y la entrevista? */
function hayFinDeSemanaEnMedio(limite: Date, cita: string): boolean {
  const fin = new Date(cita).getTime();
  const dia = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Mexico_City', weekday: 'short' });
  for (let t = limite.getTime(); t < fin; t += 3_600_000) {
    const d = dia.format(new Date(t));
    if (d === 'Sat' || d === 'Sun') return true;
  }
  return false;
}

/**
 * La etiqueta «tarde» de una evidencia, con la explicación de POR QUÉ.
 *
 * La regla —24 horas HÁBILES antes de la entrevista— es la que más se reclama:
 * casi siempre por subirla el fin de semana para una entrevista del lunes. El
 * globo lo dice con sus fechas, para que el alumno lo entienda sin preguntar.
 *
 * Es un botón y no un `title`: el `title` tarda en salir y en el móvil no sale.
 * Se abre al pasar el ratón, al enfocarlo con el teclado o al tocarlo.
 */
export default function MotivoTarde({ subida, cita, voz = 'alumno' }: Props) {
  const [abierto, setAbierto] = useState(false);
  const [fijo, setFijo] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const id = useId();
  const limite = limiteDeEntrega(cita);
  const conFinDeSemana = hayFinDeSemanaEnMedio(limite, cita);
  const alumno = voz === 'alumno';

  // Abierto con un toque, se cierra tocando fuera.
  useEffect(() => {
    if (!fijo) return;
    function fuera(e: PointerEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) { setFijo(false); setAbierto(false); }
    }
    document.addEventListener('pointerdown', fuera);
    return () => document.removeEventListener('pointerdown', fuera);
  }, [fijo]);

  return (
    <span
      ref={ref}
      className={styles.contenedor}
      onMouseEnter={() => setAbierto(true)}
      onMouseLeave={() => { if (!fijo) setAbierto(false); }}
    >
      <button
        type="button"
        className={styles.tarde}
        aria-expanded={abierto}
        aria-describedby={abierto ? id : undefined}
        onFocus={() => setAbierto(true)}
        onBlur={() => { if (!fijo) setAbierto(false); }}
        onClick={() => { setFijo((f) => !f); setAbierto((a) => !fijo || !a); }}
        onKeyDown={(e) => { if (e.key === 'Escape') { setFijo(false); setAbierto(false); } }}
      >
        <Icon name="schedule" size="sm" />
        tarde
        <Icon name="help_outline" size="sm" />
      </button>
      {abierto && (
        <span role="tooltip" id={id} className={styles.globo}>
          <strong className={styles.titulo}>¿Por qué dice «tarde»?</strong>
          <span>
            {alumno
              ? <>La evidencia se sube al menos <strong>{HORAS_ANTELACION_EVIDENCIA} horas hábiles antes</strong> de tu entrevista, para que el profesor alcance a revisarla.</>
              : <>Se pide subirla al menos <strong>{HORAS_ANTELACION_EVIDENCIA} horas hábiles antes</strong> de la entrevista.</>}
          </span>
          <span className={styles.datos}>
            <span>{alumno ? 'Tu entrevista' : 'Entrevista'}: <strong>{fechaYHoraCorta(cita)}</strong></span>
            <span>
              {alumno ? 'La subiste' : 'Se subió'}: <strong>{fechaYHoraCorta(subida)}</strong>{' '}
              ({cuantoAntes(subida, cita, voz)})
            </span>
            <span>Límite para llegar a tiempo: <strong>{fechaYHoraCorta(limite.toISOString())}</strong></span>
          </span>
          <span className={styles.nota}>
            {conFinDeSemana
              ? <>Entre el límite y {alumno ? 'tu' : 'la'} entrevista hay un fin de semana, y <strong>el sábado y el domingo no cuentan</strong>: por eso el límite cae el viernes.</>
              : <>Las horas hábiles son de lunes a viernes: el sábado y el domingo no cuentan. Para una entrevista en lunes, el límite es el viernes a la misma hora.</>}
          </span>
        </span>
      )}
    </span>
  );
}
