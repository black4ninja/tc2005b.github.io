import { useEffect, useId, useMemo, useState } from 'react';
import { useLocation, useParams } from 'react-router';
import { useAuth } from '../../../../context/AuthContext';
import Icon from '../../atoms/Icon/Icon';
import {
  aplicarEscenario, calcularPlan, escenarioVacio, necesarioParaMeta, pesoPendiente,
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
  /** La calificación a la que quiere llegar. */
  meta: number;
}

const META_INICIAL = 70;
const capturaVacia = (): Captura => ({ reales: {}, escenario: escenarioVacio(), meta: META_INICIAL });

function leerCaptura(clave: string | null): Captura {
  if (!clave) return capturaVacia();
  try {
    const guardada = JSON.parse(localStorage.getItem(clave) ?? 'null');
    if (!guardada?.escenario) return capturaVacia();
    return { reales: guardada.reales ?? {}, escenario: { ...escenarioVacio(), ...guardada.escenario }, meta: guardada.meta ?? META_INICIAL };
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
/*  Detalle: una por una                                               */
/* ------------------------------------------------------------------ */

function textoReal(c: ItemCompetencia): string {
  if (c.penalizacion) return PENALIZACION_LABEL;
  return c.valor === null ? 'Sin evaluar' : etiquetaNivel(c.valor);
}

function Competencia({ c, escenario, onCambiar }: { c: ItemCompetencia; escenario: Escenario; onCambiar: (v: number | null) => void }) {
  const id = useId();
  const valor = c.id in escenario.competencias ? String(escenario.competencias[c.id]) : '';
  return (
    <li className={styles.elemento}>
      <label htmlFor={id} className={styles.elementoNombre}>{c.nombre}</label>
      <select id={id} className={styles.control} value={valor} onChange={(e) => onCambiar(leerNumero(e.target.value))}>
        <option value="">{textoReal(c)} (real)</option>
        {NIVELES.map((n) => <option key={n.value} value={n.value}>{n.label}</option>)}
      </select>
    </li>
  );
}

function Actividad({ a, escenario, onCambiar }: { a: ItemActividad; escenario: Escenario; onCambiar: (v: number | null) => void }) {
  const id = useId();
  const pctReal = a.planeado > 0 ? Math.round((a.ganado / a.planeado) * 100) : 0;
  return (
    <li className={styles.elemento}>
      <label htmlFor={id} className={styles.elementoNombre}>{a.nombre}</label>
      <span className={styles.conSufijo}>
        <input id={id} className={styles.control} type="number" inputMode="decimal" min={0} max={100} step={5}
          placeholder={`${pctReal} (real)`}
          value={a.id in escenario.actividades ? escenario.actividades[a.id] : ''}
          onChange={(e) => onCambiar(leerNumero(e.target.value))} />
        <span aria-hidden="true">%</span>
      </span>
    </li>
  );
}

/** «Poner todas en…»: mueve de un golpe todas las competencias del rubro en el escenario. */
function TodasEn({ rubro, onTodas }: { rubro: RubroResuelto; onTodas: (v: number | null) => void }) {
  const id = useId();
  if ((rubro.competencias?.length ?? 0) < 2) return null;
  return (
    <div className={styles.todas}>
      <label htmlFor={id}>Poner todas en</label>
      <select id={id} className={styles.control} value="" onChange={(e) => onTodas(e.target.value === 'real' ? null : Number(e.target.value))}>
        <option value="" disabled>Elige un nivel…</option>
        <option value="real">Como en lo real</option>
        {NIVELES.map((n) => <option key={n.value} value={n.value}>{n.label}</option>)}
      </select>
    </div>
  );
}

function poner<T extends Record<string, number>>(mapa: T, clave: string, v: number | null): T {
  const next = { ...mapa } as Record<string, number>;
  if (v === null || !Number.isFinite(v)) delete next[clave];
  else next[clave] = v;
  return next as T;
}

type Cambiar = (f: (c: Captura) => Captura) => void;

/** Cambiar un elemento suelta el deslizador del rubro: manda el detalle. */
function conElemento(c: Captura, rubroId: string, campo: 'competencias' | 'actividades', cambios: Record<string, number>): Captura {
  return { ...c, escenario: { ...c.escenario, [campo]: cambios, rubros: poner(c.escenario.rubros, rubroId, null) } };
}

function Detalle({ rubro, captura, cambiar }: { rubro: RubroResuelto; captura: Captura; cambiar: Cambiar }) {
  const items = (rubro.competencias?.length ?? 0) + (rubro.actividades?.length ?? 0);
  if (items === 0) return <p className={styles.vacio}>Este grupo no tiene ninguno de sus elementos.</p>;
  const setItem = (campo: 'competencias' | 'actividades', clave: string) => (v: number | null) =>
    cambiar((c) => conElemento(c, rubro.id, campo, poner(c.escenario[campo], clave, v)));
  const todas = (v: number | null) => cambiar((c) => conElemento(c, rubro.id, 'competencias',
    (rubro.competencias ?? []).reduce((m, x) => poner(m, x.id, v), c.escenario.competencias)));
  return (
    <details className={styles.detalle}>
      <summary>Ajustar una por una ({items})</summary>
      <TodasEn rubro={rubro} onTodas={todas} />
      <ul className={styles.elementos}>
        {rubro.competencias?.map((c) => <Competencia key={c.id} c={c} escenario={captura.escenario} onCambiar={setItem('competencias', c.id)} />)}
        {rubro.actividades?.map((a) => <Actividad key={a.id} a={a} escenario={captura.escenario} onCambiar={setItem('actividades', a.id)} />)}
      </ul>
    </details>
  );
}

/* ------------------------------------------------------------------ */
/*  Una línea por rubro                                                */
/* ------------------------------------------------------------------ */

/** Un color por rubro (solo decorativo: el nombre siempre va escrito). */
const COLORES = ['#4f7cff', '#14b8a6', '#a855f7', '#eab308', '#f97316', '#ec4899', '#22c55e', '#06b6d4', '#f43f5e', '#84cc16'];
const colorDe = (i: number) => COLORES[i % COLORES.length];

interface Cifra { score: number; aporte: number; penalizaciones?: number }

/** «Llevo __ / 100»: el valor real de un adicional, que escribe el alumno. */
function CampoLlevo({ r, valor, onCambiar }: { r: RubroResuelto; valor: number | undefined; onCambiar: (v: number | null) => void }) {
  const id = useId();
  const escala = r.escala ?? 100;
  return (
    <label className={styles.llevo} htmlFor={id}>
      <span>{r.descripcion || 'Llevo'}</span>
      <input id={id} className={styles.llevoInput} type="number" inputMode="decimal" min={0} max={escala}
        placeholder="—" value={valor ?? ''} onChange={(e) => onCambiar(leerNumero(e.target.value))} />
      <span>/ {num(escala)}</span>
    </label>
  );
}

function Deslizador({ rubro, esc, onCambiar }: { rubro: RubroResuelto; esc: Cifra; onCambiar: (v: number) => void }) {
  const id = useId();
  const v = Math.round(esc.score);
  return (
    <div className={styles.deslizador}>
      <label htmlFor={id}>¿Y si sacas…?</label>
      <input id={id} type="range" min={0} max={100} step={5} value={v}
        aria-valuetext={`${v} % del rubro: ${num(esc.aporte)} de ${num(rubro.peso)} puntos`}
        onChange={(e) => onCambiar(Number(e.target.value))} />
      <output htmlFor={id} className={styles.deslizadorValor}>{v} %</output>
    </div>
  );
}

function LineaRubro({ rubro, color, real, esc, captura, cambiar }: {
  rubro: RubroResuelto; color: string; real: Cifra; esc: Cifra; captura: Captura; cambiar: Cambiar;
}) {
  const setRubro = (v: number) => cambiar((c) => ({ ...c, escenario: { ...c.escenario, rubros: poner(c.escenario.rubros, rubro.id, v) } }));
  return (
    <li className={styles.linea} style={{ '--c': color } as React.CSSProperties}>
      <div className={styles.lineaCabeza}>
        <span className={styles.lineaNombre}>{rubro.nombre}</span>
        <span className={styles.peso}>{num(rubro.peso)} %</span>
        <span className={styles.lineaPts}>
          {num(real.aporte)} → <strong>{num(esc.aporte)}</strong> <span className={styles.de}>/ {num(rubro.peso)} pts</span>
        </span>
      </div>
      {(real.penalizaciones ?? 0) > 0 && (
        <p className={styles.nota}><Icon name="warning" size="sm" /> {real.penalizaciones} sanción(es): −30 % al rubro cada una.</p>
      )}
      <div className={styles.lineaControles}>
        {rubro.tipo === 'adicional' && (
          <CampoLlevo r={rubro} valor={captura.reales[rubro.id]}
            onCambiar={(v) => cambiar((c) => ({ ...c, reales: poner(c.reales, rubro.id, v) }))} />
        )}
        <Deslizador rubro={rubro} esc={esc} onCambiar={setRubro} />
      </div>
      {rubro.tipo !== 'adicional' && <Detalle rubro={rubro} captura={captura} cambiar={cambiar} />}
    </li>
  );
}

/** La barra del plan: un tramo de color por rubro (ancho = peso); relleno = lo real, claro = el escenario. */
function BarraPlan({ rubros, real, esc }: { rubros: RubroResuelto[]; real: Cifra[]; esc: Cifra[] }) {
  return (
    <div className={styles.plan} aria-hidden="true">
      {rubros.map((r, i) => (
        <span key={r.id} className={styles.tramo} style={{ flexGrow: r.peso, '--c': colorDe(i) } as React.CSSProperties}>
          <span className={styles.tramoEsc} style={{ width: `${esc[i].score}%` }} />
          <span className={styles.tramoReal} style={{ width: `${real[i].score}%` }} />
        </span>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Tarjetas grandes                                                   */
/* ------------------------------------------------------------------ */

function Tarjeta({ tono, titulo, children }: { tono: string; titulo: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className={`${styles.tarjeta} ${styles[tono]}`}>
      <h2 className={styles.tarjetaTitulo}>{titulo}</h2>
      {children}
    </section>
  );
}

const METAS = [60, 70, 80, 90, 100];

function TextoMeta({ real, pendiente, meta }: { real: number; pendiente: number; meta: number }) {
  const n = necesarioParaMeta(real, pendiente, meta);
  if (n.tipo === 'logrado') return <><span className={styles.grande}>¡Listo!</span><span className={styles.tarjetaNota}>Con lo real ya llegas a {meta}.</span></>;
  if (n.tipo === 'imposible') return <><span className={styles.grande}>No alcanza</span><span className={styles.tarjetaNota}>Lo máximo posible hoy es {num(n.maximo)}.</span></>;
  return <><span className={styles.grande}>{n.pct} %</span><span className={styles.tarjetaNota}>de promedio en lo pendiente ({num(pendiente)} pts)</span></>;
}

function Tarjetas({ real, esc, pendiente, captura, cambiar }: {
  real: number; esc: number; pendiente: number; captura: Captura; cambiar: Cambiar;
}) {
  const idMeta = useId();
  const hayEscenario = Object.values(captura.escenario).some((m) => Object.keys(m).length > 0);
  return (
    <aside className={styles.tarjetas} aria-label="Resultados">
      <Tarjeta tono="tonoReal" titulo="Real hoy">
        <span className={styles.grande}>{num(real)}</span>
        <span className={styles.tarjetaNota}>{num(100 - pendiente)} % del curso ya tiene calificación</span>
      </Tarjeta>
      <Tarjeta tono="tonoEscenario" titulo="Mi escenario">
        <span className={styles.grande} aria-live="polite" aria-atomic="true">
          {num(esc)} <span className={styles.dif}><Diferencia antes={real} despues={esc} /></span>
        </span>
        {hayEscenario ? (
          <button type="button" className={styles.reset} aria-label="Volver a lo real" title="Volver a lo real"
            onClick={() => cambiar((c) => ({ ...c, escenario: escenarioVacio() }))}>
            <Icon name="restart_alt" size="sm" /> <span className={styles.resetTexto}>Volver a lo real</span>
          </button>
        ) : <span className={styles.tarjetaNota}>Mueve los deslizadores para probar</span>}
      </Tarjeta>
      <Tarjeta tono="tonoMeta" titulo={<>
        <label htmlFor={idMeta}>Para llegar a</label>{' '}
        <select id={idMeta} className={styles.meta} value={captura.meta} onChange={(e) => cambiar((c) => ({ ...c, meta: Number(e.target.value) }))}>
          {METAS.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
      </>}>
        <TextoMeta real={real} pendiente={pendiente} meta={captura.meta} />
      </Tarjeta>
    </aside>
  );
}

/* ------------------------------------------------------------------ */
/*  Materia                                                            */
/* ------------------------------------------------------------------ */

function CalculadoraMateria({ materia, clave }: { materia: Materia; clave: string | null }) {
  const [captura, setCaptura] = useState<Captura>(() => leerCaptura(clave));
  useEffect(() => setCaptura(leerCaptura(clave)), [clave]);

  const cambiar: Cambiar = (f) => setCaptura((prev) => {
    const next = f(prev);
    guardarCaptura(clave, next);
    return next;
  });

  const real = useMemo(() => calcularPlan(materia.rubros, captura.reales), [materia, captura.reales]);
  const esc = useMemo(
    () => calcularPlan(aplicarEscenario(materia.rubros, captura.escenario), { ...captura.reales, ...captura.escenario.adicionales }, captura.escenario.rubros),
    [materia, captura],
  );
  const pendiente = useMemo(() => pesoPendiente(materia.rubros, captura.reales), [materia, captura.reales]);

  return (
    <div className={styles.layout}>
      <Tarjetas real={real.final} esc={esc.final} pendiente={pendiente} captura={captura} cambiar={cambiar} />
      <div className={styles.principal}>
        <BarraPlan rubros={materia.rubros} real={real.rubros} esc={esc.rubros} />
        <p className={styles.leyenda}>
          <span className={styles.muestraReal} aria-hidden="true" /> Real
          <span className={styles.muestraEsc} aria-hidden="true" /> Mi escenario · Lo pendiente cuenta 0
        </p>
        <ol className={styles.lineas}>
          {materia.rubros.map((r, i) => (
            <LineaRubro key={r.id} rubro={r} color={colorDe(i)} real={real.rubros[i]} esc={esc.rubros[i]} captura={captura} cambiar={cambiar} />
          ))}
        </ol>
      </div>
    </div>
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
