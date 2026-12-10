import { useEffect, useId, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { useAuth } from '../../../../context/AuthContext';
import Icon from '../../atoms/Icon/Icon';
import DashButton from '../../atoms/DashButton/DashButton';
import { confirmar } from '../../../../utils/dialogos';
import styles from './CalculadoraConfigPage.module.css';

type Tipo = 'competencias' | 'actividades' | 'adicional';

interface Rubro {
  id: string;
  nombre: string;
  peso: number;
  tipo: Tipo;
  descripcion?: string;
  ids?: string[];
  escala?: number;
}

interface Opcion {
  id: string;
  nombre: string;
  detalle?: string;
}

const TIPOS: { valor: Tipo; label: string; ayuda: string; icono: string }[] = [
  { valor: 'competencias', label: 'Competencias', ayuda: 'De la plataforma: lo que vale hoy cada una.', icono: 'emoji_events' },
  { valor: 'actividades', label: 'Actividades', ayuda: 'De la plataforma: lo ganado sobre lo planeado.', icono: 'assignment' },
  { valor: 'adicional', label: 'Adicional', ayuda: 'Algo que la plataforma no tiene (p. ej. un examen de Canvas): lo escribe el alumno.', icono: 'edit_note' },
];

const nuevoId = () => Math.random().toString(36).slice(2, 10);
const sumar = (rubros: Rubro[]) => Math.round(rubros.reduce((s, r) => s + (Number(r.peso) || 0), 0) * 100) / 100;

/** Lo que el servidor rechazaría, dicho antes de enviar. `null` = vale. */
function problemaDelPlan(rubros: Rubro[]): string | null {
  for (const r of rubros) {
    if (!r.nombre.trim()) return 'Cada rubro necesita un nombre.';
    if (r.tipo !== 'adicional' && !(r.ids ?? []).length) return `«${r.nombre}»: elige al menos un elemento.`;
    if (r.tipo === 'adicional' && !(Number(r.escala) > 0)) return `«${r.nombre}»: la escala tiene que ser mayor que 0.`;
  }
  const suma = sumar(rubros);
  if (rubros.length > 0 && Math.abs(suma - 100) > 0.01) return `Los pesos suman ${suma} %; tienen que sumar 100 %.`;
  return null;
}

/* ------------------------------------------------------------------ */

interface EditorRubroProps {
  rubro: Rubro;
  indice: number;
  total: number;
  opciones: Record<'competencias' | 'actividades', Opcion[]>;
  onCambiar: (r: Rubro) => void;
  onMover: (delta: -1 | 1) => void;
  onQuitar: () => void;
}

function EditorRubro({ rubro, indice, total, opciones, onCambiar, onMover, onQuitar }: EditorRubroProps) {
  const id = useId();
  const lista = rubro.tipo === 'adicional' ? [] : opciones[rubro.tipo];
  const elegidos = new Set(rubro.ids ?? []);
  const set = (patch: Partial<Rubro>) => onCambiar({ ...rubro, ...patch });

  function cambiarTipo(tipo: Tipo) {
    set({ tipo, ids: tipo === 'adicional' ? undefined : [], escala: tipo === 'adicional' ? rubro.escala ?? 100 : undefined });
  }

  function alternar(opcionId: string) {
    const next = new Set(elegidos);
    if (next.has(opcionId)) next.delete(opcionId);
    else next.add(opcionId);
    set({ ids: lista.map((o) => o.id).filter((x) => next.has(x)) });
  }

  return (
    <li className={styles.rubro}>
      <fieldset className={styles.rubroCampos}>
        <legend className={styles.srOnly}>Rubro {indice + 1}: {rubro.nombre || 'sin nombre'}</legend>
        <div className={styles.rubroFila}>
          <label className={styles.campo} htmlFor={`${id}-nombre`}>
            <span>Nombre del rubro</span>
            <input
              id={`${id}-nombre`}
              className={styles.input}
              value={rubro.nombre}
              maxLength={80}
              placeholder="p. ej. Competencias técnicas"
              onChange={(e) => set({ nombre: e.target.value })}
            />
          </label>
          <label className={`${styles.campo} ${styles.campoPeso}`} htmlFor={`${id}-peso`}>
            <span>Peso</span>
            <span className={styles.conSufijo}>
              <input
                id={`${id}-peso`}
                className={styles.input}
                type="number"
                inputMode="decimal"
                min={0}
                max={100}
                step={0.5}
                value={Number.isFinite(rubro.peso) ? rubro.peso : ''}
                onChange={(e) => set({ peso: e.target.value === '' ? 0 : Number(e.target.value) })}
              />
              <span aria-hidden="true">%</span>
            </span>
          </label>
          <div className={styles.rubroAcciones}>
            <button type="button" className={styles.iconoBtn} onClick={() => onMover(-1)} disabled={indice === 0} aria-label={`Subir «${rubro.nombre || 'rubro'}»`}>
              <Icon name="arrow_upward" size="sm" />
            </button>
            <button type="button" className={styles.iconoBtn} onClick={() => onMover(1)} disabled={indice === total - 1} aria-label={`Bajar «${rubro.nombre || 'rubro'}»`}>
              <Icon name="arrow_downward" size="sm" />
            </button>
            <button type="button" className={`${styles.iconoBtn} ${styles.peligro}`} onClick={onQuitar} aria-label={`Quitar «${rubro.nombre || 'rubro'}»`}>
              <Icon name="delete" size="sm" />
            </button>
          </div>
        </div>

        <div role="radiogroup" aria-label="De dónde sale el valor" className={styles.tipos}>
          {TIPOS.map((t) => (
            <label key={t.valor} className={`${styles.tipo} ${rubro.tipo === t.valor ? styles.tipoActivo : ''}`}>
              <input type="radio" name={`${id}-tipo`} checked={rubro.tipo === t.valor} onChange={() => cambiarTipo(t.valor)} />
              <Icon name={t.icono} size="sm" />
              <span>{t.label}</span>
            </label>
          ))}
        </div>
        <p className={styles.ayudaTipo}>{TIPOS.find((t) => t.valor === rubro.tipo)?.ayuda}</p>

        {rubro.tipo === 'adicional' ? (
          <div className={styles.rubroFila}>
            <label className={`${styles.campo} ${styles.campoPeso}`} htmlFor={`${id}-escala`}>
              <span>Se califica sobre</span>
              <input
                id={`${id}-escala`}
                className={styles.input}
                type="number"
                inputMode="decimal"
                min={1}
                max={1000}
                value={rubro.escala ?? 100}
                onChange={(e) => set({ escala: Number(e.target.value) })}
              />
            </label>
            <label className={styles.campo} htmlFor={`${id}-desc`}>
              <span>Indicación para el alumno <em>(opcional)</em></span>
              <input
                id={`${id}-desc`}
                className={styles.input}
                value={rubro.descripcion ?? ''}
                maxLength={200}
                placeholder="p. ej. Tu calificación del examen parcial en Canvas"
                onChange={(e) => set({ descripcion: e.target.value })}
              />
            </label>
          </div>
        ) : (
          <div className={styles.eleccion}>
            <div className={styles.eleccionCabecera}>
              <span id={`${id}-lista`}>
                {elegidos.size} de {lista.length} {rubro.tipo === 'competencias' ? 'competencias' : 'actividades'} elegidas
              </span>
              <span className={styles.eleccionAtajos}>
                <button type="button" className={styles.enlace} onClick={() => set({ ids: lista.map((o) => o.id) })}>Todas</button>
                <button type="button" className={styles.enlace} onClick={() => set({ ids: [] })}>Ninguna</button>
              </span>
            </div>
            {lista.length === 0 ? (
              <p className={styles.vacio}>Esta materia todavía no tiene {rubro.tipo} en su catálogo.</p>
            ) : (
              <ul className={styles.opciones} aria-labelledby={`${id}-lista`}>
                {lista.map((o) => (
                  <li key={o.id}>
                    <label className={styles.opcion}>
                      <input type="checkbox" checked={elegidos.has(o.id)} onChange={() => alternar(o.id)} />
                      <span>{o.nombre}</span>
                      {o.detalle && <span className={styles.opcionDetalle}>{o.detalle}</span>}
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </fieldset>
    </li>
  );
}

/* ------------------------------------------------------------------ */

/**
 * Plan de la calculadora de calificación de una materia (Contenidos → materia
 * → Calculadora). Vale para todos los grupos que la tienen. Rubros que suman
 * 100 %: de competencias o actividades elegidas, o adicionales que escribe el
 * alumno (lo que la plataforma no tiene, como Canvas).
 */
export default function CalculadoraConfigPage() {
  const { id = '' } = useParams<{ id: string }>();
  const { sessionToken } = useAuth();
  const [coleccion, setColeccion] = useState<{ clave: string; nombre: string } | null>(null);
  const [rubros, setRubros] = useState<Rubro[]>([]);
  const [original, setOriginal] = useState('[]');
  const [opciones, setOpciones] = useState<Record<'competencias' | 'actividades', Opcion[]>>({ competencias: [], actividades: [] });
  const [cargando, setCargando] = useState(true);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');

  useEffect(() => {
    let vigente = true;
    (async () => {
      try {
        const res = await fetch(`/api/admin/colecciones/${id}/calculadora`, { headers: { 'x-session-token': sessionToken ?? '' } });
        const json = await res.json();
        if (!res.ok) throw new Error(json.message || 'No se pudo cargar');
        if (!vigente) return;
        setColeccion(json.coleccion);
        setRubros(json.plan.rubros);
        setOriginal(JSON.stringify(json.plan.rubros));
        setOpciones({
          competencias: json.opciones.competencias.map((c: any) => ({
            id: c.id, nombre: c.nombre, detalle: Number(c.puntos) > 0 ? `${c.puntos} pts` : undefined,
          })),
          actividades: json.opciones.actividades.map((a: any) => ({
            id: a.id, nombre: a.nombre, detalle: Number(a.aprendizajePlaneado) > 0 ? `${a.aprendizajePlaneado} pts` : undefined,
          })),
        });
      } catch (e: any) {
        if (vigente) setError(e.message);
      } finally {
        if (vigente) setCargando(false);
      }
    })();
    return () => { vigente = false; };
  }, [id, sessionToken]);

  const suma = sumar(rubros);
  const problema = useMemo(() => problemaDelPlan(rubros), [rubros]);
  const hayCambios = JSON.stringify(rubros) !== original;

  function cambiar(i: number, r: Rubro) {
    setRubros((prev) => prev.map((x, j) => (j === i ? r : x)));
    setAviso('');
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
    const falta = Math.max(0, Math.round((100 - suma) * 100) / 100);
    setRubros((prev) => [...prev, { id: nuevoId(), nombre: '', peso: falta, tipo: 'adicional', escala: 100 }]);
  }

  async function guardar() {
    setGuardando(true);
    setError('');
    try {
      const res = await fetch(`/api/admin/colecciones/${id}/calculadora`, {
        method: 'PUT',
        headers: { 'x-session-token': sessionToken ?? '', 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan: { rubros } }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.message || 'No se pudo guardar');
      setRubros(json.plan.rubros);
      setOriginal(JSON.stringify(json.plan.rubros));
      setAviso(json.plan.rubros.length ? 'Plan guardado. Los alumnos ya lo ven en sus grupos.' : 'Plan vacío: la calculadora no se muestra en los grupos.');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setGuardando(false);
    }
  }

  const estadoSuma = rubros.length === 0 ? 'vacio' : Math.abs(suma - 100) <= 0.01 ? 'ok' : suma > 100 ? 'pasa' : 'falta';

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <Link to={`/admin/contenidos/${id}`} className={styles.volver}>
          <Icon name="arrow_back" size="sm" />
          <span>Materia</span>
        </Link>
        <h1 className={styles.pageTitle}>Calculadora de calificación{coleccion ? ` — ${coleccion.clave || coleccion.nombre}` : ''}</h1>
        <p className={styles.subtitulo}>
          Arma el plan con el que tus alumnos estiman su calificación final. Vale para todos los grupos de esta
          materia. Incluye lo que no está en la plataforma (Canvas, exámenes…) como rubro <strong>adicional</strong>:
          el alumno escribe su valor.
        </p>
      </header>

      {cargando && <p>Cargando…</p>}
      {error && <div className={styles.error} role="alert">{error}</div>}

      {!cargando && (
        <>
          <div className={`${styles.suma} ${styles[`suma_${estadoSuma}`]}`} aria-live="polite">
            <div className={styles.sumaTexto}>
              <strong>{suma} %</strong> de 100 %
              <span>
                {estadoSuma === 'ok' && ' · Listo'}
                {estadoSuma === 'falta' && ` · Faltan ${Math.round((100 - suma) * 100) / 100} %`}
                {estadoSuma === 'pasa' && ` · Sobran ${Math.round((suma - 100) * 100) / 100} %`}
                {estadoSuma === 'vacio' && ' · Sin rubros: la calculadora no se muestra'}
              </span>
            </div>
            <div className={styles.sumaBarra} aria-hidden="true">
              <div className={styles.sumaLlena} style={{ width: `${Math.min(100, suma)}%` }} />
            </div>
          </div>

          <ol className={styles.rubros}>
            {rubros.map((r, i) => (
              <EditorRubro
                key={r.id}
                rubro={r}
                indice={i}
                total={rubros.length}
                opciones={opciones}
                onCambiar={(x) => cambiar(i, x)}
                onMover={(d) => mover(i, d)}
                onQuitar={() => quitar(i)}
              />
            ))}
          </ol>

          <DashButton variant="outline" onClick={agregar}>
            <Icon name="add" size="sm" /> Agregar rubro
          </DashButton>

          <div className={styles.pie}>
            <p className={styles.pieEstado} aria-live="polite">
              {problema && hayCambios ? <><Icon name="error_outline" size="sm" /> {problema}</>
                : hayCambios ? <><Icon name="edit" size="sm" /> Hay cambios sin guardar</>
                  : aviso ? <><Icon name="check_circle" size="sm" /> {aviso}</>
                    : <><Icon name="check_circle" size="sm" /> Sin cambios</>}
            </p>
            <DashButton onClick={guardar} disabled={!hayCambios || !!problema || guardando}>
              {guardando ? 'Guardando…' : 'Guardar plan'}
            </DashButton>
          </div>
        </>
      )}
    </div>
  );
}
