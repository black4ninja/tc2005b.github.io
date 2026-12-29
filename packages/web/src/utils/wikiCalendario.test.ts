import { describe, it, expect } from 'vitest';
import {
  agruparPorSeccion, aplanarArbol, buscarPaginas, enlaceWiki, partirEnlaceWiki, revisarEnlaceWiki, wikisDelGrupo,
  type NodoWiki,
} from './wikiCalendario';

const pagina = (slug: string, titulo: string): NodoWiki => ({ slug, titulo, tipo: 'md', hijos: [] });
const ARBOL: NodoWiki[] = [
  pagina('inicio', 'Inicio'),
  {
    slug: 'labs', titulo: 'Laboratorios', tipo: 'categoria', hijos: [
      { slug: 'git', titulo: 'Git', tipo: 'categoria', hijos: [pagina('ramas', 'Manejo de ramas en Git'), pagina('basico', 'Control de versiones')] },
      pagina('deploy', 'Guía de implantación'),
    ],
  },
];
const PAGINAS = aplanarArbol(ARBOL);

describe('wikisDelGrupo', () => {
  const col = (id: string, publicada: boolean) => ({ id, slug: id, nombre: id.toUpperCase(), clave: null, publicada });

  it('ofrece las wikis asignadas, y dice cuáles siguen en borrador', () => {
    const wikis = wikisDelGrupo({ colecciones: [col('a', true), col('b', false)], modulosDeshabilitados: {} });
    expect(wikis.map((w) => [w.slug, w.publicada])).toEqual([['a', true], ['b', false]]);
  });

  it('no ofrece la que tiene apagado el módulo Wiki: el alumno vería un 404', () => {
    const wikis = wikisDelGrupo({ colecciones: [col('a', true), col('b', true)], modulosDeshabilitados: { a: ['documentacion'], b: ['paginas'] } });
    expect(wikis.map((w) => w.slug)).toEqual(['b']);
  });

  it('un grupo que no llegó no tiene wikis', () => {
    expect(wikisDelGrupo(undefined)).toEqual([]);
  });
});

describe('aplanarArbol', () => {
  it('da la ruta completa y la sección, en orden de lectura y sin las categorías', () => {
    expect(PAGINAS).toEqual([
      { path: 'inicio', titulo: 'Inicio', seccion: '' },
      { path: 'labs/git/ramas', titulo: 'Manejo de ramas en Git', seccion: 'Laboratorios / Git' },
      { path: 'labs/git/basico', titulo: 'Control de versiones', seccion: 'Laboratorios / Git' },
      { path: 'labs/deploy', titulo: 'Guía de implantación', seccion: 'Laboratorios' },
    ]);
  });
});

describe('buscarPaginas', () => {
  const titulos = (q: string) => buscarPaginas(PAGINAS, q).map((p) => p.titulo);

  it('ignora acentos y mayúsculas', () => expect(titulos('IMPLANTACION')).toEqual(['Guía de implantación']));
  it('encuentra por sección aunque el título no lo diga', () => expect(titulos('git versiones')).toEqual(['Control de versiones']));
  it('sin texto deja el índice completo', () => expect(titulos('  ')).toHaveLength(4));
  it('sin coincidencias no devuelve nada', () => expect(titulos('kubernetes')).toEqual([]));
});

describe('agruparPorSeccion', () => {
  it('junta las páginas seguidas de la misma sección', () => {
    expect(agruparPorSeccion(PAGINAS).map((g) => [g.seccion, g.paginas.length])).toEqual([['', 1], ['Laboratorios / Git', 2], ['Laboratorios', 1]]);
  });
});

describe('partirEnlaceWiki', () => {
  it('deshace lo que arma enlaceWiki', () => {
    expect(partirEnlaceWiki(enlaceWiki('tc3004b', 'labs/git/ramas'))).toEqual({ slug: 'tc3004b', path: 'labs/git/ramas' });
  });
  it('ignora el ancla y la diagonal final', () => {
    expect(partirEnlaceWiki(' /contenidos/tc3004b/labs/deploy/#paso-2 ')).toEqual({ slug: 'tc3004b', path: 'labs/deploy' });
  });
  it.each(['', '/labs/lab1', 'https://otro.mx/contenidos/x/y', '/contenidos/tc3004b'])('%s no es una página del wiki', (e) => {
    expect(partirEnlaceWiki(e)).toBeNull();
  });
});

describe('revisarEnlaceWiki', () => {
  const wikis = [
    { slug: 'pub', nombre: 'Pública', clave: 'TC1', publicada: true },
    { slug: 'bor', nombre: 'Borrador', clave: null, publicada: false },
  ];
  const revisar = (enlace: string, paginas: typeof PAGINAS | null = PAGINAS) => revisarEnlaceWiki(enlace, wikis, paginas);

  it('una página visible sale con su nombre y sin aviso', () => {
    expect(revisar('/contenidos/pub/labs/deploy')).toEqual({ titulo: 'Laboratorios / Guía de implantación', aviso: null });
  });
  it('avisa si la wiki está en borrador, aunque la página exista', () => {
    expect(revisar('/contenidos/bor/labs/deploy')?.aviso).toContain('borrador');
    expect(revisar('/contenidos/bor/labs/deploy', null)?.aviso).toContain('borrador');
  });
  it('avisa si el grupo no tiene esa wiki', () => {
    expect(revisar('/contenidos/otra/labs/deploy')?.aviso).toContain('grupo');
  });
  it('avisa si la página ya no está', () => {
    expect(revisar('/contenidos/pub/labs/vieja')?.aviso).toContain('no está');
  });
  it('mientras carga no acusa a la página de no existir', () => {
    expect(revisar('/contenidos/pub/labs/vieja', null)).toBeNull();
  });
  it('un enlace que no es del wiki no se revisa', () => expect(revisar('https://github.com')).toBeNull());
});
