// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Modal from './Modal';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let caja: HTMLDivElement;
let raiz: Root;
beforeEach(() => { caja = document.body.appendChild(document.createElement('div')); raiz = createRoot(caja); });
afterEach(() => { act(() => raiz.unmount()); caja.remove(); });

const escape = () => act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });

describe('Modal sobre otro modal', () => {
  it('Escape cierra solo el de encima; el de abajo conserva lo escrito', () => {
    const cerrarAbajo = vi.fn();
    const cerrarArriba = vi.fn();
    const pintar = (arriba: boolean) => act(() => raiz.render(
      <Modal isOpen onClose={cerrarAbajo} title="Formulario">
        <Modal isOpen={arriba} onClose={cerrarArriba} title="Selector">x</Modal>
      </Modal>,
    ));
    pintar(false);
    pintar(true);
    escape();
    expect(cerrarArriba).toHaveBeenCalledTimes(1);
    expect(cerrarAbajo).not.toHaveBeenCalled();

    pintar(false);
    escape();
    expect(cerrarAbajo).toHaveBeenCalledTimes(1);
  });
});
