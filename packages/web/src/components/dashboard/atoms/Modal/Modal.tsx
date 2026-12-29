import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';
import styles from './Modal.module.css';

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  wide?: boolean;
  extraWide?: boolean;
}

const ENFOCABLES =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), ' +
  'textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Modales abiertos, el de encima al final: solo ese atiende el teclado. */
const abiertos: object[] = [];

/** ¿Hay un diálogo de SweetAlert encima? Entonces las teclas son suyas. */
function hayAlertaEncima(): boolean {
  return !!document.querySelector('.swal2-container');
}

/**
 * Ventana modal accesible (WCAG 2.2):
 *  - se anuncia como diálogo con su título (`role="dialog"`, `aria-modal`);
 *  - el foco entra al abrir, no se escapa con Tab y vuelve a donde estaba al
 *    cerrar (2.4.3, 2.1.2);
 *  - Escape cierra, salvo que haya una confirmación encima: esa la cierra ella;
 *  - con un modal sobre otro, las teclas son solo del de encima: Escape en un
 *    selector no puede cerrar también el formulario que lo abrió.
 */
export default function Modal({ isOpen, onClose, title, children, wide, extraWide }: ModalProps) {
  const tituloId = useId();
  const tarjeta = useRef<HTMLDivElement>(null);
  const cerrar = useRef(onClose);
  cerrar.current = onClose;

  useEffect(() => {
    if (!isOpen) return;
    const previo = document.activeElement as HTMLElement | null;
    tarjeta.current?.focus();
    const yo = {};
    abiertos.push(yo);

    function handleKey(e: KeyboardEvent) {
      if (hayAlertaEncima() || abiertos[abiertos.length - 1] !== yo) return;
      if (e.key === 'Escape') {
        cerrar.current();
        return;
      }
      if (e.key !== 'Tab' || !tarjeta.current) return;
      const enfocables = [...tarjeta.current.querySelectorAll<HTMLElement>(ENFOCABLES)]
        .filter((el) => el.offsetParent !== null);
      if (enfocables.length === 0) return;
      const primero = enfocables[0];
      const ultimo = enfocables[enfocables.length - 1];
      const activo = document.activeElement;
      if (e.shiftKey && (activo === primero || activo === tarjeta.current)) {
        e.preventDefault();
        ultimo.focus();
      } else if (!e.shiftKey && activo === ultimo) {
        e.preventDefault();
        primero.focus();
      }
    }
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('keydown', handleKey);
      abiertos.splice(abiertos.indexOf(yo), 1);
      previo?.focus?.();
    };
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div className={styles.overlay} onClick={onClose}>
      <div
        ref={tarjeta}
        role="dialog"
        aria-modal="true"
        aria-labelledby={tituloId}
        tabIndex={-1}
        className={`${styles.card} ${extraWide ? styles.cardExtraWide : wide ? styles.cardWide : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.header}>
          <h2 id={tituloId} className={styles.title}>{title}</h2>
          <button type="button" className={styles.closeBtn} onClick={onClose} aria-label="Cerrar">
            <span className="material-icons" aria-hidden="true">close</span>
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
