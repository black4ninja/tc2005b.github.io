import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useAuth } from '../../../../context/AuthContext';
import { useEsMovil } from '../../../../hooks/useEsMovil';
import { useIndiceWiki } from '../../../../hooks/useIndiceWiki';
import {
  AVISO_BORRADOR, agruparPorSeccion, buscarPaginas, enlaceWiki, partirEnlaceWiki, type PaginaWiki, type Wiki,
} from '../../../../utils/wikiCalendario';
import Modal from '../../atoms/Modal/Modal';
import styles from './ContenidoPicker.module.css';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  /** Recibe la ruta del visor (`/contenidos/tc2005b/backend/…/readme`) y el título de la página. */
  onSelect: (enlace: string, titulo: string) => void;
  /** Acota a estas wikis (las de un grupo). Sin ellas se ofrecen todas las del sitio. */
  wikis?: Wiki[];
  /** Enlace que ya hay puesto: se abre en su wiki y se marca su página. */
  enlaceActual?: string;
}

/** Todas las colecciones del sitio, solo cuando nadie las acotó. */
function useTodasLasWikis(pedir: boolean): { wikis: Wiki[]; error: boolean } {
  const { sessionToken } = useAuth();
  const [estado, setEstado] = useState<{ wikis: Wiki[]; error: boolean }>({ wikis: [], error: false });
  useEffect(() => {
    if (!pedir) return;
    let cancelado = false;
    fetch('/api/admin/colecciones', { headers: { 'x-session-token': sessionToken ?? '' } })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d) => { if (!cancelado) setEstado({ wikis: d.colecciones ?? [], error: false }); })
      .catch(() => { if (!cancelado) setEstado({ wikis: [], error: true }); });
    return () => { cancelado = true; };
  }, [pedir, sessionToken]);
  return estado;
}

/** Lo que se anuncia bajo el buscador. */
function resumen(paginas: PaginaWiki[] | null, halladas: number): string {
  if (!paginas) return 'Cargando…';
  if (halladas === 0) return 'Ninguna página coincide.';
  return halladas === 1 ? '1 página' : `${halladas} páginas`;
}

/**
 * Índice del wiki para enlazar una página sin teclear su ruta. Lo usan las
 * actividades del calendario (con las wikis del grupo) y el bloque Práctica.
 */
export default function ContenidoPicker(props: Props) {
  return (
    <Modal isOpen={props.isOpen} onClose={props.onClose} title="Elegir página del wiki" wide>
      {/* Montado solo al abrir: cada vez empieza sin búsqueda y en su wiki. */}
      <Indice {...props} />
    </Modal>
  );
}

function Indice({ onClose, onSelect, wikis: acotadas, enlaceActual = '' }: Props) {
  const todas = useTodasLasWikis(!acotadas);
  const wikis = acotadas ?? todas.wikis;
  const actual = partirEnlaceWiki(enlaceActual);
  const [elegida, setElegida] = useState('');
  const [q, setQ] = useState('');
  const base = useId();
  const cuerpo = useRef<HTMLDivElement>(null);
  const buscador = useRef<HTMLInputElement>(null);
  const esMovil = useEsMovil();

  // La que se elige a mano, la del enlace que ya hay o la primera del grupo.
  const wiki = [elegida, actual?.slug, acotadas?.[0]?.slug]
    .map((slug) => wikis.find((w) => w.slug === slug))
    .find(Boolean);
  const { paginas, error } = useIndiceWiki(wiki?.slug ?? '');
  const halladas = useMemo(() => buscarPaginas(paginas ?? [], q), [paginas, q]);

  // Con el índice listo, a escribir directamente. No en el celular, donde el
  // teclado taparía el índice, ni si el foco ya está en otro control.
  useEffect(() => {
    if (!paginas) return;
    cuerpo.current?.querySelector('[aria-current="true"]')?.scrollIntoView?.({ block: 'center' });
    if (!esMovil && document.activeElement?.getAttribute('role') === 'dialog') buscador.current?.focus();
  }, [paginas, esMovil]);

  if (acotadas?.length === 0) {
    return (
      <p className={styles.hint}>
        Este grupo no tiene un wiki asignado. Se asigna en Grupos → Configurar, con el módulo Wiki encendido.
      </p>
    );
  }

  return (
    <div className={styles.body} ref={cuerpo}>
      {(wikis.length > 1 || !acotadas) && (
        <SelectorWiki wikis={wikis} slug={wiki?.slug ?? ''} onCambiar={(slug) => { setElegida(slug); setQ(''); }} />
      )}
      {wiki && !wiki.publicada && <p className={styles.aviso}>{AVISO_BORRADOR}</p>}
      <div className={styles.field}>
        <label htmlFor={`${base}-buscar`}>Buscar página</label>
        <input
          id={`${base}-buscar`}
          ref={buscador}
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Título o sección"
          disabled={!paginas}
        />
      </div>
      {(error || todas.error) && <p className={styles.error} role="alert">No se pudo cargar el wiki. Cierra e inténtalo de nuevo.</p>}
      <p className={styles.hint} role="status">{wiki && !error && resumen(paginas, halladas.length)}</p>

      <ListaPaginas
        paginas={halladas}
        pathActual={wiki && wiki.slug === actual?.slug ? actual.path : undefined}
        onElegir={(p) => { onSelect(enlaceWiki(wiki!.slug, p.path), p.titulo); onClose(); }}
      />
    </div>
  );
}

function SelectorWiki({ wikis, slug, onCambiar }: { wikis: Wiki[]; slug: string; onCambiar: (slug: string) => void }) {
  const id = useId();
  return (
    <div className={styles.field}>
      <label htmlFor={id}>Wiki</label>
      <select id={id} value={slug} onChange={(e) => onCambiar(e.target.value)}>
        {!slug && <option value="">Elige un wiki</option>}
        {wikis.map((w) => (
          <option key={w.slug} value={w.slug}>
            {w.clave ? `${w.clave} — ${w.nombre}` : w.nombre}{w.publicada ? '' : ' (borrador)'}
          </option>
        ))}
      </select>
    </div>
  );
}

interface ListaProps {
  paginas: PaginaWiki[];
  pathActual?: string;
  onElegir: (pagina: PaginaWiki) => void;
}

function ListaPaginas({ paginas, pathActual, onElegir }: ListaProps) {
  return (
    <div className={styles.list}>
      {agruparPorSeccion(paginas).map((g) => (
        <section key={g.paginas[0].path}>
          {g.seccion && <h3 className={styles.seccion}>{g.seccion}</h3>}
          <ul>
            {g.paginas.map((p) => (
              <li key={p.path}>
                <button
                  type="button"
                  className={styles.item}
                  aria-current={p.path === pathActual || undefined}
                  onClick={() => onElegir(p)}
                >
                  <span className="material-icons" aria-hidden="true">{p.path === pathActual ? 'check' : 'description'}</span>
                  <span data-titulo>{p.titulo}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
