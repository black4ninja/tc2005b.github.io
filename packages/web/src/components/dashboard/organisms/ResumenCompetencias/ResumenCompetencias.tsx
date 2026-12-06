import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../../../context/AuthContext';
import { formatearPuntos } from '../../../../utils/nivelesCompetencia';
import {
  NIVELES_RESUMEN,
  codigoCompetencia,
  nivelDe,
  nombreSinCodigo,
  promedioCompetencia,
  totalAlumno,
  valorOrden,
  type CeldaResumen,
  type ResumenGrupo,
  type ValorNivel,
} from '../../../../utils/resumenCompetencias';
import styles from './ResumenCompetencias.module.css';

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

function etiquetaValor(v: ValorNivel): string {
  return nivelDe(v).corto;
}

function Celda({ celda, porIntentos }: { celda: CeldaResumen | undefined; porIntentos: boolean }) {
  if (!celda?.actual) {
    return <span className={styles.sinEvaluar} title="Sin evaluar">—</span>;
  }
  const nivel = nivelDe(celda.actual);
  const que = porIntentos ? `${celda.intento}.º intento` : `periodo ${celda.intento}`;
  const antes = celda.anterior
    ? ` · antes (${porIntentos ? '1.º intento' : 'periodo 1'}): ${nivelDe(celda.anterior).nombre}`
    : '';
  return (
    <span className={styles.celda} title={`${nivel.nombre} — ${que}${antes}`}>
      <span className={`${styles.valor} ${styles[nivel.clave]}`}>{nivel.corto}</span>
      {/* Lo que sacó antes, en chico: de dónde viene el valor que cuenta. */}
      {celda.anterior && (
        <span className={styles.anterior}>1.º {etiquetaValor(celda.anterior)}</span>
      )}
    </span>
  );
}

export default function ResumenCompetencias({ grupoId, alumnos }: Props) {
  const { sessionToken } = useAuth();
  const [datos, setDatos] = useState<ResumenGrupo | null>(null);
  const [error, setError] = useState('');
  const [orden, setOrden] = useState<Orden>({ col: 'nombre', desc: false });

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
  const competencias = datos?.competencias ?? [];
  const maximo = competencias.reduce((s, c) => s + (Number(c.puntos) || 0), 0);
  // Las materias sin puntos en el catálogo no tienen total que enseñar.
  const conTotal = maximo > 0;

  const filas = useMemo(() => {
    const lista = [...alumnos];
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
  }, [alumnos, orden, celdasPorAlumno]);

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
  if (competencias.length === 0) {
    return (
      <div className={styles.vacio}>
        Este grupo todavía no tiene competencias en su malla. Créalas desde la pestaña
        <strong> Alumnos</strong> con «Crear Competencias».
      </div>
    );
  }

  const totales = filas.map((a) => totalAlumno(celdasPorAlumno.get(a.id)));
  const promedioTotal = totales.length ? totales.reduce((s, t) => s + t, 0) / totales.length : 0;

  return (
    <div className={styles.contenedor}>
      <div className={styles.cabecera}>
        <h2 className={styles.titulo}>Competencias del grupo</h2>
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
          style={{ minWidth: 180 + competencias.length * 64 + (conTotal ? 84 : 0) }}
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
                  <button
                    type="button"
                    className={styles.thBoton}
                    onClick={() => ordenarPor(c.id)}
                    title={`${c.nombre.trim()}${c.esCalculada ? ' (calculada)' : ''}\nClic para ordenar`}
                  >
                    <span className={styles.codigo}>
                      {codigoCompetencia(c.nombre, i)}
                      {flecha(c.id)}
                    </span>
                    {conTotal && <span className={styles.puntos}>{formatearPuntos(Number(c.puntos) || 0)} pts</span>}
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
                <td colSpan={competencias.length + 2} className={styles.vacioFila}>No hay alumnos en este filtro</td>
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
                      <Celda celda={celdas?.[c.id]} porIntentos={datos.porIntentos} />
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
                <th scope="row" className={styles.colNombre}>Promedio del grupo</th>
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

      {/* El nombre entero de cada clave: la cabecera solo da para el código. */}
      <dl className={styles.claves}>
        {competencias.map((c, i) => (
          <div key={c.id} className={styles.clave}>
            <dt>{codigoCompetencia(c.nombre, i)}</dt>
            <dd>
              {nombreSinCodigo(c.nombre)}
              {c.esCalculada && <span className={styles.calculada}>calculada</span>}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
