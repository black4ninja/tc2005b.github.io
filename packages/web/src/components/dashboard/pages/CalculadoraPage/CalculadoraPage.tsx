import { useEffect, useId, useMemo, useState } from 'react';
import { useLocation, useParams } from 'react-router';
import { useAuth } from '../../../../context/AuthContext';
import Icon from '../../atoms/Icon/Icon';
import {
  aplicarEscenario, calcularPlan, escenarioVacio,
  type Escenario, type ItemActividad, type ItemCompetencia, type RubroResuelto,
} from '../../../../utils/calculadora';
import { NIVELES, PENALIZACION_LABEL, etiquetaNivel } from '../../../../utils/nivelesCompetencia';
import styles from './CalculadoraPage.module.css';

interface Materia {
  coleccion: { id: string; clave: string; nombre: string };
  rubros: RubroResuelto[];
}

/** Lo que el alumno escribe: se queda en SU navegador. */
interface Captura {
  /** Valores reales de los rubros adicionales (p. ej. su examen de Canvas). */
  reales: Record<string, number>;
  escenario: Escenario;
}

const capturaVacia = (): Captura => ({ reales: {}, escenario: escenarioVacio() });

function leerCaptura(clave: string | null): Captura {
  if (!clave) return capturaVacia();
  try {
    const guardada = JSON.parse(localStorage.getItem(clave) ?? 'null');
    return guardada?.escenario ? { reales: guardada.reales ?? {}, escenario: { ...escenarioVacio(), ...guardada.escenario } } : capturaVacia();
  } catch {
    return capturaVacia();
  }
}

function guardarCaptura(clave: string | null, c: Captura) {
  if (!clave) return;
  try {
    localStorage.setItem(clave, JSON.stringify(c));
  } catch {
    // Sin almacenamiento (modo privado): funciona igual, solo no se recuerda.
  }
}

const num = (n: number) => n.toLocaleString('es-MX', { maximumFractionDigits: 1 });
const leerNumero = (v: string): number | null => (v.trim() === '' ? null : Number(v));

function Diferencia({ antes, despues, unidad = 'pts' }: { antes: number; despues: number; unidad?: string }) {
  const d = Math.round((despues - antes) * 10) / 10;
  if (d === 0) return <span className={styles.igual}>= sin cambio</span>;
  return (
    <span className={d > 0 ? styles.sube : styles.baja}>
      <Icon name={d > 0 ? 'arrow_upward' : 'arrow_downward'} size="sm" />
      {d > 0 ? '+' : '−'}{num(Math.abs(d))} {unidad}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/*  Filas                                                              */
/* ------------------------------------------------------------------ */

function textoReal(c: ItemCompetencia): string {
  if (c.penalizacion) return PENALIZACION_LABEL;
  return c.valor === null ? 'Sin evaluar (cuenta 0)' : etiquetaNivel(c.valor);
}

function FilaCompetencia({ c, escenario, onCambiar }: { c: ItemCompetencia; escenario: Escenario; onCambiar: (v: number | null) => void }) {
  const id = useId();
  const valor = c.id in escenario.competencias ? String(escenario.competencias[c.id]) : '';
  return (
    <tr>
      <th scope="row" className={styles.item}>{c.nombre}</th>
      <td data-etiqueta="Real" className={styles.real}>{textoReal(c)}</td>
      <td data-etiqueta="Mi escenario">
        <label htmlFor={id} className={styles.srOnly}>Nivel en tu escenario para {c.nombre}</label>
        <select id={id} className={styles.control} value={valor} onChange={(e) => onCambiar(leerNumero(e.target.value))}>
          <option value="">Igual que lo real</option>
          {NIVELES.map((n) => <option key={n.value} value={n.value}>{n.label}</option>)}
        </select>
      </td>
    </tr>
  );
}

function FilaActividad({ a, escenario, onCambiar }: { a: ItemActividad; escenario: Escenario; onCambiar: (v: number | null) => void }) {
  const id = useId();
  const pctReal = a.planeado > 0 ? Math.round((a.ganado / a.planeado) * 100) : 0;
  return (
    <tr>
      <th scope="row" className={styles.item}>{a.nombre}</th>
      <td data-etiqueta="Real" className={styles.real}>{num(a.ganado)} / {num(a.planeado)} pts ({pctReal} %)</td>
      <td data-etiqueta="Mi escenario">
        <label htmlFor={id} className={styles.srOnly}>Porcentaje en tu escenario para {a.nombre}</label>
        <span className={styles.conSufijo}>
          <input
            id={id}
            className={styles.control}
            type="number"
            inputMode="decimal"
            min={0}
            max={100}
            step={5}
            placeholder={String(pctReal)}
            value={a.id in escenario.actividades ? escenario.actividades[a.id] : ''}
            onChange={(e) => onCambiar(leerNumero(e.target.value))}
          />
          <span aria-hidden="true">%</span>
        </span>
      </td>
    </tr>
  );
}

function FilaAdicional({ r, real, esc, onReal, onEsc, conReal }: {
  r: RubroResuelto; real: number | undefined; esc: number | undefined;
  onReal: (v: number | null) => void; onEsc: (v: number | null) => void; conReal: boolean;
}) {
  const id = useId();
  const escala = r.escala ?? 100;
  return (
    <tr>
      <th scope="row" className={styles.item}>
        {r.descripcion || 'Tu calificación'}
        <span className={styles.escala}>sobre {num(escala)}</span>
      </th>
      <td data-etiqueta="Real">
        <label htmlFor={`${id}-r`} className={styles.srOnly}>Valor real de {r.nombre}, sobre {escala}</label>
        <input
          id={`${id}-r`}
          className={styles.control}
          type="number"
          inputMode="decimal"
          min={0}
          max={escala}
          placeholder={conReal ? 'Escríbelo' : '—'}
          value={real ?? ''}
          onChange={(e) => onReal(leerNumero(e.target.value))}
        />
      </td>
      <td data-etiqueta="Mi escenario">
        <label htmlFor={`${id}-e`} className={styles.srOnly}>Valor en tu escenario de {r.nombre}, sobre {escala}</label>
        <input
          id={`${id}-e`}
          className={styles.control}
          type="number"
          inputMode="decimal"
          min={0}
          max={escala}
          placeholder={real !== undefined ? String(real) : '—'}
          value={esc ?? ''}
          onChange={(e) => onEsc(leerNumero(e.target.value))}
        />
      </td>
    </tr>
  );
}

/* ------------------------------------------------------------------ */
/*  Rubro                                                              */
/* ------------------------------------------------------------------ */

interface RubroProps {
  rubro: RubroResuelto;
  real: { score: number; aporte: number; penalizaciones: number };
  esc: { score: number; aporte: number };
  captura: Captura;
  cambiar: (f: (c: Captura) => Captura) => void;
}

function poner<T extends Record<string, number>>(mapa: T, clave: string, v: number | null): T {
  const next = { ...mapa } as Record<string, number>;
  if (v === null || !Number.isFinite(v)) delete next[clave];
  else next[clave] = v;
  return next as T;
}

function FilasRubro({ rubro, captura, cambiar }: Pick<RubroProps, 'rubro' | 'captura' | 'cambiar'>) {
  const setEsc = (campo: keyof Escenario, clave: string) => (v: number | null) =>
    cambiar((c) => ({ ...c, escenario: { ...c.escenario, [campo]: poner(c.escenario[campo], clave, v) } }));
  const sinElementos = rubro.tipo !== 'adicional' && !(rubro.competencias?.length || rubro.actividades?.length);
  return (
      <table className={styles.tabla}>
        <thead>
          <tr><th scope="col">Elemento</th><th scope="col">Real</th><th scope="col">Mi escenario</th></tr>
        </thead>
        <tbody>
          {rubro.competencias?.map((c) => (
            <FilaCompetencia key={c.id} c={c} escenario={captura.escenario} onCambiar={setEsc('competencias', c.id)} />
          ))}
          {rubro.actividades?.map((a) => (
            <FilaActividad key={a.id} a={a} escenario={captura.escenario} onCambiar={setEsc('actividades', a.id)} />
          ))}
          {rubro.tipo === 'adicional' && (
            <FilaAdicional
              r={rubro}
              conReal
              real={captura.reales[rubro.id]}
              esc={captura.escenario.adicionales[rubro.id]}
              onReal={(v) => cambiar((c) => ({ ...c, reales: poner(c.reales, rubro.id, v) }))}
              onEsc={setEsc('adicionales', rubro.id)}
            />
          )}
          {sinElementos && (
            <tr><td colSpan={3} className={styles.vacio}>Este grupo no tiene ninguno de los elementos de este rubro.</td></tr>
          )}
        </tbody>
      </table>
  );
}

function Rubro({ rubro, real, esc, captura, cambiar }: RubroProps) {
  return (
    <section className={styles.rubro} aria-labelledby={`rubro-${rubro.id}`}>
      <header className={styles.rubroCabecera}>
        <div>
          <h3 id={`rubro-${rubro.id}`} className={styles.rubroNombre}>{rubro.nombre}</h3>
          <span className={styles.peso}>{num(rubro.peso)} % de la calificación</span>
        </div>
        <dl className={styles.rubroCifras}>
          <div><dt>Real</dt><dd>{num(real.score)} % → <strong>{num(real.aporte)} pts</strong></dd></div>
          <div><dt>Escenario</dt><dd>{num(esc.score)} % → <strong>{num(esc.aporte)} pts</strong> <Diferencia antes={real.aporte} despues={esc.aporte} /></dd></div>
        </dl>
      </header>
      {real.penalizaciones > 0 && (
        <p className={styles.nota}><Icon name="warning" size="sm" /> Tiene {real.penalizaciones} sanción(es): −30 % al rubro cada una.</p>
      )}
      <FilasRubro rubro={rubro} captura={captura} cambiar={cambiar} />
    </section>
  );
}

/* ------------------------------------------------------------------ */
/*  Materia                                                            */
/* ------------------------------------------------------------------ */

function CalculadoraMateria({ materia, clave }: { materia: Materia; clave: string | null }) {
  const [captura, setCaptura] = useState<Captura>(() => leerCaptura(clave));
  useEffect(() => setCaptura(leerCaptura(clave)), [clave]);

  function cambiar(f: (c: Captura) => Captura) {
    setCaptura((prev) => {
      const next = f(prev);
      guardarCaptura(clave, next);
      return next;
    });
  }

  const real = useMemo(() => calcularPlan(materia.rubros, captura.reales), [materia, captura.reales]);
  const esc = useMemo(
    () => calcularPlan(aplicarEscenario(materia.rubros, captura.escenario), { ...captura.reales, ...captura.escenario.adicionales }),
    [materia, captura],
  );
  const hayEscenario = Object.values(captura.escenario).some((m) => Object.keys(m).length > 0);
  const faltanAdicionales = materia.rubros.filter((r) => r.tipo === 'adicional' && !(r.id in captura.reales));

  return (
    <>
      <div className={styles.resumen}>
        <div className={styles.tarjeta}>
          <span className={styles.tarjetaTitulo}><Icon name="fact_check" size="sm" /> Real hoy</span>
          <span className={styles.final}>{num(real.final)}</span>
          <span className={styles.tarjetaNota}>Con lo evaluado y lo que capturaste. Lo pendiente cuenta 0.</span>
        </div>
        <div className={`${styles.tarjeta} ${styles.tarjetaEscenario}`}>
          <span className={styles.tarjetaTitulo}><Icon name="auto_graph" size="sm" /> Mi escenario</span>
          <span className={styles.final} aria-live="polite" aria-atomic="true">
            {num(esc.final)} <span className={styles.finalDif}><Diferencia antes={real.final} despues={esc.final} /></span>
          </span>
          <span className={styles.tarjetaNota}>
            {hayEscenario ? 'Lo que lograrías con los cambios que probaste.' : 'Cambia valores en «Mi escenario» para ver a qué puedes aspirar.'}
          </span>
          {hayEscenario && (
            <button type="button" className={styles.reset} onClick={() => cambiar((c) => ({ ...c, escenario: escenarioVacio() }))}>
              <Icon name="restart_alt" size="sm" /> Volver a lo real
            </button>
          )}
        </div>
      </div>

      {faltanAdicionales.length > 0 && (
        <p className={styles.pendiente} role="note">
          <Icon name="edit_note" size="sm" /> Escribe tu valor real de: {faltanAdicionales.map((r) => r.nombre).join(', ')}. Mientras tanto cuenta 0.
        </p>
      )}

      {materia.rubros.map((r, i) => (
        <Rubro key={r.id} rubro={r} real={real.rubros[i]} esc={esc.rubros[i]} captura={captura} cambiar={cambiar} />
      ))}
    </>
  );
}

/* ------------------------------------------------------------------ */
/*  Página                                                             */
/* ------------------------------------------------------------------ */

interface AlumnoOpcion { id: string; name: string }

/** Los alumnos activos del grupo, para el selector del profesor. */
function useAlumnosDelGrupo(grupoId: string, activo: boolean, token: string): AlumnoOpcion[] {
  const [alumnos, setAlumnos] = useState<AlumnoOpcion[]>([]);
  useEffect(() => {
    if (!activo || !grupoId) return;
    fetch(`/api/admin/grupos/${grupoId}/alumnos`, { headers: { 'x-session-token': token } })
      .then((r) => r.json())
      .then((j) => setAlumnos((j.alumnos ?? [])
        .filter((a: any) => a.active !== false)
        .map((a: any) => ({ id: a.id, name: a.name ?? '' }))
        .sort((a: AlumnoOpcion, b: AlumnoOpcion) => a.name.localeCompare(b.name, 'es'))))
      .catch(() => {});
  }, [activo, grupoId, token]);
  return alumnos;
}

/** Las materias con su plan y los valores reales. `url` null = todavía no hay a quién pedir. */
function useMaterias(url: string | null, token: string): { materias: Materia[] | null; error: string } {
  const [materias, setMaterias] = useState<Materia[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    setMaterias(null);
    setError('');
    if (!url) return;
    let vigente = true;
    fetch(url, { headers: { 'x-session-token': token } })
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.message || 'No se pudo cargar la calculadora');
        if (vigente) setMaterias(j.materias ?? []);
      })
      .catch((e) => vigente && setError(e.message));
    return () => { vigente = false; };
  }, [url, token]);
  return { materias, error };
}

function SelectorAlumno({ alumnos, valor, onCambiar }: { alumnos: AlumnoOpcion[]; valor: string; onCambiar: (id: string) => void }) {
  const id = useId();
  return (
    <div className={styles.selector}>
      <label htmlFor={id}>Alumno</label>
      <select id={id} className={styles.control} value={valor} onChange={(e) => onCambiar(e.target.value)}>
        <option value="">Elige un alumno…</option>
        {alumnos.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
    </div>
  );
}

function PestanasMaterias({ materias, activa, onElegir }: { materias: Materia[]; activa: number; onElegir: (i: number) => void }) {
  if (materias.length < 2) return null;
  return (
    <div className={styles.materias} role="tablist" aria-label="Materia">
      {materias.map((m, i) => (
        <button key={m.coleccion.id} type="button" role="tab" aria-selected={i === activa}
          className={`${styles.materiaTab} ${i === activa ? styles.materiaTabActiva : ''}`} onClick={() => onElegir(i)}>
          {m.coleccion.clave || m.coleccion.nombre}
        </button>
      ))}
    </div>
  );
}

/** Lo que se ve cuando no hay calculadora que pintar. `null` = sí la hay. */
function mensajeDeEstado(p: { esStaff: boolean; alumnoId: string; materias: Materia[] | null; error: string }): string | null {
  if (p.error) return null;
  if (p.esStaff && !p.alumnoId) return 'Elige un alumno para empezar.';
  if (p.materias === null) return 'Cargando…';
  if (p.materias.length > 0) return null;
  return p.esStaff
    ? 'Ninguna materia de este grupo tiene un plan de calculadora. Se configura en Contenidos → la materia → Calculadora.'
    : 'Tu grupo todavía no tiene calculadora configurada.';
}

/** De dónde salen los valores. `null` = todavía no hay a quién pedirlos. */
function urlDeCalculadora(grupoId: string, esStaff: boolean, alumnoId: string): string | null {
  if (!grupoId) return null;
  if (!esStaff) return `/api/alumno/grupos/${grupoId}/calculadora`;
  return alumnoId ? `/api/admin/grupos/${grupoId}/alumnos/${alumnoId}/calculadora` : null;
}

/** Clave del navegador donde el ALUMNO guarda lo suyo; el profesor no guarda. */
function claveLocal(esStaff: boolean, userId: string | undefined, grupoId: string, materia: Materia | undefined): string | null {
  if (esStaff || !userId || !materia) return null;
  return `calculadora:${userId}:${grupoId}:${materia.coleccion.id}`;
}

const SUBTITULO = {
  staff: 'Elige a un alumno para estimar con él su calificación final. Se cargan sus valores reales de la plataforma; lo que escribas aquí no se guarda.',
  alumno: 'Tu calificación real según el plan de la materia, y un escenario para probar «¿y si mejoro…?». El escenario nunca cambia tus calificaciones reales. Lo que escribes se guarda solo en este navegador.',
};

/**
 * Calculadora de calificación. Para el alumno (`/alumno/grupos/:grupoId/
 * calculadora`) y para el profesor (`/admin/grupos/:id/calculadora`), que elige
 * a un alumno y hace la corrida con sus valores reales de la plataforma.
 *
 * Lo que el alumno escribe (adicionales reales y su escenario) se guarda solo
 * en su navegador. En la corrida del profesor no se guarda nada.
 */
export default function CalculadoraPage() {
  const params = useParams<{ grupoId?: string; id?: string }>();
  const { pathname } = useLocation();
  const { sessionToken, user } = useAuth();
  const token = sessionToken ?? '';
  const esStaff = pathname.startsWith('/admin/');
  const grupoId = (esStaff ? params.id : params.grupoId) ?? '';

  const alumnos = useAlumnosDelGrupo(grupoId, esStaff, token);
  const [alumnoId, setAlumnoId] = useState('');
  const url = urlDeCalculadora(grupoId, esStaff, alumnoId);
  const { materias, error } = useMaterias(url, token);
  const [activa, setActiva] = useState(0);
  useEffect(() => setActiva(0), [url]);

  const materia = materias?.[activa];
  const clave = claveLocal(esStaff, user?.id, grupoId, materia);
  const mensaje = mensajeDeEstado({ esStaff, alumnoId, materias, error });

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1 className={styles.pageTitle}>Calculadora de calificación</h1>
        <p className={styles.subtitulo}>{SUBTITULO[esStaff ? 'staff' : 'alumno']}</p>
      </header>
      {esStaff && <SelectorAlumno alumnos={alumnos} valor={alumnoId} onCambiar={setAlumnoId} />}
      {error && <div className={styles.error} role="alert">{error}</div>}
      {mensaje && <p className={styles.vacioGrande}>{mensaje}</p>}
      {materias && <PestanasMaterias materias={materias} activa={activa} onElegir={setActiva} />}
      {materia && <CalculadoraMateria key={`${materia.coleccion.id}:${alumnoId}`} materia={materia} clave={clave} />}
    </div>
  );
}
