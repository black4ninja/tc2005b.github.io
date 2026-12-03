import { useEffect, useState } from 'react';

/** El mismo corte en el que el sidebar pasa a cajón (`Sidebar.module.css`). */
export const CORTE_MOVIL = '(max-width: 768px)';

/** ¿La pantalla es de celular? Se actualiza al girar o redimensionar. */
export function useEsMovil(): boolean {
  const [movil, setMovil] = useState(() => window.matchMedia(CORTE_MOVIL).matches);
  useEffect(() => {
    const mq = window.matchMedia(CORTE_MOVIL);
    const cambio = () => setMovil(mq.matches);
    mq.addEventListener('change', cambio);
    return () => mq.removeEventListener('change', cambio);
  }, []);
  return movil;
}
