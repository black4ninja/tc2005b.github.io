import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useAuth, tokenDelProfesor } from '../../../../context/AuthContext';
import { confirmar, avisar } from '../../../../utils/dialogos';
import styles from './FranjaPrueba.module.css';

/**
 * Franja fija mientras el profesor mira como su estudiante de prueba. Siempre a
 * la vista: sin ella es fácil olvidar que no se está en la sesión propia.
 *
 * - **Reiniciar** borra lo que hizo el estudiante de prueba (citas, entregas,
 *   respuestas, calificaciones) y le deja la malla limpia. Lo pide con la
 *   sesión del profesor, que es quien tiene permiso.
 * - **Salir** cierra la sesión de prueba y vuelve a donde estaba el profesor.
 */
export default function FranjaPrueba({ collapsed }: { collapsed: boolean }) {
  const { user, salirDePrueba } = useAuth();
  const navigate = useNavigate();
  const [ocupado, setOcupado] = useState(false);

  if (!user?.esPrueba) return null;
  const grupo = user.grupos?.[0];

  async function salir() {
    setOcupado(true);
    const volverA = await salirDePrueba();
    navigate(volverA, { replace: true });
  }

  async function reiniciar() {
    const staff = tokenDelProfesor();
    if (!grupo || !staff) return;
    const ok = await confirmar({
      titulo: '¿Reiniciar el estudiante de prueba?',
      texto:
        'Se borra todo lo que hizo en este grupo: citas, entregas, respuestas y calificaciones. ' +
        'Su malla queda como nueva. No afecta a ningún alumno real.',
      confirmar: 'Reiniciar',
      peligro: true,
    });
    if (!ok) return;
    setOcupado(true);
    try {
      const res = await fetch(`/api/admin/grupos/${grupo.id}/estudiante-prueba/reiniciar`, {
        method: 'POST',
        headers: { 'x-session-token': staff },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.message || 'No se pudo reiniciar');
      // Todo lo que hay en pantalla quedó viejo: se recarga entera.
      window.location.reload();
    } catch (err: any) {
      setOcupado(false);
      await avisar({ titulo: 'No se reinició', texto: err.message, icono: 'error' });
    }
  }

  return (
    <aside
      className={styles.franja}
      aria-label="Vista de estudiante de prueba"
      // Empieza donde acaba el menú lateral, como la cabecera.
      style={{ left: collapsed ? 'var(--sidebar-width-collapsed)' : 'var(--sidebar-width)' }}
    >
      <span className={`material-icons ${styles.icono}`} aria-hidden="true">visibility</span>
      <p className={styles.texto}>
        <strong>Estás viendo como estudiante de prueba</strong>
        {grupo && <span> en {grupo.name}</span>}
        <span className={styles.nota}> · Los alumnos no lo ven.</span>
      </p>
      <div className={styles.acciones}>
        <button type="button" className={styles.boton} onClick={reiniciar} disabled={ocupado}>
          <span className="material-icons" aria-hidden="true">restart_alt</span>
          Reiniciar
        </button>
        <button type="button" className={`${styles.boton} ${styles.salir}`} onClick={salir} disabled={ocupado}>
          <span className="material-icons" aria-hidden="true">logout</span>
          Salir de la vista
        </button>
      </div>
    </aside>
  );
}
