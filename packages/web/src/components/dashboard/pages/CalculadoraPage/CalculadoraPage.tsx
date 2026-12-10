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
/*  Elementos de un rubro (cuadrícula compacta)                        */
/* ------------------------------------------------------------------ */

function textoReal(c: ItemCompetencia): string {
  if (c.penalizacion) return PENALIZACION_LABEL;
  return c.valor === null ? 'Sin evaluar (cuenta 0)' : etiquetaNivel(c.valor);
}

function SelectorNivel({ id, valor, vacio, onCambiar }: { id: string; valor: string; vacio: string; onCambiar: (v: number | null) => void }) {
  return (
    <select id={id} className={styles.control} value={valor} onChange={(e) => onCambiar(leerNumero(e.target.value))}>
      <option value="">{vacio}</option>
      {NIVELES.map((n) => <option key={n.value} value={n.value}>{n.label}</option>)}
    </select>
  );
}

function Competencia({ c, escenario, onCambiar }: { c: ItemCompetencia; escenario: Escenario; onCambiar: (v: number | null) => void }) {
  const id = useId();
  const valor = c.id in escenario.competencias ? String(escenario.competencias[c.id]) : '';
  return (
    <li className={styles.elemento}>
      <label htmlFor={id} className={styles.elementoNombre}>{c.nombre}</label>
      <span className={styles.elementoReal}>Real: {textoReal(c)}</span>
      <SelectorNivel id={id} valor={valor} vacio="Igual que lo real" onCambiar={onCambiar} />
    </li>
  );
}

function Actividad({ a, escenario, onCambiar }: { a: ItemActividad; escenario: Escenario; onCambiar: (v: number | null) => void }) {
  const id = useId();
  const pctReal = a.planeado > 0 ? Math.round((a.ganado / a.planeado) * 100) : 0;
  return (
    <li className={styles.elemento}>
      <label htmlFor={id} className={styles.elementoNombre}>{a.nombre}</label>
      <span className={styles.elementoReal}>Real: {num(a.ganado)} / {num(a.planeado)} pts ({pctReal} %)</span>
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

function Adicional({ r, real, esc, onReal, onEsc }: {
  r: RubroResuelto; real: number | undefined; esc: number | undefined;
  onReal: (v: number | null) => void; onEsc: (v: number | null) => void;
}) {
  const id = useId();
  const escala = r.escala ?? 100;
  const campo = (sufijo: string, etiqueta: string, valor: number | undefined, placeholder: string, on: (v: number | null) => void) => (
    <label className={styles.adicionalCampo} htmlFor={`${id}-${sufijo}`}>
      <span>{etiqueta} <span className={styles.escala}>(sobre {num(escala)})</span></span>
      <input id={`${id}-${sufijo}`} className={styles.control} type="number" inputMode="decimal" min={0} max={escala}
        placeholder={placeholder} value={valor ?? ''} onChange={(e) => on(leerNumero(e.target.value))} />
    </label>
  );
  return (
    <div className={styles.adicional}>
      {r.descripcion && <p className={styles.elementoReal}>{r.descripcion}</p>}
      <div className={styles.adicionalCampos}>
        {campo('r', 'Real', real, 'Escríbelo', onReal)}
        {campo('e', 'Mi escenario', esc, real !== undefined ? `${real} (real)` : '—', onEsc)}
      </div>
    </div>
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
        <option value="real">Igual que lo real</option>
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

function ElementosRubro({ rubro, captura, cambiar }: { rubro: RubroResuelto; captura: Captura; cambiar: Cambiar }) {
  const setEsc = (campo: keyof Escenario, clave: string) => (v: number | null) =>
    cambiar((c) => ({ ...c, escenario: { ...c.escenario, [campo]: poner(c.escenario[campo], clave, v) } }));
  const todas = (v: number | null) => cambiar((c) => ({
    ...c,
    escenario: { ...c.escenario, competencias: (rubro.competencias ?? []).reduce((m, x) => poner(m, x.id, v), c.escenario.competencias) },
  }));
  if (rubro.tipo === 'adicional') {
    return (
      <Adicional r={rubro} real={captura.reales[rubro.id]} esc={captura.escenario.adicionales[rubro.id]}
        onReal={(v) => cambiar((c) => ({ ...c, reales: poner(c.reales, rubro.id, v) }))} onEsc={setEsc('adicionales', rubro.id)} />
    );
  }
  if (!(rubro.competencias?.length || rubro.actividades?.length)) {
    return <p className={styles.vacio}>Este grupo no tiene ninguno de los elementos de este rubro.</p>;
  }
  return (
    <>
      <TodasEn rubro={rubro} onTodas={todas} />
      <ul className={styles.elementos}>
        {rubro.competencias?.map((c) => <Competencia key={c.id} c={c} escenario={captura.escenario} onCambiar={setEsc('competencias', c.id)} />)}
        {rubro.actividades?.map((a) => <Actividad key={a.id} a={a} escenario={captura.escenario} onCambiar={setEsc('actividades', a.id)} />)}
      </ul>
    </>
  );
}

/* ------------------------------------------------------------------ */
/*  Rubro plegable                                                     */
/* ------------------------------------------------------------------ */

interface Cifra { score: number; aporte: number; penalizaciones?: number }

/** Barra de un rubro: lo real relleno y el escenario como contorno encima. */
function Barra({ peso, real, esc }: { peso: number; real: number; esc: number }) {
  const pct = (v: number) => `${peso > 0 ? Math.min(100, (v / peso) * 100) : 0}%`;
  return (
    <span className={styles.barra} aria-hidden="true">
      <span className={styles.barraEsc} style={{ width: pct(esc) }} />
      <span className={styles.barraReal} style={{ width: pct(real) }} />
    </span>
  );
}

function Rubro({ rubro, real, esc, abierto, onAlternar, children }: {
  rubro: RubroResuelto; real: Cifra; esc: Cifra; abierto: boolean; onAlternar: () => void; children: React.ReactNode;
}) {
  const cuerpo = `rubro-cuerpo-${rubro.id}`;
  return (
    <section className={styles.rubro} id={`rubro-${rubro.id}`}>
      <h3 className={styles.rubroTitulo}>
        <button type="button" className={styles.rubroBoton} aria-expanded={abierto} aria-controls={cuerpo} onClick={onAlternar}>
          <Icon name={abierto ? 'expand_less' : 'expand_more'} size="sm" />
          <span className={styles.rubroNombre}>{rubro.nombre}</span>
          <span className={styles.peso}>{num(rubro.peso)} %</span>
          <Barra peso={rubro.peso} real={real.aporte} esc={esc.aporte} />
          <span className={styles.rubroPts}>
            {num(real.aporte)} → <strong>{num(esc.aporte)}</strong> / {num(rubro.peso)} pts
          </span>
          <Diferencia antes={real.aporte} despues={esc.aporte} />
        </button>
      </h3>
      <div id={cuerpo} className={styles.rubroCuerpo} hidden={!abierto}>
        {(real.penalizaciones ?? 0) > 0 && (
          <p className={styles.nota}><Icon name="warning" size="sm" /> Tiene {real.penalizaciones} sanción(es): −30 % al rubro cada una.</p>
        )}
        {children}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/*  Banda fija: resultados + mapa                                      */
/* ------------------------------------------------------------------ */

function Mapa({ rubros, real, esc, onIr }: {
  rubros: RubroResuelto[]; real: Cifra[]; esc: Cifra[]; onIr: (id: string) => void;
}) {
  return (
    <ol className={styles.mapa} aria-label="Mapa de la calificación: cada rubro ocupa su peso">
      {rubros.map((r, i) => (
        <li key={r.id} style={{ flexGrow: r.peso }} className={styles.mapaRubro}>
          <button type="button" className={styles.mapaBoton} onClick={() => onIr(r.id)}
            aria-label={`${r.nombre}: real ${num(real[i].aporte)}, escenario ${num(esc[i].aporte)} de ${num(r.peso)} puntos. Ir al rubro.`}>
            <Barra peso={r.peso} real={real[i].aporte} esc={esc[i].aporte} />
            <span className={styles.mapaNombre} aria-hidden="true">{r.nombre}</span>
            <span className={styles.mapaPts} aria-hidden="true">{num(esc[i].aporte)}/{num(r.peso)}</span>
          </button>
        </li>
      ))}
    </ol>
  );
}

function Resultados({ real, esc, hayEscenario, onReset }: { real: number; esc: number; hayEscenario: boolean; onReset: () => void }) {
  return (
    <div className={styles.resultados}>
      <div className={styles.resultado}>
        <span className={styles.resultadoTitulo}><Icon name="fact_check" size="sm" /> Real hoy</span>
        <span className={styles.final}>{num(real)}</span>
      </div>
      <div className={`${styles.resultado} ${styles.resultadoEscenario}`}>
        <span className={styles.resultadoTitulo}><Icon name="auto_graph" size="sm" /> Mi escenario</span>
        <span className={styles.final} aria-live="polite" aria-atomic="true">
          {num(esc)} <span className={styles.finalDif}><Diferencia antes={real} despues={esc} /></span>
        </span>
      </div>
      {hayEscenario && (
        <button type="button" className={styles.reset} onClick={onReset} aria-label="Volver a lo real" title="Volver a lo real">
          <Icon name="restart_alt" size="sm" /> <span className={styles.resetTexto}>Volver a lo real</span>
        </button>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Materia                                                            */
/* ------------------------------------------------------------------ */

/** Rubros abiertos: al empezar, solo los adicionales a los que les falta su valor real. */
function useAbiertos(rubros: RubroResuelto[], reales: Record<string, number>) {
  const [abiertos, setAbiertos] = useState<Set<string>>(
    () => new Set(rubros.filter((r) => r.tipo === 'adicional' && !(r.id in reales)).map((r) => r.id)),
  );
  const alternar = (id: string) => setAbiertos((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  function ir(id: string) {
    setAbiertos((prev) => new Set(prev).add(id));
    requestAnimationFrame(() => {
      const boton = document.querySelector<HTMLButtonElement>(`#rubro-${CSS.escape(id)} button`);
      boton?.scrollIntoView({ block: 'start' });
      boton?.focus({ preventScroll: true });
    });
  }
  return { abiertos, alternar, ir };
}

function CalculadoraMateria({ materia, clave }: { materia: Materia; clave: string | null }) {
  const [captura, setCaptura] = useState<Captura>(() => leerCaptura(clave));
  useEffect(() => setCaptura(leerCaptura(clave)), [clave]);
  const { abiertos, alternar, ir } = useAbiertos(materia.rubros, captura.reales);

  const cambiar: Cambiar = (f) => setCaptura((prev) => {
    const next = f(prev);
    guardarCaptura(clave, next);
    return next;
  });

  const real = useMemo(() => calcularPlan(materia.rubros, captura.reales), [materia, captura.reales]);
  const esc = useMemo(
    () => calcularPlan(aplicarEscenario(materia.rubros, captura.escenario), { ...captura.reales, ...captura.escenario.adicionales }),
    [materia, captura],
  );
  const hayEscenario = Object.values(captura.escenario).some((m) => Object.keys(m).length > 0);
  const faltanAdicionales = materia.rubros.filter((r) => r.tipo === 'adicional' && !(r.id in captura.reales));

  return (
    <>
      <div className={styles.banda}>
        <Resultados real={real.final} esc={esc.final} hayEscenario={hayEscenario}
          onReset={() => cambiar((c) => ({ ...c, escenario: escenarioVacio() }))} />
        <Mapa rubros={materia.rubros} real={real.rubros} esc={esc.rubros} onIr={ir} />
        <p className={styles.leyenda} aria-hidden="true">
          <span className={styles.leyendaReal} /> Real <span className={styles.leyendaEsc} /> Mi escenario · Lo pendiente cuenta 0
        </p>
      </div>

      {faltanAdicionales.length > 0 && (
        <p className={styles.pendiente} role="note">
          <Icon name="edit_note" size="sm" /> Escribe tu valor real de: {faltanAdicionales.map((r) => r.nombre).join(', ')}. Mientras tanto cuenta 0.
        </p>
      )}

      {materia.rubros.map((r, i) => (
        <Rubro key={r.id} rubro={r} real={real.rubros[i]} esc={esc.rubros[i]} abierto={abiertos.has(r.id)} onAlternar={() => alternar(r.id)}>
          <ElementosRubro rubro={r} captura={captura} cambiar={cambiar} />
        </Rubro>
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
