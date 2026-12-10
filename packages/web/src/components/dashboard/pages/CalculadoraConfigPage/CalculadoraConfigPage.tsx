import { useEffect, useId, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { useAuth } from '../../../../context/AuthContext';
import Icon from '../../atoms/Icon/Icon';
import DashButton from '../../atoms/DashButton/DashButton';
import { confirmar } from '../../../../utils/dialogos';
import styles from './CalculadoraConfigPage.module.css';

import { adaptarPlan, type RubroOrigen, type RubroPlan as Rubro, type TipoRubro as Tipo } from '../../../../utils/calculadoraPlan';

type TipoPlataforma = Exclude<Tipo, 'adicional'>;

interface Opcion {
  id: string;
  nombre: string;
  detalle?: string;
}

type Opciones = Record<TipoPlataforma, Opcion[]>;

const TIPOS: { valor: Tipo; label: string; ayuda: string; icono: string }[] = [
  { valor: 'competencias', label: 'Competencias', ayuda: 'De la plataforma: lo que vale hoy cada una.', icono: 'emoji_events' },
  { valor: 'actividades', label: 'Actividades', ayuda: 'De la plataforma: lo ganado sobre lo planeado.', icono: 'assignment' },
  { valor: 'adicional', label: 'Adicional', ayuda: 'Algo que la plataforma no tiene (p. ej. un examen de Canvas): el alumno lo estima en su escenario.', icono: 'edit_note' },
];

const nuevoId = () => Math.random().toString(36).slice(2, 10);
const redondear = (n: number) => Math.round(n * 100) / 100;
const sumar = (rubros: Rubro[]) => redondear(rubros.reduce((s, r) => s + (Number(r.peso) || 0), 0));
const conPuntos = (n: unknown) => (Number(n) > 0 ? `${n} pts` : undefined);

function problemaDeRubro(r: Rubro): string | null {
  if (!r.nombre.trim()) return 'Cada rubro necesita un nombre.';
  if (r.tipo !== 'adicional' && !(r.ids ?? []).length) return `«${r.nombre}»: elige al menos un elemento.`;
  if (r.tipo === 'adicional' && !(Number(r.escala) > 0)) return `«${r.nombre}»: la escala tiene que ser mayor que 0.`;
  return null;
}

/** Lo que el servidor rechazaría, dicho antes de enviar. `null` = vale. */
function problemaDelPlan(rubros: Rubro[]): string | null {
  const deRubro = rubros.map(problemaDeRubro).find((p) => p !== null);
  if (deRubro) return deRubro;
  const suma = sumar(rubros);
  return rubros.length > 0 && Math.abs(suma - 100) > 0.01 ? `Los pesos suman ${suma} %; tienen que sumar 100 %.` : null;
}

/* ------------------------------------------------------------------ */
/*  Datos                                                              */
/* ------------------------------------------------------------------ */

function mapearOpciones(o: { competencias: any[]; actividades: any[] }): Opciones {
  return {
    competencias: o.competencias.map((c) => ({ id: c.id, nombre: c.nombre, detalle: conPuntos(c.puntos) })),
    actividades: o.actividades.map((a) => ({ id: a.id, nombre: a.nombre, detalle: conPuntos(a.aprendizajePlaneado) })),
  };
}

const AVISO_GUARDADO = {
  conPlan: 'Plan guardado. Los alumnos ya lo ven en sus grupos.',
  vacio: 'Plan vacío: la calculadora no se muestra en los grupos.',
};

/** Carga y guarda el plan de la materia. */
function usePlanCalculadora(id: string, token: string) {
  const [coleccion, setColeccion] = useState<{ clave: string; nombre: string } | null>(null);
  const [rubros, setRubros] = useState<Rubro[]>([]);
  const [original, setOriginal] = useState('[]');
  const [opciones, setOpciones] = useState<Opciones>({ competencias: [], actividades: [] });
  const [cargando, setCargando] = useState(true);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');
  const headers = { 'x-session-token': token };

  function tomarPlan(lista: Rubro[]) {
    setRubros(lista);
    setOriginal(JSON.stringify(lista));
  }

  useEffect(() => {
    let vigente = true;
    fetch(`/api/admin/colecciones/${id}/calculadora`, { headers })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.message || 'No se pudo cargar');
        if (!vigente) return;
        setColeccion(json.coleccion);
        tomarPlan(json.plan.rubros);
        setOpciones(mapearOpciones(json.opciones));
      })
      .catch((e) => vigente && setError(e.message))
      .finally(() => vigente && setCargando(false));
    return () => { vigente = false; };
  }, [id, token]);

  async function guardar() {
    setGuardando(true);
    setError('');
    try {
      const res = await fetch(`/api/admin/colecciones/${id}/calculadora`, {
        method: 'PUT',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan: { rubros } }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.message || 'No se pudo guardar');
      tomarPlan(json.plan.rubros);
      setAviso(AVISO_GUARDADO[json.plan.rubros.length ? 'conPlan' : 'vacio']);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setGuardando(false);
    }
  }

  const hayCambios = JSON.stringify(rubros) !== original;
  return { coleccion, rubros, setRubros, opciones, cargando, guardando, error, aviso, setAviso, hayCambios, guardar };
}

interface PlanCopiable {
  coleccion: { id: string; clave: string; nombre: string };
  rubros: RubroOrigen[];
}

/** Los planes de las demás materias; se piden al abrir el panel, no antes. */
function usePlanesCopiables(id: string, token: string, abierto: boolean) {
  const [planes, setPlanes] = useState<PlanCopiable[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!abierto || planes) return;
    fetch(`/api/admin/colecciones/${id}/calculadora/copiables`, { headers: { 'x-session-token': token } })
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.message || 'No se pudieron leer los planes');
        setPlanes(j.planes ?? []);
      })
      .catch((e) => setError(e.message));
  }, [abierto, id, token, planes]);
  return { planes, error };
}

const nombreMateria = (c: PlanCopiable['coleccion']) => c.clave || c.nombre;

function avisoDeCopia(p: PlanCopiable, sinPareja: string[]): string {
  const base = `Plan copiado de ${nombreMateria(p.coleccion)}. Revísalo y guarda.`;
  if (sinPareja.length === 0) return base;
  return `${base} No se encontraron en esta materia (revisa esos rubros): ${sinPareja.join(', ')}.`;
}

/**
 * «Copiar de otra materia»: trae el plan de otra materia. Los rubros adicionales
 * pasan igual; las competencias y actividades se buscan aquí por nombre.
 */
function CopiarPlan({ id, token, opciones, hayRubros, onCopiar }: {
  id: string; token: string; opciones: Opciones; hayRubros: boolean;
  onCopiar: (rubros: Rubro[], aviso: string) => void;
}) {
  const [abierto, setAbierto] = useState(false);
  const [elegida, setElegida] = useState('');
  const { planes, error } = usePlanesCopiables(id, token, abierto);

  async function copiar() {
    const plan = planes?.find((p) => p.coleccion.id === elegida);
    if (!plan) return;
    if (hayRubros && !(await confirmar({
      titulo: `¿Reemplazar el plan con el de ${nombreMateria(plan.coleccion)}?`,
      texto: 'Los rubros actuales se reemplazan. No se guarda nada hasta que pulses «Guardar plan».',
      confirmar: 'Reemplazar',
    }))) return;
    const { rubros, sinPareja } = adaptarPlan(plan.rubros, opciones, nuevoId);
    onCopiar(rubros, avisoDeCopia(plan, sinPareja));
    setAbierto(false);
  }

  if (!abierto) {
    return (
      <div className={styles.copiar}>
        <DashButton variant="outline" onClick={() => setAbierto(true)}>
          <Icon name="content_copy" size="sm" /> Copiar de otra materia
        </DashButton>
      </div>
    );
  }
  return (
    <div className={`${styles.copiar} ${styles.copiarAbierto}`}>
      <EstadoPlanes planes={planes} error={error} />
      {!!planes?.length && <ElegirPlan planes={planes} elegida={elegida} onElegir={setElegida} onCopiar={copiar} />}
      <button type="button" className={styles.enlace} onClick={() => setAbierto(false)}>Cancelar</button>
    </div>
  );
}

function EstadoPlanes({ planes, error }: { planes: PlanCopiable[] | null; error: string }) {
  if (error) return <p className={styles.error} role="alert">{error}</p>;
  if (planes === null) return <p className={styles.vacio}>Buscando planes…</p>;
  if (planes.length === 0) return <p className={styles.vacio}>Ninguna otra materia tiene plan todavía.</p>;
  return null;
}

function ElegirPlan({ planes, elegida, onElegir, onCopiar }: {
  planes: PlanCopiable[]; elegida: string; onElegir: (id: string) => void; onCopiar: () => void;
}) {
  const campo = useId();
  return (
    <div className={styles.copiarFila}>
      <label className={styles.campo} htmlFor={campo}>
        <span>Materia de la que copiar</span>
        <select id={campo} className={styles.input} value={elegida} onChange={(e) => onElegir(e.target.value)}>
          <option value="">Elige una materia…</option>
          {planes.map((p) => (
            <option key={p.coleccion.id} value={p.coleccion.id}>{nombreMateria(p.coleccion)} · {p.rubros.length} rubros</option>
          ))}
        </select>
      </label>
      <DashButton onClick={onCopiar} disabled={!elegida}>Copiar</DashButton>
    </div>
  );
}

/** El botón de copiar y, tras copiar, el aviso de lo que no se encontró. */
function Copia({ id, token, opciones, rubros, onCopiar }: {
  id: string; token: string; opciones: Opciones; rubros: Rubro[]; onCopiar: (r: Rubro[]) => void;
}) {
  const [nota, setNota] = useState('');
  return (
    <>
      <CopiarPlan id={id} token={token} opciones={opciones} hayRubros={rubros.length > 0}
        onCopiar={(r, texto) => { onCopiar(r); setNota(texto); }} />
      {nota && <p className={styles.notaCopia} role="status"><Icon name="info" size="sm" /> {nota}</p>}
    </>
  );
}

/* ------------------------------------------------------------------ */
/*  Piezas del editor                                                  */
/* ------------------------------------------------------------------ */

function BotonesRubro({ nombre, primero, ultimo, onMover, onQuitar }: {
  nombre: string; primero: boolean; ultimo: boolean; onMover: (d: -1 | 1) => void; onQuitar: () => void;
}) {
  const n = nombre || 'rubro';
  return (
    <div className={styles.rubroAcciones}>
      <button type="button" className={styles.iconoBtn} onClick={() => onMover(-1)} disabled={primero} aria-label={`Subir «${n}»`}>
        <Icon name="arrow_upward" size="sm" />
      </button>
      <button type="button" className={styles.iconoBtn} onClick={() => onMover(1)} disabled={ultimo} aria-label={`Bajar «${n}»`}>
        <Icon name="arrow_downward" size="sm" />
      </button>
      <button type="button" className={`${styles.iconoBtn} ${styles.peligro}`} onClick={onQuitar} aria-label={`Quitar «${n}»`}>
        <Icon name="delete" size="sm" />
      </button>
    </div>
  );
}

function CamposAdicional({ rubro, set }: { rubro: Rubro; set: (p: Partial<Rubro>) => void }) {
  const id = useId();
  return (
    <div className={styles.rubroFila}>
      <label className={`${styles.campo} ${styles.campoPeso}`} htmlFor={`${id}-escala`}>
        <span>Se califica sobre</span>
        <input id={`${id}-escala`} className={styles.input} type="number" inputMode="decimal" min={1} max={1000}
          value={rubro.escala ?? 100} onChange={(e) => set({ escala: Number(e.target.value) })} />
      </label>
      <label className={styles.campo} htmlFor={`${id}-desc`}>
        <span>Indicación para el alumno <em>(opcional)</em></span>
        <input id={`${id}-desc`} className={styles.input} value={rubro.descripcion ?? ''} maxLength={200}
          placeholder="p. ej. Tu calificación del examen parcial en Canvas" onChange={(e) => set({ descripcion: e.target.value })} />
      </label>
    </div>
  );
}

function EleccionLista({ tipo, lista, elegidos, onElegir }: {
  tipo: TipoPlataforma; lista: Opcion[]; elegidos: string[]; onElegir: (ids: string[]) => void;
}) {
  const id = useId();
  const marcados = new Set(elegidos);
  const alternar = (opcionId: string) =>
    onElegir(lista.map((o) => o.id).filter((x) => (x === opcionId ? !marcados.has(x) : marcados.has(x))));
  return (
    <div className={styles.eleccion}>
      <div className={styles.eleccionCabecera}>
        <span id={id}>{marcados.size} de {lista.length} {tipo} elegidas</span>
        <span className={styles.eleccionAtajos}>
          <button type="button" className={styles.enlace} onClick={() => onElegir(lista.map((o) => o.id))}>Todas</button>
          <button type="button" className={styles.enlace} onClick={() => onElegir([])}>Ninguna</button>
        </span>
      </div>
      {lista.length === 0 ? (
        <p className={styles.vacio}>Esta materia todavía no tiene {tipo} en su catálogo.</p>
      ) : (
        <ul className={styles.opciones} aria-labelledby={id}>
          {lista.map((o) => (
            <li key={o.id}>
              <label className={styles.opcion}>
                <input type="checkbox" checked={marcados.has(o.id)} onChange={() => alternar(o.id)} />
                <span>{o.nombre}</span>
                {o.detalle && <span className={styles.opcionDetalle}>{o.detalle}</span>}
              </label>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function SelectorTipo({ valor, onCambiar }: { valor: Tipo; onCambiar: (t: Tipo) => void }) {
  const nombre = useId();
  return (
    <>
      <div role="radiogroup" aria-label="De dónde sale el valor" className={styles.tipos}>
        {TIPOS.map((t) => (
          <label key={t.valor} className={`${styles.tipo} ${valor === t.valor ? styles.tipoActivo : ''}`}>
            <input type="radio" name={nombre} checked={valor === t.valor} onChange={() => onCambiar(t.valor)} />
            <Icon name={t.icono} size="sm" />
            <span>{t.label}</span>
          </label>
        ))}
      </div>
      <p className={styles.ayudaTipo}>{TIPOS.find((t) => t.valor === valor)?.ayuda}</p>
    </>
  );
}

interface EditorRubroProps {
  rubro: Rubro;
  indice: number;
  total: number;
  opciones: Opciones;
  onCambiar: (r: Rubro) => void;
  onMover: (delta: -1 | 1) => void;
  onQuitar: () => void;
}

function EditorRubro({ rubro, indice, total, opciones, onCambiar, onMover, onQuitar }: EditorRubroProps) {
  const id = useId();
  const set = (patch: Partial<Rubro>) => onCambiar({ ...rubro, ...patch });
  const cambiarTipo = (tipo: Tipo) => set(tipo === 'adicional'
    ? { tipo, ids: undefined, escala: rubro.escala ?? 100 }
    : { tipo, ids: [], escala: undefined });

  return (
    <li className={styles.rubro}>
      <fieldset className={styles.rubroCampos}>
        <legend className={styles.srOnly}>Rubro {indice + 1}: {rubro.nombre || 'sin nombre'}</legend>
        <div className={styles.rubroFila}>
          <label className={styles.campo} htmlFor={`${id}-nombre`}>
            <span>Nombre del rubro</span>
            <input id={`${id}-nombre`} className={styles.input} value={rubro.nombre} maxLength={80}
              placeholder="p. ej. Competencias técnicas" onChange={(e) => set({ nombre: e.target.value })} />
          </label>
          <label className={`${styles.campo} ${styles.campoPeso}`} htmlFor={`${id}-peso`}>
            <span>Peso</span>
            <span className={styles.conSufijo}>
              <input id={`${id}-peso`} className={styles.input} type="number" inputMode="decimal" min={0} max={100} step={0.5}
                value={Number.isFinite(rubro.peso) ? rubro.peso : ''}
                onChange={(e) => set({ peso: e.target.value === '' ? 0 : Number(e.target.value) })} />
              <span aria-hidden="true">%</span>
            </span>
          </label>
          <BotonesRubro nombre={rubro.nombre} primero={indice === 0} ultimo={indice === total - 1} onMover={onMover} onQuitar={onQuitar} />
        </div>
        <SelectorTipo valor={rubro.tipo} onCambiar={cambiarTipo} />
        {rubro.tipo === 'adicional'
          ? <CamposAdicional rubro={rubro} set={set} />
          : <EleccionLista tipo={rubro.tipo} lista={opciones[rubro.tipo]} elegidos={rubro.ids ?? []} onElegir={(ids) => set({ ids })} />}
      </fieldset>
    </li>
  );
}

/* ------------------------------------------------------------------ */
/*  Suma y pie                                                         */
/* ------------------------------------------------------------------ */

function estadoDeSuma(rubros: Rubro[], suma: number): 'vacio' | 'ok' | 'pasa' | 'falta' {
  if (rubros.length === 0) return 'vacio';
  if (Math.abs(suma - 100) <= 0.01) return 'ok';
  return suma > 100 ? 'pasa' : 'falta';
}

const TEXTO_SUMA = {
  ok: () => ' · Listo',
  falta: (s: number) => ` · Faltan ${redondear(100 - s)} %`,
  pasa: (s: number) => ` · Sobran ${redondear(s - 100)} %`,
  vacio: () => ' · Sin rubros: la calculadora no se muestra',
};

function BarraSuma({ rubros }: { rubros: Rubro[] }) {
  const suma = sumar(rubros);
  const estado = estadoDeSuma(rubros, suma);
  return (
    <div className={`${styles.suma} ${styles[`suma_${estado}`]}`} aria-live="polite">
      <div className={styles.sumaTexto}>
        <strong>{suma} %</strong> de 100 %<span>{TEXTO_SUMA[estado](suma)}</span>
      </div>
      <div className={styles.sumaBarra} aria-hidden="true">
        <div className={styles.sumaLlena} style={{ width: `${Math.min(100, suma)}%` }} />
      </div>
    </div>
  );
}

function textoDelPie(p: { problema: string | null; hayCambios: boolean; aviso: string }): { icono: string; texto: string } {
  if (p.hayCambios && p.problema) return { icono: 'error_outline', texto: p.problema };
  if (p.hayCambios) return { icono: 'edit', texto: 'Hay cambios sin guardar' };
  return { icono: 'check_circle', texto: p.aviso || 'Sin cambios' };
}

/* ------------------------------------------------------------------ */
/*  Página                                                             */
/* ------------------------------------------------------------------ */

interface EditorProps {
  plan: ReturnType<typeof usePlanCalculadora>;
  problema: string | null;
  pie: { icono: string; texto: string };
  onCambiar: (i: number, r: Rubro) => void;
  onMover: (i: number, d: -1 | 1) => void;
  onQuitar: (i: number) => void;
  onAgregar: () => void;
}

function Editor({ plan, problema, pie, onCambiar, onMover, onQuitar, onAgregar }: EditorProps) {
  const { rubros } = plan;
  return (
    <>
          <BarraSuma rubros={rubros} />
          <ol className={styles.rubros}>
            {rubros.map((r, i) => (
              <EditorRubro key={r.id} rubro={r} indice={i} total={rubros.length} opciones={plan.opciones}
                onCambiar={(x) => onCambiar(i, x)} onMover={(d) => onMover(i, d)} onQuitar={() => onQuitar(i)} />
            ))}
          </ol>
          <DashButton variant="outline" onClick={onAgregar}>
            <Icon name="add" size="sm" /> Agregar rubro
          </DashButton>
          <div className={styles.pie}>
            <p className={styles.pieEstado} aria-live="polite"><Icon name={pie.icono} size="sm" /> {pie.texto}</p>
            <DashButton onClick={plan.guardar} disabled={!plan.hayCambios || !!problema || plan.guardando}>
              {plan.guardando ? 'Guardando…' : 'Guardar plan'}
            </DashButton>
          </div>
        </>
  );
}

/**
 * Plan de la calculadora de calificación de una materia (Contenidos → materia
 * → Calculadora). Vale para todos los grupos que la tienen. Rubros que suman
 * 100 %: de competencias o actividades elegidas, o adicionales que el alumno
 * estima (lo que la plataforma no tiene, como Canvas).
 */
export default function CalculadoraConfigPage() {
  const { id = '' } = useParams<{ id: string }>();
  const { sessionToken } = useAuth();
  const plan = usePlanCalculadora(id, sessionToken ?? '');
  const { rubros, setRubros } = plan;
  const problema = useMemo(() => problemaDelPlan(rubros), [rubros]);
  const pie = textoDelPie({ problema, hayCambios: plan.hayCambios, aviso: plan.aviso });

  function cambiar(i: number, r: Rubro) {
    setRubros((prev) => prev.map((x, j) => (j === i ? r : x)));
    plan.setAviso('');
  }

  function mover(i: number, delta: -1 | 1) {
    setRubros((prev) => {
      const next = [...prev];
      [next[i], next[i + delta]] = [next[i + delta], next[i]];
      return next;
    });
  }

  async function quitar(i: number) {
    const r = rubros[i];
    if (!(await confirmar({ titulo: `¿Quitar «${r.nombre || 'rubro'}»?`, texto: 'Se quita del plan al guardar.', confirmar: 'Quitar', peligro: true }))) return;
    setRubros((prev) => prev.filter((_, j) => j !== i));
  }

  function agregar() {
    const falta = Math.max(0, redondear(100 - sumar(rubros)));
    setRubros((prev) => [...prev, { id: nuevoId(), nombre: '', peso: falta, tipo: 'adicional', escala: 100 }]);
  }

  const titulo = plan.coleccion ? ` — ${plan.coleccion.clave || plan.coleccion.nombre}` : '';

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <Link to={`/admin/contenidos/${id}`} className={styles.volver}>
          <Icon name="arrow_back" size="sm" />
          <span>Materia</span>
        </Link>
        <h1 className={styles.pageTitle}>Calculadora de calificación{titulo}</h1>
        <p className={styles.subtitulo}>
          Arma el plan con el que tus alumnos estiman su calificación final. Vale para todos los grupos de esta
          materia. Incluye lo que no está en la plataforma (Canvas, exámenes…) como rubro <strong>adicional</strong>:
          el alumno lo estima en su escenario.
        </p>
      </header>

      {plan.cargando && <p>Cargando…</p>}
      {plan.error && <div className={styles.error} role="alert">{plan.error}</div>}

      {!plan.cargando && <Copia id={id} token={sessionToken ?? ''} opciones={plan.opciones} rubros={rubros} onCopiar={setRubros} />}
      {!plan.cargando && <Editor plan={plan} problema={problema} pie={pie} onCambiar={cambiar} onMover={mover} onQuitar={quitar} onAgregar={agregar} />}
    </div>
  );
}
