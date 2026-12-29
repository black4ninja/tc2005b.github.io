// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ContenidoPicker from './ContenidoPicker';

vi.mock('../../../../context/AuthContext', () => ({ useAuth: () => ({ sessionToken: 't' }) }));
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const ARBOL = [{ slug: 'labs', titulo: 'Laboratorios', tipo: 'categoria', hijos: [
  { slug: 'git', titulo: 'Ramas en Git', tipo: 'md', hijos: [] },
  { slug: 'deploy', titulo: 'Implantación', tipo: 'md', hijos: [] },
] }];
const wiki = (slug: string, publicada = true) => ({ slug, nombre: slug, clave: null, publicada });

let caja: HTMLDivElement;
let raiz: Root;
const pedir = vi.fn();
beforeEach(() => {
  window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as never;
  pedir.mockReset().mockImplementation(async () => ({ ok: true, json: async () => ({ arbol: ARBOL }) }));
  vi.stubGlobal('fetch', pedir);
  caja = document.body.appendChild(document.createElement('div'));
  raiz = createRoot(caja);
});
afterEach(() => { act(() => raiz.unmount()); caja.remove(); vi.unstubAllGlobals(); });

type Props = Partial<Parameters<typeof ContenidoPicker>[0]>;
const abrir = (props: Props) => act(async () => { raiz.render(<ContenidoPicker isOpen onClose={() => {}} onSelect={() => {}} {...props} />); });
const paginas = () => [...caja.querySelectorAll('li button')].map((b) => b.querySelector('[data-titulo]')!.textContent);

describe('ContenidoPicker con las wikis de un grupo', () => {
  it('con una sola wiki muestra el índice directo, sin preguntar cuál', async () => {
    await abrir({ wikis: [wiki('tc1')] });
    expect(pedir.mock.calls.map((c) => c[0])).toEqual(['/api/contenidos/tc1/arbol']);
    expect(caja.querySelector('select')).toBeNull();
    expect(caja.querySelector('h3')!.textContent).toBe('Laboratorios');
    expect(paginas()).toEqual(['Ramas en Git', 'Implantación']);
  });

  it('abre en la wiki de la página ya enlazada y la marca', async () => {
    await abrir({ wikis: [wiki('tc1'), wiki('tc2')], enlaceActual: '/contenidos/tc2/labs/git' });
    expect(caja.querySelector('select')!.value).toBe('tc2');
    expect(caja.querySelector('[aria-current="true"] [data-titulo]')!.textContent).toBe('Ramas en Git');
  });

  it('elegir devuelve la ruta y el título', async () => {
    const onSelect = vi.fn();
    await abrir({ wikis: [wiki('tc1')], onSelect });
    act(() => caja.querySelectorAll<HTMLButtonElement>('li button')[1].click());
    expect(onSelect).toHaveBeenCalledWith('/contenidos/tc1/labs/deploy', 'Implantación');
  });

  it('el foco cae en el buscador y anuncia cuántas páginas hay', async () => {
    await abrir({ wikis: [wiki('tc1')] });
    expect(document.activeElement).toBe(caja.querySelector('input[type="search"]'));
    expect(caja.querySelector('[role="status"]')!.textContent).toBe('2 páginas');
  });

  it('avisa que una wiki en borrador no la ven los alumnos', async () => {
    await abrir({ wikis: [wiki('tc1', false)] });
    expect(caja.textContent).toContain('borrador');
  });

  it('sin wikis explica qué hacer y no pide nada', async () => {
    await abrir({ wikis: [] });
    expect(caja.textContent).toContain('no tiene un wiki');
    expect(pedir).not.toHaveBeenCalled();
  });
});
