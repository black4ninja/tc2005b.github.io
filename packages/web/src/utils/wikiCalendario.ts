import { moduloHabilitado } from '../config/modulosContenido';
import { normalizar } from './buscarColecciones';

/** Una wiki que se puede enlazar. `publicada: false` = en borrador, los alumnos no la ven. */
export interface Wiki {
  slug: string;
  nombre: string;
  clave: string | null;
  publicada: boolean;
}

/** Nodo de `GET /contenidos/:slug/arbol`. */
export interface NodoWiki {
  slug: string;
  titulo: string;
  tipo: string;
  hijos: NodoWiki[];
}

export interface PaginaWiki {
  /** Ruta dentro de la wiki, sin la colección. */
  path: string;
  titulo: string;
  /** Categorías que la contienen: «Laboratorios / Git». Vacía en la raíz. */
  seccion: string;
}

interface GrupoConWikis {
  colecciones?: (Wiki & { id: string })[];
  modulosDeshabilitados?: Record<string, string[]>;
}

/**
 * Wikis que los alumnos de un grupo pueden abrir: asignadas y con el módulo
 * encendido. Las que están en borrador se incluyen marcadas, porque el
 * calendario se prepara antes de publicar.
 */
export function wikisDelGrupo(grupo: GrupoConWikis | undefined): Wiki[] {
  return (grupo?.colecciones ?? [])
    .filter((c) => c.slug && moduloHabilitado(grupo?.modulosDeshabilitados, c.id, 'documentacion'))
    .map(({ slug, nombre, clave, publicada }) => ({ slug, nombre, clave, publicada }));
}

/** Páginas del árbol, en orden de lectura y sin las categorías. */
export function aplanarArbol(arbol: NodoWiki[], ruta: string[] = [], seccion: string[] = []): PaginaWiki[] {
  return arbol.flatMap((n) => {
    const aqui = [...ruta, n.slug];
    if (n.tipo === 'categoria') return aplanarArbol(n.hijos, aqui, [...seccion, n.titulo]);
    return [{ path: aqui.join('/'), titulo: n.titulo, seccion: seccion.join(' / ') }];
  });
}

/** Cada palabra por separado y sin acentos, sobre sección, título y ruta. */
export function buscarPaginas(paginas: PaginaWiki[], consulta: string): PaginaWiki[] {
  const palabras = normalizar(consulta).split(/\s+/).filter(Boolean);
  return paginas.filter((p) => {
    const texto = normalizar(`${p.seccion} ${p.titulo} ${p.path}`);
    return palabras.every((palabra) => texto.includes(palabra));
  });
}

/** Parte la lista en tramos seguidos de la misma sección, para titularlos. */
export function agruparPorSeccion(paginas: PaginaWiki[]): { seccion: string; paginas: PaginaWiki[] }[] {
  const grupos: { seccion: string; paginas: PaginaWiki[] }[] = [];
  for (const p of paginas) {
    const ultimo = grupos[grupos.length - 1];
    if (ultimo?.seccion === p.seccion) ultimo.paginas.push(p);
    else grupos.push({ seccion: p.seccion, paginas: [p] });
  }
  return grupos;
}

export function enlaceWiki(slug: string, path: string): string {
  return `/contenidos/${slug}/${path}`;
}

/** `/contenidos/<slug>/<path>` → sus partes; null si no es una página del wiki. */
export function partirEnlaceWiki(enlace: string): { slug: string; path: string } | null {
  const m = enlace.trim().match(/^\/contenidos\/([^/?#]+)\/([^?#]+)/);
  const path = m?.[2].replace(/\/+$/, '');
  return m && path ? { slug: m[1], path } : null;
}

export interface RevisionEnlace {
  /** Nombre legible de la página, si se encontró. */
  titulo: string | null;
  /** Por qué el alumno no la podrá abrir; null si todo está bien. */
  aviso: string | null;
}

/**
 * ¿Podrá el alumno abrir este enlace del wiki? null = no es del wiki o todavía
 * no se sabe (`paginas: null`, el índice sigue cargando).
 */
export function revisarEnlaceWiki(enlace: string, wikis: Wiki[], paginas: PaginaWiki[] | null): RevisionEnlace | null {
  const partes = partirEnlaceWiki(enlace);
  if (!partes) return null;
  const wiki = wikis.find((w) => w.slug === partes.slug);
  if (!wiki) return { titulo: null, aviso: 'Este grupo no tiene acceso a ese wiki: sus alumnos no podrán abrir el enlace.' };

  const pagina = paginas?.find((p) => p.path === partes.path);
  const titulo = pagina ? [pagina.seccion, pagina.titulo].filter(Boolean).join(' / ') : null;
  if (!wiki.publicada) return { titulo, aviso: AVISO_BORRADOR };
  if (!paginas) return null;
  return { titulo, aviso: pagina ? null : 'Esa página no está en el índice del wiki: puede que se haya movido u ocultado.' };
}

export const AVISO_BORRADOR = 'Este wiki está en borrador: los alumnos no podrán abrir sus páginas hasta que se publique.';
