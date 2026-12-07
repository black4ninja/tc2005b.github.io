import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { useAuth } from '../../../../context/AuthContext';
import { formatearPuntos } from '../../../../utils/nivelesCompetencia';
import {
  NIVELES_RESUMEN,
  codigoCompetencia,
  coincideBusqueda,
  tieneCodigo,
  nivelDe,
  nombreSinCodigo,
  promedioCompetencia,
  totalAlumno,
  valorOrden,
  type CeldaResumen,
  type CompetenciaResumen,
  type ResumenGrupo,
  type ValorNivel,
} from '../../../../utils/resumenCompetencias';
import styles from './ResumenCompetencias.module.css';
// El buscador y el menú de columnas, con el mismo aspecto que los de la lista
// de alumnos: son el mismo control y tienen que verse igual.
import tabla from '../AdminTable/AdminTable.module.css';

/** Columnas ocultas por grupo, en este navegador (como las de la lista). */
function claveOcultas(grupoId: string): string {
  return `resumenCompetencias.${grupoId}.ocultas`;
}

function leerOcultas(grupoId: string): Set<string> {
  try {
    const raw = localStorage.getItem(claveOcultas(grupoId));
    const lista = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(lista) ? lista.filter((x) => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

function guardarOcultas(grupoId: string, ocultas: Set<string>) {
  try {
    localStorage.setItem(claveOcultas(grupoId), JSON.stringify([...ocultas]));
  } catch {
    // modo privado o sin espacio: se queda solo en esta visita
  }
}

/** La columna del total, entre las que se pueden ocultar. */
const COL_TOTAL = '__total__';

interface AlumnoFila {
  id: string;
  name: string;
  matricula: string;
  active: boolean;
}

interface Props {
  grupoId: string;
  /** Los de la lista, ya con el filtro de equipo aplicado. */
  alumnos: AlumnoFila[];
}

/** `nombre` | id de competencia | `total`. */
type Orden = { col: string; desc: boolean };

interface Detalle {
  alumno: AlumnoFila;
  comp: CompetenciaResumen;
  posicion: number;
  celda: CeldaResumen | undefined;
  /** Dónde está la celda en la pantalla, para colocar la ventana. */
  rect: DOMRect;
}

function Celda({ celda, onMostrar, onOcultar }: {
  celda: CeldaResumen | undefined;
  onMostrar: (el: HTMLElement) => void;
  onOcultar: () => void;
}) {
  // Enfocable para que el detalle también se abra con el teclado.
  const eventos = {
    tabIndex: 0,
    onMouseEnter: (e: MouseEvent<HTMLElement>) => onMostrar(e.currentTarget),
    onFocus: (e: FocusEvent<HTMLElement>) => onMostrar(e.currentTarget),
    onMouseLeave: onOcultar,
    onBlur: onOcultar,
  };
  if (!celda?.actual) {
    return <span className={`${styles.celda} ${styles.sinEvaluar}`} {...eventos}>—</span>;
  }
  const nivel = nivelDe(celda.actual);
  return (
    <span className={styles.celda} {...eventos}>
      <span className={`${styles.valor} ${styles[nivel.clave]}`}>{nivel.corto}</span>
      {/* Lo que sacó antes, en chico: de dónde viene el valor que cuenta. */}
      {celda.anterior && (
        <span className={styles.anterior}>1.º {nivelDe(celda.anterior).corto}</span>
      )}
    </span>
  );
}

const ANCHO_DETALLE = 300;

/** Para comparar dos intentos: la sanción queda por debajo del 0. */
function rango(v: ValorNivel): number {
  return v.penalizacion ? -1 : (v.porcentaje ?? 0);
}

/**
 * La ventana con el detalle de una celda: de qué competencia y de quién es,
 * cómo quedó cada intento, cuál cuenta y por qué, y cuánto aporta al total.
 *
 * Va en `position: fixed` y no colgada de la celda: la tabla tiene scroll
 * horizontal en pantallas angostas, y ese contenedor la recortaría.
 */
function DetalleCelda({ detalle, porIntentos, conTotal }: {
  detalle: Detalle;
  porIntentos: boolean;
  conTotal: boolean;
}) {
  const { alumno, comp, posicion, celda, rect } = detalle;
  const unidad = porIntentos ? 'intento' : 'periodo';
  const arriba = rect.top > 300;
  const izquierda = Math.min(
    Math.max(rect.left + rect.width / 2 - ANCHO_DETALLE / 2, 8),
    window.innerWidth - ANCHO_DETALLE - 8,
  );
  const estilo = arriba
    ? { left: izquierda, bottom: window.innerHeight - rect.top + 8, width: ANCHO_DETALLE }
    : { left: izquierda, top: rect.bottom + 8, width: ANCHO_DETALLE };

  const intento = celda?.intento ?? null;
  // Lo que valió cada intento con lo que manda el servidor: si cuenta el 2.º,
  // el 1.º es `anterior`; si cuenta el 1.º, el 2.º no se ha evaluado.
  const primero = intento === 1 ? celda!.actual : intento === 2 ? celda!.anterior : null;
  const segundo = intento === 2 ? celda!.actual : null;

  const notas: string[] = [];
  if (celda?.actual?.penalizacion) {
    notas.push('La sanción resta 30 pts directos, valga lo que valga la competencia.');
  }
  if (intento === 2 && celda?.anterior?.penalizacion) {
    notas.push(`Con el 2.º ${unidad} evaluado, la sanción del 1.º ya no resta.`);
  } else if (intento === 2 && celda?.anterior
    && rango(celda.anterior) > rango(celda.actual!)) {
    notas.push(`El 2.º ${unidad} reemplaza al 1.º aunque saque menos.`);
  }
  if (intento === 1 && porIntentos) {
    notas.push('Si presenta el 2.º intento, ese reemplazará a este.');
  }

  const fila = (n: 1 | 2, v: ValorNivel | null) => {
    const cuenta = intento === n;
    return (
      // Cuatro columnas fijas, iguales en las dos filas: etiqueta, número,
      // nivel y «cuenta». Así el 1.º y el 2.º quedan uno debajo del otro y se
      // comparan de un vistazo; el hueco de «cuenta» se reserva aunque esté vacío.
      <div className={`${styles.detalleFila} ${cuenta ? styles.detalleFilaCuenta : ''}`}>
        <dt>{n}.º {unidad}</dt>
        {v ? (
          <>
            <dd className={styles.detalleNumero}>
              <span className={`${styles.muestra} ${styles[nivelDe(v).clave]}`}>{nivelDe(v).corto}</span>
            </dd>
            <dd className={styles.detalleNivel}>
              {nivelDe(v).clave === 'penalizacion' ? 'Sanción' : nivelDe(v).nombre.replace(/\s*\(.*\)$/, '')}
            </dd>
          </>
        ) : (
          <>
            <dd className={styles.detalleNumero}>
              <span className={`${styles.muestra} ${styles.muestraVacia}`}>—</span>
            </dd>
            <dd className={`${styles.detalleNivel} ${styles.detalleSinEvaluar}`}>Sin evaluar</dd>
          </>
        )}
        <dd className={styles.detalleMarca}>
          {cuenta && <span className={styles.detalleCuenta}>cuenta</span>}
        </dd>
      </div>
    );
  };

  return (
    <div className={styles.detalle} style={estilo} role="tooltip">
      <div className={styles.detalleCompetencia}>
        {tieneCodigo(comp.nombre) && <span className={styles.detalleCodigo}>{codigoCompetencia(comp.nombre, posicion)}</span>}
        {nombreSinCodigo(comp.nombre)}
      </div>
      <div className={styles.detalleAlumno}>{alumno.name}</div>

      {celda?.actual ? (
        <div className={styles.detalleActual}>
          <span className={`${styles.valor} ${styles.valorGrande} ${styles[nivelDe(celda.actual).clave]}`}>
            {nivelDe(celda.actual).corto}
          </span>
          <div>
            <strong>{nivelDe(celda.actual).nombre}</strong>
            <span>Vale hoy: cuenta el {intento}.º {unidad}</span>
          </div>
        </div>
      ) : (
        <div className={styles.detalleActual}>
          <span className={`${styles.valor} ${styles.valorGrande} ${styles.muestraVacia}`}>—</span>
          <div>
            <strong>Sin evaluar</strong>
            <span>Todavía no tiene ningún {unidad} evaluado.</span>
          </div>
        </div>
      )}

      <dl className={styles.detalleIntentos}>
        {fila(1, primero)}
        {fila(2, segundo)}
      </dl>

      {conTotal && (
        <div className={styles.detallePuntos}>
          Aporta <strong className={celda && celda.obtenidos < 0 ? styles.negativo : ''}>
            {formatearPuntos(celda?.obtenidos ?? 0)}
          </strong> de {formatearPuntos(Number(comp.puntos) || 0)} pts al total
        </div>
      )}

      {notas.map((n) => <p key={n} className={styles.detalleNota}>{n}</p>)}
    </div>
  );
}

export default function ResumenCompetencias({ grupoId, alumnos }: Props) {
  const { sessionToken } = useAuth();
  const [datos, setDatos] = useState<ResumenGrupo | null>(null);
  const [error, setError] = useState('');
  const [orden, setOrden] = useState<Orden>({ col: 'nombre', desc: false });
  const [detalle, setDetalle] = useState<Detalle | null>(null);
  const [busqueda, setBusqueda] = useState('');
  const [ocultas, setOcultas] = useState<Set<string>>(() => leerOcultas(grupoId));
  const [menuAbierto, setMenuAbierto] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; right: number } | null>(null);
  const botonColumnasRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => { setOcultas(leerOcultas(grupoId)); }, [grupoId]);

  function alternarColumna(id: string) {
    setOcultas((prev) => {
      const sig = new Set(prev);
      if (sig.has(id)) sig.delete(id);
      else sig.add(id);
      guardarOcultas(grupoId, sig);
      return sig;
    });
  }

  /** Todas las que se pueden ocultar: las competencias y, si hay, el total. */
  function ocultarTodas() {
    const ids = (datos?.competencias ?? []).map((c) => c.id);
    const total = (datos?.competencias ?? []).some((c) => Number(c.puntos) > 0);
    const sig = new Set(total ? [...ids, COL_TOTAL] : ids);
    guardarOcultas(grupoId, sig);
    setOcultas(sig);
  }

  function restablecerColumnas() {
    const vacio = new Set<string>();
    guardarOcultas(grupoId, vacio);
    setOcultas(vacio);
  }

  // El menú vive en un portal: «fuera» es fuera del botón Y del menú.
  useEffect(() => {
    if (!menuAbierto) return;
    function clic(e: globalThis.MouseEvent) {
      const t = e.target as Node;
      if (!botonColumnasRef.current?.contains(t) && !menuRef.current?.contains(t)) setMenuAbierto(false);
    }
    function tecla(e: KeyboardEvent) {
      if (e.key === 'Escape') setMenuAbierto(false);
    }
    document.addEventListener('mousedown', clic);
    document.addEventListener('keydown', tecla);
    return () => {
      document.removeEventListener('mousedown', clic);
      document.removeEventListener('keydown', tecla);
    };
  }, [menuAbierto]);

  useLayoutEffect(() => {
    if (!menuAbierto) { setMenuPos(null); return; }
    function colocar() {
      const r = botonColumnasRef.current?.getBoundingClientRect();
      if (r) setMenuPos({ top: r.bottom + 6, right: window.innerWidth - r.right });
    }
    colocar();
    window.addEventListener('scroll', colocar, true);
    window.addEventListener('resize', colocar);
    return () => {
      window.removeEventListener('scroll', colocar, true);
      window.removeEventListener('resize', colocar);
    };
  }, [menuAbierto]);

  // Con scroll, la ventana se quedaría flotando lejos de su celda.
  useEffect(() => {
    if (!detalle) return;
    const cerrar = () => setDetalle(null);
    window.addEventListener('scroll', cerrar, true);
    window.addEventListener('resize', cerrar);
    return () => {
      window.removeEventListener('scroll', cerrar, true);
      window.removeEventListener('resize', cerrar);
    };
  }, [detalle]);

  useEffect(() => {
    let vivo = true;
    setError('');
    fetch(`/api/admin/grupos/${grupoId}/competencias-alumno/resumen`, {
      headers: { 'x-session-token': sessionToken ?? '' },
    })
      .then(async (r) => {
        const json = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(json.message || 'No se pudo cargar el resumen de competencias');
        if (vivo) setDatos(json as ResumenGrupo);
      })
      .catch((e: Error) => vivo && setError(e.message));
    return () => { vivo = false; };
  }, [grupoId, sessionToken]);

  const celdasPorAlumno = useMemo(
    () => new Map((datos?.alumnos ?? []).map((a) => [a.alumnoId, a.celdas])),
    [datos],
  );
  const todas = datos?.competencias ?? [];
  // El máximo y el total son los del alumno, con TODAS sus competencias:
  // ocultar una columna es para leer mejor, no cambia la calificación.
  const maximo = todas.reduce((s, c) => s + (Number(c.puntos) || 0), 0);
  // Las materias sin puntos en el catálogo no tienen total que enseñar.
  const hayTotal = maximo > 0;
  const conTotal = hayTotal && !ocultas.has(COL_TOTAL);
  const competencias = todas.filter((c) => !ocultas.has(c.id));
  const ocultasVigentes = todas.filter((c) => ocultas.has(c.id)).length + (hayTotal && ocultas.has(COL_TOTAL) ? 1 : 0);

  const filas = useMemo(() => {
    const lista = alumnos.filter((a) => coincideBusqueda(a, busqueda));
    const { col, desc } = orden;
    if (col === 'nombre') {
      lista.sort((a, b) => a.name.localeCompare(b.name, 'es'));
      if (desc) lista.reverse();
      return lista;
    }
    const valor = (id: string): number | null => {
      const celdas = celdasPorAlumno.get(id);
      if (col === 'total') return celdas ? totalAlumno(celdas) : null;
      return valorOrden(celdas?.[col]);
    };
    return lista.sort((a, b) => {
      const x = valor(a.id);
      const y = valor(b.id);
      // Los «sin evaluar» siempre al final, se ordene hacia donde se ordene.
      if (x === null && y === null) return a.name.localeCompare(b.name, 'es');
      if (x === null) return 1;
      if (y === null) return -1;
      if (x !== y) return desc ? y - x : x - y;
      return a.name.localeCompare(b.name, 'es');
    });
  }, [alumnos, orden, celdasPorAlumno, busqueda]);

  function ordenarPor(col: string) {
    // Una competencia se mira primero de mejor a peor; el nombre, de la A a la Z.
    setOrden((o) => (o.col === col ? { col, desc: !o.desc } : { col, desc: col !== 'nombre' }));
  }

  function flecha(col: string) {
    if (orden.col !== col) return null;
    return <span className={`material-icons ${styles.flechaOrden}`}>{orden.desc ? 'arrow_downward' : 'arrow_upward'}</span>;
  }

  function ariaOrden(col: string): 'ascending' | 'descending' | 'none' {
    if (orden.col !== col) return 'none';
    return orden.desc ? 'descending' : 'ascending';
  }

  if (error) return <div className={styles.error}>{error}</div>;
  if (!datos) return <p className={styles.cargando}>Cargando competencias...</p>;
  if (todas.length === 0) {
    return (
      <div className={styles.vacio}>
        Este grupo todavía no tiene competencias en su malla. Créalas desde la pestaña
        <strong> Alumnos</strong> con «Crear Competencias».
      </div>
    );
  }

  const todosLosAlumnos = celdasPorAlumno.size;
  const totales = filas.map((a) => totalAlumno(celdasPorAlumno.get(a.id)));
  const promedioTotal = totales.length ? totales.reduce((s, t) => s + t, 0) / totales.length : 0;

  return (
    <div className={styles.contenedor}>
      <div className={styles.cabecera}>
        <div className={styles.cabeceraFila}>
          <h2 className={styles.titulo}>Competencias del grupo</h2>
          <div className={tabla.headerActions}>
            <div className={tabla.searchWrap}>
              <span className={`material-icons ${tabla.searchIcon}`}>search</span>
              <input
                className={tabla.searchInput}
                type="search"
                placeholder="Buscar alumno..."
                aria-label="Buscar alumno por nombre o matrícula"
                value={busqueda}
                onChange={(e) => setBusqueda(e.target.value)}
              />
            </div>
            <div className={tabla.columnsMenuWrap}>
              <button
                ref={botonColumnasRef}
                type="button"
                className={`${tabla.columnsBtn} ${ocultasVigentes > 0 ? tabla.columnsBtnDirty : ''}`}
                onClick={() => setMenuAbierto((v) => !v)}
                title="Mostrar/ocultar columnas"
                aria-expanded={menuAbierto}
              >
                <span className="material-icons" style={{ fontSize: 18 }}>view_column</span>
                Columnas
                {ocultasVigentes > 0 && <span className={tabla.columnsBadge}>{ocultasVigentes}</span>}
              </button>
              {menuAbierto && menuPos && createPortal(
                <div
                  ref={menuRef}
                  className={tabla.columnsMenu}
                  role="menu"
                  style={{ position: 'fixed', top: menuPos.top, right: menuPos.right }}
                >
                  <div className={tabla.columnsMenuHeader}>
                    <span>Mostrar columnas</span>
                    <span className={tabla.columnsBulk}>
                      <button
                        type="button"
                        className={tabla.columnsResetBtn}
                        onClick={restablecerColumnas}
                        disabled={ocultasVigentes === 0}
                      >
                        Todas
                      </button>
                      <button
                        type="button"
                        className={tabla.columnsResetBtn}
                        onClick={ocultarTodas}
                        disabled={ocultasVigentes === todas.length + (hayTotal ? 1 : 0)}
                      >
                        Ninguna
                      </button>
                    </span>
                  </div>
                  <div className={tabla.columnsList}>
                    {todas.map((c, i) => (
                      <label key={c.id} className={tabla.columnsItem}>
                        <input type="checkbox" checked={!ocultas.has(c.id)} onChange={() => alternarColumna(c.id)} />
                        <span>
                          {tieneCodigo(c.nombre) && <strong>{codigoCompetencia(c.nombre, i)} </strong>}
                          {nombreSinCodigo(c.nombre)}
                        </span>
                      </label>
                    ))}
                    {hayTotal && (
                      <label className={tabla.columnsItem}>
                        <input type="checkbox" checked={!ocultas.has(COL_TOTAL)} onChange={() => alternarColumna(COL_TOTAL)} />
                        <span>Total</span>
                      </label>
                    )}
                  </div>
                </div>,
                document.body,
              )}
            </div>
          </div>
        </div>
        <p className={styles.regla}>
          <span className="material-icons" aria-hidden>info</span>
          {datos.porIntentos ? (
            <span>
              Cada celda es el valor que cuenta hoy: el <strong>2.º intento</strong> si ya se evaluó
              (aunque saque menos), si no el <strong>1.º</strong>. En chico, lo que sacó en el 1.º.
            </span>
          ) : (
            <span>
              Cada celda es el valor que cuenta hoy: el <strong>2.º periodo</strong> si ya se evaluó,
              si no el <strong>1.º</strong>. En chico, lo que sacó en el 1.º.
            </span>
          )}
        </p>
        <ul className={styles.leyenda} aria-label="Niveles">
          {NIVELES_RESUMEN.map((n) => (
            <li key={n.clave}>
              <span className={`${styles.muestra} ${styles[n.clave]}`}>{n.corto}</span>
              {n.nombre.replace(/\s*\(.*\)$/, '').replace(/ −30 pts$/, ' (sanción)')}
            </li>
          ))}
          <li>
            <span className={`${styles.muestra} ${styles.muestraVacia}`}>—</span>
            Sin evaluar
          </li>
        </ul>
      </div>

      <div className={styles.tablaWrap}>
        {/* Ancho mínimo por columna: con `table-layout: fixed` los `min-width` de
            las celdas no cuentan, y en un teléfono se encimaban. Así, si no cabe,
            la tabla se desliza con el nombre fijo en vez de aplastarse. */}
        <table
          className={styles.tabla}
          style={{ minWidth: 180 + competencias.length * 80 + (conTotal ? 84 : 0) }}
        >
          <thead>
            <tr>
              <th className={styles.colNombre} aria-sort={ariaOrden('nombre')}>
                <button type="button" className={styles.thBoton} onClick={() => ordenarPor('nombre')}>
                  Alumno {flecha('nombre')}
                </button>
              </th>
              {competencias.map((c, i) => (
                <th key={c.id} className={styles.colComp} aria-sort={ariaOrden(c.id)}>
                  {/* El nombre entero, en las líneas que haga falta: es lo que el
                      profesor lee, la clave sola obligaba a ir a buscarla. */}
                  <button
                    type="button"
                    className={`${styles.thBoton} ${styles.thCompetencia}`}
                    onClick={() => ordenarPor(c.id)}
                    title="Ordenar por esta competencia"
                  >
                    {tieneCodigo(c.nombre) && (
                      <span className={styles.codigo}>{codigoCompetencia(c.nombre, i)}</span>
                    )}
                    <span className={styles.nombreCompetencia}>{nombreSinCodigo(c.nombre)}</span>
                    <span className={styles.puntos}>
                      {conTotal && `${formatearPuntos(Number(c.puntos) || 0)} pts`}
                      {c.esCalculada && <span className={styles.calculada}>calculada</span>}
                      {flecha(c.id)}
                    </span>
                  </button>
                </th>
              ))}
              {conTotal && (
                <th className={styles.colTotal} aria-sort={ariaOrden('total')}>
                  <button type="button" className={styles.thBoton} onClick={() => ordenarPor('total')}>
                    <span className={styles.codigo}>Total {flecha('total')}</span>
                    <span className={styles.puntos}>/ {formatearPuntos(maximo)}</span>
                  </button>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {filas.length === 0 && (
              <tr>
                <td colSpan={competencias.length + 2} className={styles.vacioFila}>
                  {busqueda.trim() ? `Ningún alumno coincide con «${busqueda.trim()}»` : 'No hay alumnos en este filtro'}
                </td>
              </tr>
            )}
            {filas.map((a) => {
              const celdas = celdasPorAlumno.get(a.id);
              const total = totalAlumno(celdas);
              return (
                <tr key={a.id} className={a.active ? undefined : styles.inactivo}>
                  <td className={styles.colNombre}>
                    <span className={styles.nombre} title={`${a.name} · ${a.matricula}`}>{a.name}</span>
                  </td>
                  {competencias.map((c) => (
                    <td key={c.id} className={styles.colComp}>
                      <Celda
                        celda={celdas?.[c.id]}
                        onMostrar={(el) => setDetalle({
                          alumno: a, comp: c, posicion: todas.indexOf(c), celda: celdas?.[c.id], rect: el.getBoundingClientRect(),
                        })}
                        onOcultar={() => setDetalle(null)}
                      />
                    </td>
                  ))}
                  {conTotal && (
                    <td className={`${styles.colTotal} ${total < 0 ? styles.negativo : ''}`}>
                      {celdas ? formatearPuntos(total) : '—'}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
          {filas.length > 0 && (
            <tfoot>
              <tr>
                {/* Con búsqueda o filtro de equipo el promedio es solo de las filas que se
                    ven: decirlo, para que no se lea como el del grupo entero. */}
                <th scope="row" className={styles.colNombre}>
                  {filas.length < todosLosAlumnos ? 'Promedio de los mostrados' : 'Promedio del grupo'}
                </th>
                {competencias.map((c) => {
                  const p = promedioCompetencia(filas.map((a) => celdasPorAlumno.get(a.id)?.[c.id]));
                  return (
                    <td
                      key={c.id}
                      className={styles.colComp}
                      title={`Promedio de los ${p.evaluados} evaluados de ${p.total}`}
                    >
                      <span className={styles.promedio}>
                        {p.promedio === null ? '—' : `${Math.round(p.promedio)}%`}
                      </span>
                      <span className={styles.evaluados}>{p.evaluados}/{p.total}</span>
                    </td>
                  );
                })}
                {conTotal && (
                  <td className={styles.colTotal}>
                    <span className={styles.promedio}>{formatearPuntos(Math.round(promedioTotal * 100) / 100)}</span>
                  </td>
                )}
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {detalle && <DetalleCelda detalle={detalle} porIntentos={datos.porIntentos} conTotal={conTotal} />}
    </div>
  );
}
