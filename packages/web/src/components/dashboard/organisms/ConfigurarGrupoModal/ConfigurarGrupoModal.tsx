import { useState, useEffect, useId } from 'react';
import Modal from '../../atoms/Modal/Modal';
import DashButton from '../../atoms/DashButton/DashButton';
import Icon from '../../atoms/Icon/Icon';
import {
  MODULOS_CONTENIDO, HERRAMIENTAS_GRUPO, moduloEsOptIn, type ModuloContenido,
} from '../../../../config/modulosContenido';
import { confirmar } from '../../../../utils/dialogos';
import type { ColeccionRef } from '../../../../types/contenidos';
import styles from './ConfigurarGrupoModal.module.css';

export interface Asignacion {
  coleccionId: string;
  /**
   * Overrides al default de cada módulo para esta colección: para los módulos
   * default-on lista los APAGADOS; para los opt-in lista los ENCENDIDOS. Lo
   * interpreta `moduloHabilitado`.
   */
  deshabilitados: string[];
}

interface GrupoConfigurable {
  id: string;
  name: string;
  colecciones?: ColeccionRef[];
  modulosDeshabilitados?: Record<string, string[]>;
  /** Herramientas encendidas, ya resueltas por el servidor. */
  herramientas?: string[];
}

interface ConfigurarGrupoModalProps {
  isOpen: boolean;
  grupo: GrupoConfigurable | null;
  /** Todas las colecciones (materias) que se pueden asignar. */
  colecciones: ColeccionRef[];
  onSave: (asignaciones: Asignacion[], herramientas: string[]) => void;
  onCancel: () => void;
  loading?: boolean;
  error?: string;
}

/** Los módulos de materia que se encienden uno a uno. Competencias va aparte. */
const MODULOS_DE_MATERIA = MODULOS_CONTENIDO.filter((m) => m.key !== 'competencias');

/** Scrum y Happiness ya no viven en las materias: no se arrastran al guardar. */
const CLAVES_HERRAMIENTA = new Set(HERRAMIENTAS_GRUPO.map((h) => h.key));

interface Estado {
  asignadas: string[];
  overrides: Record<string, string[]>;
  /** Materia de la que salen las competencias; '' = ninguna. */
  competenciasDe: string;
  herramientas: string[];
}

function competenciasEncendida(overrides: Record<string, string[]>, coleccionId: string): boolean {
  return !(overrides[coleccionId] ?? []).includes('competencias');
}

function estadoInicial(grupo: GrupoConfigurable): Estado {
  const asignadas = (grupo.colecciones ?? []).map((c) => c.id);
  const overrides: Record<string, string[]> = {};
  for (const [cid, keys] of Object.entries(grupo.modulosDeshabilitados ?? {})) {
    // Las competencias se manejan con su propia elección; las herramientas, en el grupo.
    overrides[cid] = keys.filter((k) => k !== 'competencias' && !CLAVES_HERRAMIENTA.has(k));
  }
  const competenciasDe = asignadas.find((cid) =>
    competenciasEncendida(grupo.modulosDeshabilitados ?? {}, cid)) ?? '';
  return { asignadas, overrides, competenciasDe, herramientas: [...(grupo.herramientas ?? [])] };
}

/** Comparable para saber si hay cambios sin guardar. */
function huella(e: Estado): string {
  const ov = Object.fromEntries(
    [...e.asignadas].sort().map((cid) => [cid, [...(e.overrides[cid] ?? [])].sort()]),
  );
  return JSON.stringify([[...e.asignadas].sort(), ov, e.competenciasDe, [...e.herramientas].sort()]);
}

/* ------------------------------------------------------------------ */

const AUDIENCIA: Record<ModuloContenido['audiencia'], string> = {
  ambos: 'Profesor y alumnos',
  alumnos: 'Solo alumnos',
  profesor: 'Solo profesor',
};

interface InterruptorProps {
  modulo: ModuloContenido;
  encendido: boolean;
  onCambiar: () => void;
  disabled?: boolean;
}

/**
 * Un interruptor con su explicación. Es un `button role="switch"` (lo anuncia
 * como «activado/desactivado») y toda la fila es su etiqueta, así que el área
 * para tocarlo es la fila entera y no un cuadrito de 16 px.
 */
function Interruptor({ modulo, encendido, onCambiar, disabled }: InterruptorProps) {
  const id = useId();
  return (
    <label htmlFor={id} className={`${styles.opcion} ${disabled ? styles.opcionDeshabilitada : ''}`}>
      <span className={styles.opcionIcono} aria-hidden="true">
        <Icon name={modulo.icon} size="sm" />
      </span>
      <span className={styles.opcionTexto}>
        <span className={styles.opcionTitulo}>
          <span id={`${id}-nombre`}>{modulo.label}</span>
          <span className={`${styles.audiencia} ${styles[`audiencia_${modulo.audiencia}`]}`}>
            {AUDIENCIA[modulo.audiencia]}
          </span>
        </span>
        <span id={`${id}-desc`} className={styles.opcionDescripcion}>
          {modulo.descripcion}
          {/* Cuando cada parte lo usa distinto, se dice qué hace cada una. */}
          {(modulo.paraProfesor || modulo.paraAlumnos) && (
            <span className={styles.roles}>
              {modulo.paraProfesor && <span><strong>Tú:</strong> {modulo.paraProfesor}</span>}
              {modulo.paraAlumnos && <span><strong>Alumnos:</strong> {modulo.paraAlumnos}</span>}
            </span>
          )}
        </span>
      </span>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={encendido}
        aria-labelledby={`${id}-nombre`}
        aria-describedby={`${id}-desc`}
        className={styles.switch}
        onClick={onCambiar}
        disabled={disabled}
      >
        <span className={styles.switchPista} aria-hidden="true">
          <span className={styles.switchPerilla} />
        </span>
        {/* El estado también en texto: no depende solo del color ni de la posición. */}
        <span className={styles.switchEstado} aria-hidden="true">{encendido ? 'Activo' : 'Apagado'}</span>
      </button>
    </label>
  );
}

/* ------------------------------------------------------------------ */

/**
 * Configurar un grupo, en tres preguntas que el profesor sí se hace:
 *
 *  1. ¿Qué MATERIAS lleva el grupo, y qué comparte cada una? (lo que sale del
 *     contenido de una colección).
 *  2. ¿De qué materia salen las COMPETENCIAS? Una sola: la malla del alumno es
 *     una lista. Antes eran casillas que se desmarcaban solas en otras materias.
 *  3. ¿Qué HERRAMIENTAS usa el grupo? Scrum, Happiness Door y Entrevistas
 *     TC2005B no dependen de ninguna materia y antes había que encenderlas
 *     «dentro» de una.
 */
export default function ConfigurarGrupoModal({
  isOpen, grupo, colecciones, onSave, onCancel, loading, error,
}: ConfigurarGrupoModalProps) {
  const [estado, setEstado] = useState<Estado>({ asignadas: [], overrides: {}, competenciasDe: '', herramientas: [] });
  const [original, setOriginal] = useState('');
  const nombreRadio = useId();

  useEffect(() => {
    if (!grupo) return;
    const inicial = estadoInicial(grupo);
    setEstado(inicial);
    setOriginal(huella(inicial));
  }, [grupo]);

  const hayCambios = !!grupo && huella(estado) !== original;
  const etiqueta = (c: ColeccionRef) => c.clave || c.slug.toUpperCase();

  function estaHabilitado(coleccionId: string, moduloKey: string): boolean {
    const presente = (estado.overrides[coleccionId] ?? []).includes(moduloKey);
    return moduloEsOptIn(moduloKey) ? presente : !presente;
  }

  function toggleColeccion(id: string) {
    setEstado((e) => {
      if (e.asignadas.includes(id)) {
        const asignadas = e.asignadas.filter((x) => x !== id);
        return {
          ...e,
          asignadas,
          // Si se quita la materia de las competencias, pasa a la siguiente que quede.
          competenciasDe: e.competenciasDe === id ? (asignadas[0] ?? '') : e.competenciasDe,
        };
      }
      // La primera materia aporta las competencias; las siguientes no las cambian.
      return { ...e, asignadas: [...e.asignadas, id], competenciasDe: e.competenciasDe || id };
    });
  }

  function toggleModulo(coleccionId: string, moduloKey: string) {
    setEstado((e) => {
      const nuevoEncendido = !estaHabilitado(coleccionId, moduloKey);
      // Se guarda la key solo si el nuevo estado DIFIERE del default del módulo.
      const debeGuardar = moduloEsOptIn(moduloKey) ? nuevoEncendido : !nuevoEncendido;
      const lista = new Set(e.overrides[coleccionId] ?? []);
      if (debeGuardar) lista.add(moduloKey);
      else lista.delete(moduloKey);
      return { ...e, overrides: { ...e.overrides, [coleccionId]: [...lista] } };
    });
  }

  function toggleHerramienta(key: string) {
    setEstado((e) => ({
      ...e,
      herramientas: e.herramientas.includes(key)
        ? e.herramientas.filter((h) => h !== key)
        : [...e.herramientas, key],
    }));
  }

  async function cerrar() {
    if (hayCambios && !loading) {
      const descartar = await confirmar({
        titulo: '¿Descartar los cambios?',
        texto: 'Cerraste sin guardar. Si sigues, el grupo se queda como estaba.',
        confirmar: 'Descartar',
        cancelar: 'Seguir editando',
        peligro: true,
      });
      if (!descartar) return;
    }
    onCancel();
  }

  function guardar() {
    const asignaciones: Asignacion[] = estado.asignadas.map((coleccionId) => {
      const lista = new Set(estado.overrides[coleccionId] ?? []);
      // Competencias es default-on: presente = apagada.
      if (coleccionId === estado.competenciasDe) lista.delete('competencias');
      else lista.add('competencias');
      return { coleccionId, deshabilitados: [...lista] };
    });
    onSave(asignaciones, estado.herramientas);
  }

  const asignadasOrdenadas = colecciones.filter((c) => estado.asignadas.includes(c.id));

  return (
    <Modal
      isOpen={isOpen}
      onClose={cerrar}
      title={grupo ? `Configurar materias y herramientas — ${grupo.name}` : 'Configurar materias y herramientas'}
      wide
    >
      {error && <div className={styles.error} role="alert">{error}</div>}

      <div className={styles.cuerpo}>
        {/* ① Materias */}
        <fieldset className={styles.seccion} disabled={loading}>
          <legend className={styles.seccionTitulo}>
            <span className={styles.paso} aria-hidden="true">1</span>
            Materias
          </legend>
          <p className={styles.seccionAyuda}>
            Marca las materias que lleva el grupo. Lo que compartas de cada una sale de su contenido en
            «Contenidos».
          </p>

          {colecciones.length === 0 && <p className={styles.vacio}>No hay materias creadas todavía.</p>}

          <ul className={styles.materias}>
            {colecciones.map((c) => {
              const asignada = estado.asignadas.includes(c.id);
              return (
                <li key={c.id} className={`${styles.materia} ${asignada ? styles.materiaAsignada : ''}`}>
                  <label className={styles.materiaCabecera}>
                    <input
                      type="checkbox"
                      className={styles.check}
                      checked={asignada}
                      onChange={() => toggleColeccion(c.id)}
                    />
                    <span className={styles.materiaNombre}>
                      <strong>{etiqueta(c)}</strong>
                      <span>{c.nombre}</span>
                    </span>
                  </label>

                  {asignada && (
                    <div className={styles.materiaModulos} role="group" aria-label={`Qué comparte ${etiqueta(c)}`}>
                      <p className={styles.subtitulo}>Comparte con el grupo:</p>
                      {MODULOS_DE_MATERIA.map((m) => (
                        <Interruptor
                          key={m.key}
                          modulo={m}
                          encendido={estaHabilitado(c.id, m.key)}
                          onCambiar={() => toggleModulo(c.id, m.key)}
                          disabled={loading}
                        />
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </fieldset>

        {/* ② Competencias */}
        <fieldset className={styles.seccion} disabled={loading || asignadasOrdenadas.length === 0}>
          <legend className={styles.seccionTitulo}>
            <span className={styles.paso} aria-hidden="true">2</span>
            Competencias que se evalúan
          </legend>
          <p className={styles.seccionAyuda}>
            La malla del alumno usa las competencias de <strong>una sola</strong> materia.
          </p>
          {asignadasOrdenadas.length === 0 ? (
            <p className={styles.vacio}>Primero marca al menos una materia.</p>
          ) : (
            <div className={styles.radios}>
              {asignadasOrdenadas.map((c) => (
                <label key={c.id} className={styles.radio}>
                  <input
                    type="radio"
                    name={nombreRadio}
                    checked={estado.competenciasDe === c.id}
                    onChange={() => setEstado((e) => ({ ...e, competenciasDe: c.id }))}
                  />
                  <span><strong>{etiqueta(c)}</strong> — {c.nombre}</span>
                </label>
              ))}
              <label className={styles.radio}>
                <input
                  type="radio"
                  name={nombreRadio}
                  checked={estado.competenciasDe === ''}
                  onChange={() => setEstado((e) => ({ ...e, competenciasDe: '' }))}
                />
                <span>Ninguna: este grupo no evalúa competencias</span>
              </label>
            </div>
          )}
        </fieldset>

        {/* ③ Herramientas */}
        <fieldset className={styles.seccion} disabled={loading}>
          <legend className={styles.seccionTitulo}>
            <span className={styles.paso} aria-hidden="true">3</span>
            Herramientas del grupo
          </legend>
          <p className={styles.seccionAyuda}>
            No dependen de ninguna materia: funcionan aunque el grupo no tenga una asignada.
          </p>
          <div className={styles.herramientas}>
            {HERRAMIENTAS_GRUPO.map((h) => (
              <Interruptor
                key={h.key}
                modulo={h}
                encendido={estado.herramientas.includes(h.key)}
                onCambiar={() => toggleHerramienta(h.key)}
                disabled={loading}
              />
            ))}
          </div>
        </fieldset>
      </div>

      <div className={styles.pie}>
        <p className={styles.pieEstado} aria-live="polite">
          {hayCambios ? (
            <><Icon name="edit" size="sm" /> Hay cambios sin guardar</>
          ) : (
            <><Icon name="check_circle" size="sm" /> Sin cambios</>
          )}
        </p>
        <div className={styles.pieAcciones}>
          <DashButton variant="outline" onClick={cerrar} disabled={loading}>
            Cancelar
          </DashButton>
          <DashButton onClick={guardar} disabled={loading || !hayCambios}>
            {loading ? 'Guardando…' : 'Guardar'}
          </DashButton>
        </div>
      </div>
    </Modal>
  );
}
