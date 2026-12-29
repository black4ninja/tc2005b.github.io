import { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { aplanarArbol, type PaginaWiki } from '../utils/wikiCalendario';

interface IndiceWiki {
  /** null mientras carga, si falló o si no hay wiki elegida. */
  paginas: PaginaWiki[] | null;
  error: boolean;
}

const VACIO: IndiceWiki = { paginas: null, error: false };

/** Índice de páginas visibles de una wiki. Con `slug` vacío no pide nada. */
export function useIndiceWiki(slug: string): IndiceWiki {
  const { sessionToken } = useAuth();
  const [indice, setIndice] = useState<IndiceWiki>(VACIO);

  useEffect(() => {
    setIndice(VACIO);
    if (!slug) return;
    let cancelado = false;
    fetch(`/api/contenidos/${encodeURIComponent(slug)}/arbol`, { headers: { 'x-session-token': sessionToken ?? '' } })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d) => { if (!cancelado) setIndice({ paginas: aplanarArbol(d.arbol ?? []), error: false }); })
      .catch(() => { if (!cancelado) setIndice({ paginas: null, error: true }); });
    return () => { cancelado = true; };
  }, [slug, sessionToken]);

  return indice;
}
