import { useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react';
import { useParams, useLocation, useNavigate } from 'react-router';
import { createColumnHelper } from '@tanstack/react-table';
import { useAuth } from '../../../../context/AuthContext';
import AdminTable from '../../organisms/AdminTable/AdminTable';
import Modal from '../../atoms/Modal/Modal';
import DashButton from '../../atoms/DashButton/DashButton';
import TruncatedText from '../../atoms/TruncatedText/TruncatedText';
import type { ActionItem } from '../../organisms/AdminTable/AdminTable';
import type { ActividadTipo } from '@/types/calendario';
import { exportMallaAlumnoXlsx } from '../../../../utils/mallaExport';
import { calcCalificacion, esPenalizacion, type PeriodoConfig } from '@tc2005b/evaluacion';
import {
  etiquetaNivel, opcionesEvaluacion, EVALUACION_OPTIONS, PENALIZACION_LABEL,
} from '../../../../utils/nivelesCompetencia';
import { pedirTexto, confirmar, escapar } from '../../../../utils/dialogos';
import styles from './MallaEvaluacionPage.module.css';
import { TIPO_CHIP } from '@/data/tiposActividad';

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

interface ActividadData {
  id: string;
  nombre: string;
  tipo: string;
  aprendizajePlaneado: number;
  semanaPlaneada: number;
}

interface ActividadAlumnoData {
  id: string;
  actividadGrupoId: string;
  nombre: string;
  tipo: ActividadTipo;
  aprendizajePlaneado: number;
  semanaPlaneada: number;
  aprendizajeGanado: number;
  semanaCompletada: number;
  observaciones: string;
  orden: number;
  congelada: boolean;
}

interface DependenciaRef {
  id: string;
  competencia: string;
}

interface CompetenciaAlumnoData {
  id: string;
  competencia: string;
  nivel: string;
  descripcionNivel: string;
  orden: number;
  valorPeriodo1: string;
  valorPeriodo2: string;
  esCalculada?: boolean;
  dependencias?: DependenciaRef[];
  retroPeriodo1: string;
  retroPeriodo2: string;
  guiaEvidencias: string;
  incipienteB: string;
  incipienteA: string;
  basico: string;
  solido: string;
  destacado: string;
  fechaIdealEvaluacion: string;
  grupoId: string;
  alumnoId: string;
  competenciaId: string;
  /** Peso de la competencia en el bloque; 0 = todas pesan igual. */
  puntos?: number;
  /** ¿Admite «Incipiente B −30 pts»? Decide si la opción se ofrece. */
  admitePenalizacion?: boolean;
  evidencias: string[];
}

interface AlumnoInfo {
  id: string;
  name: string;
  email: string;
}

/** Lo mínimo de un compañero de grupo para el paso de un alumno al siguiente. */
interface AlumnoNav {
  id: string;
  name: string;
}

type CampoValor = 'valorPeriodo1' | 'valorPeriodo2';

const CAMPOS_VALOR: CampoValor[] = ['valorPeriodo1', 'valorPeriodo2'];

/**
 * Recalcula en el cliente las competencias calculadas: el MIN de sus
 * dependencias, con la misma regla que `recalcularCalculadas` del API.
 *
 * Antes cada cambio de nivel volvía a pedir la malla entera solo para ver este
 * número; la tabla se desmontaba mientras llegaba y el scroll saltaba, que al
 * evaluar varias competencias seguidas era lo más incómodo de la pantalla.
 *
 * - Una dependencia sin evaluar (o que el alumno no tiene) deja la calculada
 *   sin evaluar.
 * - La sanción no se hereda: para el mínimo vale 0, como el Incipiente B que es.
 */
function recalcularCalculadas(lista: CompetenciaAlumnoData[]): CompetenciaAlumnoData[] {
  const porCompetencia = new Map(lista.map((c) => [c.competenciaId, c]));
  return lista.map((c) => {
    if (!c.esCalculada || !c.dependencias?.length) return c;
    const recalculada = { ...c };
    for (const campo of CAMPOS_VALOR) {
      let minimo = Infinity;
      let completa = true;
      for (const dep of c.dependencias) {
        const raw = porCompetencia.get(dep.id)?.[campo];
        if (raw === undefined || raw === null || raw === '') {
          completa = false;
          break;
        }
        minimo = Math.min(minimo, esPenalizacion(raw) ? 0 : Number(raw));
      }
      recalculada[campo] = completa ? String(minimo) : '';
    }
    return recalculada;
  });
}

/** ¿La tecla iba a un campo de texto? Ahí Alt+flecha mueve el cursor por palabras. */
function esCampoDeTexto(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable || el.tagName === 'TEXTAREA') return true;
  return el.tagName === 'INPUT' && !['checkbox', 'radio', 'button'].includes((el as HTMLInputElement).type);
}

interface IndicacionData {
  id: string;
  descripcion: string;
}

type TabKey = 'actividades' | 'competencias';

const API_BASE = '/api';



/* ------------------------------------------------------------------ */
/*  Component                                                          */
/* ------------------------------------------------------------------ */

export default function MallaEvaluacionPage() {
  const { id: grupoId, alumnoId } = useParams<{ id: string; alumnoId: string }>();
  const { sessionToken } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  // Detect if we're in alumno context
  const isAlumno = location.pathname.startsWith('/alumno/');

  const [periodos, setPeriodos] = useState<PeriodoConfig[]>([]);
  const [actividades, setActividades] = useState<ActividadData[]>([]);
  const [actividadesAlumno, setActividadesAlumno] = useState<ActividadAlumnoData[]>([]);
  const [alumnoInfo, setAlumnoInfo] = useState<AlumnoInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [activeTab, setActiveTab] = useState<TabKey>('actividades');

  /*
   * Un solo temporizador para el aviso: con varios guardados seguidos, el
   * `setTimeout` del primero borraba el aviso del último antes de tiempo.
   */
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const avisar = useCallback((mensaje: string) => {
    setToast(mensaje);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 3000);
  }, []);
  useEffect(() => () => clearTimeout(toastTimer.current), []);

  /*
   * El alumno cuya malla se está pintando. Al pasar rápido de uno a otro, la
   * respuesta del anterior puede llegar DESPUÉS que la del nuevo; sin esta
   * comprobación se pintarían sus notas bajo el nombre equivocado.
   */
  const alumnoActual = useRef(alumnoId);
  alumnoActual.current = alumnoId;

  // Compañeros del grupo, para pasar al siguiente sin volver a la lista
  const [companeros, setCompaneros] = useState<AlumnoNav[]>([]);

  // Guardados de evaluación aún en vuelo: el aviso dice «guardado» al vaciarse
  const [guardando, setGuardando] = useState(0);
  // Cola por competencia: dos cambios rápidos a la misma llegan en orden al API
  const colaGuardado = useRef(new Map<string, Promise<unknown>>());

  // Audit log modal state
  const [logModalActId, setLogModalActId] = useState<string | null>(null);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);

  // Competencias
  const [competenciasAlumno, setCompetenciasAlumno] = useState<CompetenciaAlumnoData[]>([]);
  const [loadingCompetencias, setLoadingCompetencias] = useState(false);

  /**
   * Qué pestañas tienen algo que enseñar.
   *
   * Hay materias que se evalúan SOLO por competencias —las entrevistas— y ahí la
   * pestaña de actividades es una invitación a buscar algo que no existe: se
   * entra, se lee «no hay actividades» y queda la duda de si falta configurar
   * algo. Se esconde la que esté vacía, pero solo si la otra tiene contenido:
   * con las dos vacías se dejan las dos, porque entonces lo que falta es la
   * materia entera y esconderlo todo no lo explicaría mejor.
   *
   * Mientras carga no se decide nada: las listas empiezan vacías y la barra
   * parpadearía al llegar los datos.
   */
  const hayActividades = actividades.length > 0 || actividadesAlumno.length > 0;
  const hayCompetencias = competenciasAlumno.length > 0;
  const cargando = loading || loadingCompetencias;
  const soloCompetencias = !cargando && !hayActividades && hayCompetencias;
  const soloActividades = !cargando && hayActividades && !hayCompetencias;

  /**
   * La columna de fecha ideal solo aparece si alguien la tiene puesta.
   *
   * Es opcional por competencia y hay materias donde no se usa en ninguna: una
   * columna entera de guiones ocupa el ancho que necesitan las de evaluación y
   * no dice nada. En cuanto UNA la tenga, vuelve para todas —si no, la fila con
   * fecha no tendría dónde enseñarla—.
   */
  const hayFechaIdeal = competenciasAlumno.some((c) => !!c.fechaIdealEvaluacion);


  /**
   * La pestaña abierta se mueve sola a la que tiene contenido.
   *
   * `activeTab` arranca en «actividades» porque es lo normal; en una materia
   * que solo evalúa por competencias eso dejaría la pantalla en un panel vacío
   * y con su pestaña ya escondida, sin forma de salir.
   */
  useEffect(() => {
    if (soloCompetencias) setActiveTab('competencias');
    else if (soloActividades) setActiveTab('actividades');
  }, [soloCompetencias, soloActividades]);

  // Indicaciones
  const [indicaciones, setIndicaciones] = useState<IndicacionData[]>([]);
  const [indicacionesOpen, setIndicacionesOpen] = useState(false);
  const [indicacionesLeidas, setIndicacionesLeidas] = useState(() => {
    return localStorage.getItem(`indicaciones-leidas-${grupoId}`) === 'true';
  });

  // Modal for observaciones
  const [showObsModal, setShowObsModal] = useState(false);
  const [obsItem, setObsItem] = useState<ActividadAlumnoData | null>(null);
  const [obsText, setObsText] = useState('');
  const [savingObs, setSavingObs] = useState(false);

  // Modal for competencia retro edit
  const [showCompModal, setShowCompModal] = useState(false);
  const [compItem, setCompItem] = useState<CompetenciaAlumnoData | null>(null);
  const [compForm, setCompForm] = useState({ retroPeriodo1: '', retroPeriodo2: '' });
  const [savingComp, setSavingComp] = useState(false);

  // Evidencias input state
  const [evidenciaInputs, setEvidenciaInputs] = useState<Record<string, string>>({});

  // Export XLSX state
  const [exporting, setExporting] = useState(false);

  /*
   * Evaluar a todo el grupo de una vez. Vive en la página, no en la tabla: al
   * pasar de un alumno a otro se conserva lo elegido.
   */
  const [grupal, setGrupal] = useState({
    competenciaId: '',
    periodo: 'valorPeriodo1' as CampoValor,
    valor: '',
    retro: '',
  });
  const [asignandoGrupal, setAsignandoGrupal] = useState(false);

  const authHeaders: Record<string, string> = {
    'x-session-token': sessionToken ?? '',
  };

  // Determine if this is an "alumno viewing own malla" or "admin viewing alumno malla"
  const hasAlumnoData = isAlumno || !!alumnoId;

  /* ---------- Data fetching ---------- */

  const fetchData = useCallback(async () => {
    try {
      setLoading(true);
      setError('');

      if (isAlumno) {
        // Alumno viewing own malla
        const [mallaRes, planRes] = await Promise.all([
          fetch(`${API_BASE}/alumno/grupos/${grupoId}/malla`, { headers: authHeaders }),
          fetch(`${API_BASE}/alumno/grupos/${grupoId}/plan-evaluacion`, { headers: authHeaders }),
        ]);

        // 404 en ambos = el grupo no usa malla (módulo "Actividades y malla"
        // apagado). Se dice tal cual en vez de "error al cargar": al cambiar de
        // grupo se puede aterrizar aquí.
        if (mallaRes.status === 404 && planRes.status === 404) {
          throw new Error('Esta sección no está disponible en tu grupo.');
        }
        if (!mallaRes.ok) throw new Error('Error al cargar malla');
        if (!planRes.ok) throw new Error('Error al cargar plan de evaluación');

        const [mallaJson, planJson] = await Promise.all([mallaRes.json(), planRes.json()]);

        setActividadesAlumno(mallaJson.actividades ?? []);
        setAlumnoInfo(mallaJson.alumno ?? null);
        setActividades((mallaJson.actividades ?? []).map((a: ActividadAlumnoData) => ({
          id: a.id,
          nombre: a.nombre,
          tipo: a.tipo,
          aprendizajePlaneado: a.aprendizajePlaneado,
          semanaPlaneada: a.semanaPlaneada,
        })));

        if (planJson.plan?.periodos) {
          setPeriodos(planJson.plan.periodos);
        }
      } else if (alumnoId) {
        // Admin viewing alumno's malla
        const [mallaRes, planRes] = await Promise.all([
          fetch(`${API_BASE}/admin/grupos/${grupoId}/alumnos/${alumnoId}/malla`, { headers: authHeaders }),
          fetch(`${API_BASE}/admin/grupos/${grupoId}/plan-evaluacion`, { headers: authHeaders }),
        ]);

        if (!mallaRes.ok) throw new Error('Error al cargar malla del alumno');
        if (!planRes.ok) throw new Error('Error al cargar plan de evaluación');

        const [mallaJson, planJson] = await Promise.all([mallaRes.json(), planRes.json()]);
        if (alumnoActual.current !== alumnoId) return;

        setActividadesAlumno(mallaJson.actividades ?? []);
        setAlumnoInfo(mallaJson.alumno ?? null);
        setActividades((mallaJson.actividades ?? []).map((a: ActividadAlumnoData) => ({
          id: a.id,
          nombre: a.nombre,
          tipo: a.tipo,
          aprendizajePlaneado: a.aprendizajePlaneado,
          semanaPlaneada: a.semanaPlaneada,
        })));

        if (planJson.plan?.periodos) {
          setPeriodos(planJson.plan.periodos);
        }
      } else {
        // Original: fetch group data
        const [planRes, actRes] = await Promise.all([
          fetch(`${API_BASE}/admin/grupos/${grupoId}/plan-evaluacion`, { headers: authHeaders }),
          fetch(`${API_BASE}/admin/grupos/${grupoId}/actividades-evaluacion`, { headers: authHeaders }),
        ]);

        if (!planRes.ok || !actRes.ok) throw new Error('Error al cargar datos');

        const [planJson, actJson] = await Promise.all([planRes.json(), actRes.json()]);

        setActividades(actJson.actividades ?? []);
        if (planJson.plan?.periodos) {
          setPeriodos(planJson.plan.periodos);
        }
      }
    } catch (err: any) {
      if (alumnoActual.current === alumnoId) setError(err.message);
    } finally {
      if (alumnoActual.current === alumnoId) setLoading(false);
    }
  }, [grupoId, alumnoId, sessionToken, isAlumno]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  /* ---------- Competencias fetching ---------- */

  const fetchCompetencias = useCallback(async () => {
    if (!hasAlumnoData || !grupoId) return;
    try {
      setLoadingCompetencias(true);
      const url = isAlumno
        ? `${API_BASE}/alumno/grupos/${grupoId}/competencias`
        : `${API_BASE}/admin/grupos/${grupoId}/alumnos/${alumnoId}/competencias`;
      const res = await fetch(url, { headers: authHeaders });
      if (!res.ok) throw new Error('Error al cargar competencias');
      const json = await res.json();
      if (alumnoActual.current !== alumnoId) return;
      setCompetenciasAlumno(json.competencias ?? []);
    } catch (err: any) {
      if (alumnoActual.current === alumnoId) setError(err.message);
    } finally {
      if (alumnoActual.current === alumnoId) setLoadingCompetencias(false);
    }
  }, [grupoId, alumnoId, sessionToken, isAlumno, hasAlumnoData]);

  /* ---------- Paso rápido entre alumnos (admin only) ---------- */

  /*
   * Al cambiar de alumno se vacía lo del anterior antes de que llegue lo
   * nuevo: durante ese instante la tabla diría un nombre y enseñaría las notas
   * de otro, y evaluando deprisa es fácil calificar a quien no es. Es de
   * layout para que ocurra antes del pintado: con `useEffect` se veía un frame.
   */
  const alumnoPintado = useRef(alumnoId);
  useLayoutEffect(() => {
    if (alumnoPintado.current === alumnoId) return;
    alumnoPintado.current = alumnoId;
    setAlumnoInfo(null);
    setActividadesAlumno([]);
    setCompetenciasAlumno([]);
    setEvidenciaInputs({});
    setError('');
  }, [alumnoId]);

  useEffect(() => {
    if (isAlumno || !alumnoId || !grupoId) return;
    let vigente = true;
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/admin/grupos/${grupoId}/alumnos`, { headers: authHeaders });
        if (!res.ok) return;
        const data = await res.json();
        // Solo los activos: a los dados de baja no hay nada que evaluarles.
        const lista: AlumnoNav[] = (data.alumnos ?? [])
          .filter((a: any) => a.active !== false || a.id === alumnoId)
          .map((a: any) => ({ id: a.id, name: a.name ?? '' }))
          .sort((a: AlumnoNav, b: AlumnoNav) => a.name.localeCompare(b.name, 'es'));
        if (vigente) setCompaneros(lista);
      } catch {
        // sin la lista solo se pierde la navegación; la malla sigue sirviendo
      }
    })();
    return () => { vigente = false; };
    // La lista es del grupo: no hace falta volver a pedirla al cambiar de alumno.
  }, [grupoId, sessionToken, isAlumno]);

  const posicion = companeros.findIndex((a) => a.id === alumnoId);
  const anterior = posicion > 0 ? companeros[posicion - 1] : null;
  const siguiente = posicion >= 0 && posicion < companeros.length - 1 ? companeros[posicion + 1] : null;

  const irAAlumno = useCallback((destino: AlumnoNav | null) => {
    if (!destino) return;
    navigate(`/admin/grupos/${grupoId}/alumnos/${destino.id}/malla`);
  }, [navigate, grupoId]);

  const hayModalAbierto = showObsModal || showCompModal || !!logModalActId;

  // Alt + ← / → (Option en Mac) pasa al alumno anterior / siguiente.
  useEffect(() => {
    if (isAlumno || !alumnoId) return;
    function onKey(e: KeyboardEvent) {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if (hayModalAbierto || esCampoDeTexto(e.target)) return;
      // Sin esto, Alt+← en Windows es «atrás» del navegador.
      e.preventDefault();
      irAAlumno(e.key === 'ArrowLeft' ? anterior : siguiente);
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isAlumno, alumnoId, anterior, siguiente, irAAlumno, hayModalAbierto]);

  useEffect(() => {
    if (hasAlumnoData) {
      fetchCompetencias();
    }
  }, [fetchCompetencias, hasAlumnoData]);

  /* ---------- Indicaciones fetching ---------- */

  const fetchIndicaciones = useCallback(async () => {
    if (!isAlumno || !grupoId) return;
    try {
      const res = await fetch(`${API_BASE}/alumno/grupos/${grupoId}/indicaciones-malla`, {
        headers: authHeaders,
      });
      if (!res.ok) return;
      const json = await res.json();
      setIndicaciones(json.indicaciones ?? []);
    } catch {
      // silently fail — indicaciones are non-critical
    }
  }, [grupoId, sessionToken, isAlumno]);

  useEffect(() => {
    if (activeTab === 'competencias' && isAlumno) {
      fetchIndicaciones();
      // Forzar apertura si no han sido leídas
      if (!indicacionesLeidas) {
        setIndicacionesOpen(true);
      }
    }
  }, [activeTab, fetchIndicaciones, isAlumno, indicacionesLeidas]);

  /* ---------- Competencia edit handlers (admin only) ---------- */

  function openCompModal(item: CompetenciaAlumnoData) {
    setCompItem(item);
    setCompForm({
      retroPeriodo1: item.retroPeriodo1,
      retroPeriodo2: item.retroPeriodo2,
    });
    setShowCompModal(true);
  }

  function closeCompModal() {
    setShowCompModal(false);
    setCompItem(null);
  }

  async function handleSaveComp() {
    if (!compItem) return;
    setSavingComp(true);
    setError('');
    try {
      const res = await fetch(
        `${API_BASE}/admin/grupos/${grupoId}/alumnos/${alumnoId}/competencias/${compItem.id}`,
        {
          method: 'PUT',
          headers: { ...authHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify(compForm),
        },
      );
      if (!res.ok) throw new Error('Error al guardar competencia');
      // La retro no mueve ninguna calculada: basta con pintarla aquí.
      const editada = compItem.id;
      setCompetenciasAlumno((prev) =>
        prev.map((c) => (c.id === editada ? { ...c, ...compForm } : c)),
      );
      closeCompModal();
      avisar('Retroalimentación guardada');
    } catch (err: any) {
      setError(err.message);
      avisar('Error al guardar competencia');
    } finally {
      setSavingComp(false);
    }
  }

  /* ---------- Inline eval change handler (admin only) ---------- */

  async function handleEvalChange(compId: string, field: 'valorPeriodo1' | 'valorPeriodo2', value: string) {
    const campoRetro = field === 'valorPeriodo1' ? 'retroPeriodo1' : 'retroPeriodo2';
    let retro: string | undefined;

    // La sanción resta 30 puntos de golpe y es lo primero que un alumno va a
    // reclamar: se pide el motivo ANTES de aplicarla, no después. El servidor la
    // rechaza igualmente sin retro, esto solo evita el viaje en balde.
    if (esPenalizacion(value)) {
      const comp = competenciasAlumno.find((c) => c.id === compId);
      const escrito = await pedirTexto({
        titulo: PENALIZACION_LABEL,
        html:
          'Resta <b>30 puntos</b> a la nota del periodo, se acumula con otras y no se puede ' +
          'deshacer sin dejar rastro. Escribe el motivo: es lo que sostiene la sanción.',
        valor: (comp?.[campoRetro] as string) ?? '',
        confirmar: 'Aplicar la sanción',
        validar: (v: string) => (v.trim() ? null : 'La retroalimentación es obligatoria'),
      });
      if (escrito === null) return; // se arrepintió: el select se repinta al refrescar
      retro = escrito;
    }

    /*
     * Se pinta ya —con las calculadas recalculadas aquí mismo— y se guarda por
     * detrás. Sin volver a pedir la malla: así la tabla no se desmonta, el
     * scroll no salta y se pueden poner varias notas seguidas sin esperar.
     */
    const original = competenciasAlumno.find((c) => c.id === compId);
    const anteriorValor = original?.[field] ?? '';
    const anteriorRetro = original?.[campoRetro] ?? '';
    const nombre = original?.competencia ?? '';
    const deAlumno = alumnoId;
    setCompetenciasAlumno((prev) =>
      recalcularCalculadas(prev.map((c) => (
        c.id === compId
          ? { ...c, [field]: value, ...(retro === undefined ? {} : { [campoRetro]: retro }) }
          : c
      ))),
    );

    const body = retro === undefined ? { [field]: value } : { [field]: value, [campoRetro]: retro };
    const previo = colaGuardado.current.get(compId) ?? Promise.resolve();
    const guardado = previo.then(async () => {
      const res = await fetch(
        `${API_BASE}/admin/grupos/${grupoId}/alumnos/${deAlumno}/competencias/${compId}`,
        {
          method: 'PUT',
          headers: { ...authHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
      );
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody.message || 'Error al guardar evaluación');
      }
    });
    // La cola no se corta por un fallo: el siguiente cambio debe intentarse igual.
    colaGuardado.current.set(compId, guardado.catch(() => undefined));

    setGuardando((n) => n + 1);
    try {
      await guardado;
      if (alumnoActual.current === deAlumno) avisar(`Guardado: ${nombre}`);
    } catch (err: any) {
      // Ya se cambió de alumno: no hay nada que deshacer en pantalla.
      if (alumnoActual.current !== deAlumno) {
        avisar(`No se guardó una evaluación del alumno anterior: ${err.message}`);
      } else {
        setError(err.message);
        setCompetenciasAlumno((prev) =>
          recalcularCalculadas(prev.map((c) => (
            // La retro de una sanción se pintó con el nivel: vuelve con él.
            c.id === compId && c[field] === value
              ? { ...c, [field]: anteriorValor, ...(retro === undefined ? {} : { [campoRetro]: anteriorRetro }) }
              : c
          ))),
        );
        avisar(`No se guardó: ${nombre}`);
      }
    } finally {
      setGuardando((n) => n - 1);
    }
  }

  /* ---------- Asignar una competencia a todo el grupo (admin only) ---------- */

  /** Las que se pueden evaluar a mano: una calculada sale de sus dependencias. */
  const competenciasEvaluables = competenciasAlumno.filter((c) => !c.esCalculada);

  async function handleAsignarGrupal() {
    const comp = competenciasEvaluables.find((c) => c.competenciaId === grupal.competenciaId);
    if (!comp) return;
    const evaluacion = grupal.periodo === 'valorPeriodo1' ? 'Eval. 1' : 'Eval. 2';
    const nivel = etiquetaNivel(grupal.valor) || 'Sin evaluar';
    const retro = grupal.retro.trim();
    const alumnosTexto = companeros.length > 0 ? `los <b>${companeros.length} alumnos</b>` : '<b>todos los alumnos</b>';

    const ok = await confirmar({
      titulo: 'Asignar a todo el grupo',
      html:
        `<p><b>${escapar(comp.competencia)}</b> · ${evaluacion}</p>` +
        `<p>Nivel <b>${escapar(nivel)}</b> para ${alumnosTexto} activos del grupo. ` +
        'Se sobrescribe lo que cada uno tuviera en esa evaluación.</p>' +
        (retro
          ? '<p>La retroalimentación también se reemplaza por la que escribiste.</p>'
          : '<p>Sin comentario: la retroalimentación de cada alumno se queda como está.</p>'),
      confirmar: 'Asignar a todos',
    });
    if (!ok) return;

    setAsignandoGrupal(true);
    setError('');
    try {
      const res = await fetch(`${API_BASE}/admin/grupos/${grupoId}/competencias-alumno/asignar-grupo`, {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          competenciaId: grupal.competenciaId,
          periodo: grupal.periodo,
          valor: grupal.valor,
          retro,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.message || 'Error al asignar al grupo');

      // El alumno en pantalla ya quedó igual que los demás: se pinta sin recargar.
      const campoRetro = grupal.periodo === 'valorPeriodo1' ? 'retroPeriodo1' : 'retroPeriodo2';
      setCompetenciasAlumno((prev) =>
        recalcularCalculadas(prev.map((c) => (
          c.competenciaId === grupal.competenciaId
            ? { ...c, [grupal.periodo]: grupal.valor, ...(retro ? { [campoRetro]: retro } : {}) }
            : c
        ))),
      );
      avisar(`Asignado a ${json.updated ?? 'todos los'} alumnos: ${comp.competencia}`);
    } catch (err: any) {
      setError(err.message);
      avisar('No se asignó al grupo');
    } finally {
      setAsignandoGrupal(false);
    }
  }

  /* ---------- Aprendizaje planeado inline edit (admin only) ---------- */

  async function handleAprendizajePlaneadoChange(actId: string, value: number) {
    // Optimistic update
    setActividadesAlumno((prev) =>
      prev.map((a) => (a.id === actId ? { ...a, aprendizajePlaneado: value } : a)),
    );
    setActividades((prev) =>
      prev.map((a) => (a.id === actId ? { ...a, aprendizajePlaneado: value } : a)),
    );
    try {
      const res = await fetch(
        `${API_BASE}/admin/grupos/${grupoId}/alumnos/${alumnoId}/malla/${actId}`,
        {
          method: 'PUT',
          headers: { ...authHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({ aprendizajePlaneado: value }),
        },
      );
      if (!res.ok) throw new Error('Error al guardar aprendizaje planeado');
    } catch (err: any) {
      setError(err.message);
      await fetchData();
    }
  }

  /* ---------- Calificación % inline edit (admin only) ---------- */

  async function handleCalificacionChange(actId: string, value: number) {
    const clamped = Math.max(0, Math.min(100, value));
    // Optimistic update
    setActividadesAlumno((prev) =>
      prev.map((a) => {
        if (a.id !== actId) return a;
        const ganado = Math.round(a.aprendizajePlaneado * (clamped / 100) * 100) / 100;
        return { ...a, aprendizajeGanado: ganado };
      }),
    );
    try {
      const res = await fetch(
        `${API_BASE}/admin/grupos/${grupoId}/alumnos/${alumnoId}/malla/${actId}`,
        {
          method: 'PUT',
          headers: { ...authHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({ calificacion: clamped }),
        },
      );
      if (!res.ok) throw new Error('Error al guardar calificación');
    } catch (err: any) {
      setError(err.message);
      await fetchData();
    }
  }

  /* ---------- Audit log modal ---------- */

  async function openAuditLog(actId: string) {
    setLogModalActId(actId);
    setAuditLogs([]);
    setLoadingLogs(true);
    try {
      const res = await fetch(
        `${API_BASE}/admin/grupos/${grupoId}/alumnos/${alumnoId}/audit-log?entidadId=${actId}`,
        { headers: authHeaders },
      );
      if (res.ok) {
        const data = await res.json();
        setAuditLogs(data.logs ?? []);
      }
    } catch {
      // silently fail
    } finally {
      setLoadingLogs(false);
    }
  }

  /* ---------- Semana completada inline edit (alumno) ---------- */

  async function handleSemanaCompletadaChange(actId: string, value: number) {
    // Defensa: si la actividad está congelada, el alumno no puede modificar.
    // Backend también valida; esto solo evita el round-trip y muestra mensaje inmediato.
    const target = actividadesAlumno.find((a) => a.id === actId);
    if (isAlumno && target?.congelada) {
      setError('Esta actividad está congelada por el profesor y no puede modificarse.');
      return;
    }
    setActividadesAlumno((prev) =>
      prev.map((a) => {
        if (a.id !== actId) return a;
        const updated: typeof a = { ...a, semanaCompletada: value };
        // Auto-asignar aprendizaje ganado (excepto proyectos)
        // Si ya tiene calificación parcial (ganado > 0), no sobrescribir
        if (a.tipo !== 'proyecto') {
          if (value > 0 && a.aprendizajeGanado === 0) {
            updated.aprendizajeGanado = a.aprendizajePlaneado;
          } else if (value === 0) {
            updated.aprendizajeGanado = 0;
          }
        }
        return updated;
      }),
    );
    try {
      const url = isAlumno
        ? `${API_BASE}/alumno/grupos/${grupoId}/malla/${actId}`
        : `${API_BASE}/admin/grupos/${grupoId}/alumnos/${alumnoId}/malla/${actId}`;
      const res = await fetch(url, {
        method: 'PUT',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ semanaCompletada: value }),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody.message || 'Error al guardar semana completada');
      }
    } catch (err: any) {
      setError(err.message);
      await fetchData();
    }
  }

  /* ---------- Evidencias handlers (alumno) ---------- */

  async function handleAddEvidencia(compId: string) {
    const url = (evidenciaInputs[compId] ?? '').trim();
    if (!url) return;

    try {
      new URL(url);
    } catch {
      setError('URL no válida');
      return;
    }

    const comp = competenciasAlumno.find((c) => c.id === compId);
    if (!comp) return;

    const newEvidencias = [...(comp.evidencias ?? []), url];

    // Optimistic update
    setCompetenciasAlumno((prev) =>
      prev.map((c) => (c.id === compId ? { ...c, evidencias: newEvidencias } : c)),
    );
    setEvidenciaInputs((prev) => ({ ...prev, [compId]: '' }));

    try {
      const res = await fetch(
        `${API_BASE}/alumno/grupos/${grupoId}/competencias/${compId}`,
        {
          method: 'PUT',
          headers: { ...authHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({ evidencias: newEvidencias }),
        },
      );
      if (!res.ok) throw new Error('Error al agregar evidencia');
    } catch (err: any) {
      setError(err.message);
      await fetchCompetencias();
    }
  }

  async function handleRemoveEvidencia(compId: string, index: number) {
    const comp = competenciasAlumno.find((c) => c.id === compId);
    if (!comp) return;

    const newEvidencias = (comp.evidencias ?? []).filter((_, i) => i !== index);

    // Optimistic update
    setCompetenciasAlumno((prev) =>
      prev.map((c) => (c.id === compId ? { ...c, evidencias: newEvidencias } : c)),
    );

    try {
      const res = await fetch(
        `${API_BASE}/alumno/grupos/${grupoId}/competencias/${compId}`,
        {
          method: 'PUT',
          headers: { ...authHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({ evidencias: newEvidencias }),
        },
      );
      if (!res.ok) throw new Error('Error al eliminar evidencia');
    } catch (err: any) {
      setError(err.message);
      await fetchCompetencias();
    }
  }

  /* ---------- Observaciones handlers (admin only) ---------- */

  function openObsModal(item: ActividadAlumnoData) {
    setObsItem(item);
    setObsText(item.observaciones);
    setShowObsModal(true);
  }

  function closeObsModal() {
    setShowObsModal(false);
    setObsItem(null);
  }

  async function handleSaveObs() {
    if (!obsItem) return;
    setSavingObs(true);
    setError('');
    try {
      const res = await fetch(
        `${API_BASE}/admin/grupos/${grupoId}/alumnos/${alumnoId}/malla/${obsItem.id}`,
        {
          method: 'PUT',
          headers: { ...authHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({ observaciones: obsText }),
        },
      );
      if (!res.ok) throw new Error('Error al guardar observaciones');
      closeObsModal();
      await fetchData();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSavingObs(false);
    }
  }

  /* ---------- Export XLSX (admin only) ---------- */

  async function handleExportXlsx() {
    if (!grupoId || !alumnoId || !alumnoInfo) return;
    setExporting(true);
    setError('');
    try {
      // La matrícula y el nombre del grupo no están en el estado de esta
      // página; se consultan solo al momento de exportar.
      let matricula = '';
      let grupoNombre = '';
      const [alumnosRes, gruposRes] = await Promise.all([
        fetch(`${API_BASE}/admin/grupos/${grupoId}/alumnos`, { headers: authHeaders }),
        fetch(`${API_BASE}/admin/grupos`, { headers: authHeaders }),
      ]);
      if (alumnosRes.ok) {
        const data = await alumnosRes.json();
        matricula = data.alumnos?.find((a: any) => a.id === alumnoId)?.matricula ?? '';
      }
      if (gruposRes.ok) {
        const data = await gruposRes.json();
        grupoNombre = data.grupos?.find((g: any) => g.id === grupoId)?.name ?? '';
      }
      await exportMallaAlumnoXlsx({
        alumno: { name: alumnoInfo.name, email: alumnoInfo.email, matricula },
        grupoNombre,
        actividades: actividadesAlumno,
        competencias: competenciasAlumno,
        periodos,
      });
      avisar('Malla exportada a XLSX');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setExporting(false);
    }
  }

  /* ---------- Compute totals ---------- */

  function getActividadesTotals(periodo: PeriodoConfig, periodoIdx: number) {
    const ownIds = new Set(periodo.actividades);
    let ownPoints = 0;
    for (const act of actividades) {
      if (ownIds.has(act.id)) ownPoints += act.aprendizajePlaneado;
    }

    let inheritedPoints = 0;
    if (periodo.acumulativo && periodoIdx > 0) {
      for (let pi = 0; pi < periodoIdx; pi++) {
        const prevIds = new Set(periodos[pi].actividades);
        for (const act of actividades) {
          if (prevIds.has(act.id) && !ownIds.has(act.id)) {
            inheritedPoints += act.aprendizajePlaneado;
          }
        }
      }
    }

    return { ownPoints, inheritedPoints, totalPoints: ownPoints + inheritedPoints };
  }

  /* ---------- Table columns for alumno (admin view) ---------- */

  const columnHelper = createColumnHelper<ActividadAlumnoData>();

  const adminAlumnoColumns = [
    columnHelper.display({
      id: 'index',
      header: '#',
      cell: (info) => info.row.index + 1,
      enableSorting: false,
    }),
    columnHelper.accessor('tipo', {
      header: 'Tipo',
      cell: (info) => {
        const tipo = info.getValue();
        const config = TIPO_CHIP[tipo];
        if (!config) return tipo;
        return (
          <span
            className={styles.tipoChip}
            style={{
              '--chip-color': config.color,
              '--chip-bg': config.bg,
            } as React.CSSProperties}
          >
            {config.label}
          </span>
        );
      },
    }),
    columnHelper.accessor('nombre', {
      header: 'Actividad',
      cell: (info) => <span className={styles.nombreCell}>{info.getValue()}</span>,
    }),
    columnHelper.accessor('aprendizajePlaneado', {
      header: 'Aprend. Planeado',
      cell: (info) => {
        const row = info.row.original;
        return (
          <input
            key={`${row.id}-planeado-${info.getValue()}`}
            type="number"
            className={styles.inlineNumberInput}
            defaultValue={info.getValue()}
            min={0}
            onBlur={(e) => {
              const val = Number(e.target.value);
              if (!isNaN(val) && val !== info.getValue()) {
                handleAprendizajePlaneadoChange(row.id, val);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            }}
          />
        );
      },
    }),
    columnHelper.accessor('semanaPlaneada', {
      header: 'Sem. Planeada',
      cell: (info) => info.getValue() || '—',
    }),
    columnHelper.accessor('aprendizajeGanado', {
      header: 'Aprend. Ganado',
      cell: (info) => {
        const val = info.getValue();
        return val === 0 ? <span className={styles.zeroValue}>0</span> : val;
      },
    }),
    columnHelper.display({
      id: 'calificacion',
      header: 'Calif. %',
      cell: (info) => {
        const row = info.row.original;
        const currentPct = row.aprendizajePlaneado > 0
          ? Math.round((row.aprendizajeGanado / row.aprendizajePlaneado) * 100)
          : 0;
        return (
          <input
            key={`${row.id}-${currentPct}`}
            type="number"
            className={styles.inlineNumberInput}
            defaultValue={currentPct}
            min={0}
            max={100}
            onBlur={(e) => {
              const val = Number(e.target.value);
              if (!isNaN(val) && val !== currentPct) {
                handleCalificacionChange(row.id, val);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            }}
          />
        );
      },
    }),
    columnHelper.accessor('semanaCompletada', {
      header: 'Sem. Completada',
      cell: (info) => {
        const row = info.row.original;
        return (
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <input
              key={`${row.id}-completada-${info.getValue()}`}
              type="number"
              className={styles.inlineNumberInput}
              defaultValue={info.getValue()}
              min={0}
              title={row.congelada ? 'Actividad congelada — el alumno no puede modificarla, pero el admin sí' : undefined}
              onBlur={(e) => {
                const val = Number(e.target.value);
                if (!isNaN(val) && val !== info.getValue()) {
                  handleSemanaCompletadaChange(row.id, val);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              }}
            />
            {row.congelada && (
              <span
                className="material-icons"
                title="Congelada para el alumno"
                style={{ fontSize: 16, color: 'var(--color-asueto)' }}
              >
                lock
              </span>
            )}
          </div>
        );
      },
    }),
    columnHelper.accessor('observaciones', {
      header: 'Observaciones',
      cell: (info) => (
        <TruncatedText
          text={info.getValue()}
          lines={2}
          placeholder={<span className={styles.zeroValue}>—</span>}
          className={styles.obsCell}
        />
      ),
    }),
    columnHelper.display({
      id: 'auditLog',
      header: '',
      cell: (info) => (
        <button
          className={styles.logBtn}
          title="Ver historial de cambios"
          onClick={() => openAuditLog(info.row.original.id)}
        >
          <span className="material-icons" style={{ fontSize: 18 }}>history</span>
        </button>
      ),
      enableSorting: false,
    }),
  ];

  /* ---------- Table columns for alumno (alumno's own view) ---------- */

  const alumnoOwnColumns = [
    columnHelper.display({
      id: 'index',
      header: '#',
      cell: (info) => info.row.index + 1,
      enableSorting: false,
    }),
    columnHelper.accessor('tipo', {
      header: 'Tipo',
      cell: (info) => {
        const tipo = info.getValue();
        const config = TIPO_CHIP[tipo];
        if (!config) return tipo;
        return (
          <span
            className={styles.tipoChip}
            style={{
              '--chip-color': config.color,
              '--chip-bg': config.bg,
            } as React.CSSProperties}
          >
            {config.label}
          </span>
        );
      },
    }),
    columnHelper.accessor('nombre', {
      header: 'Actividad',
      cell: (info) => <span className={styles.nombreCell}>{info.getValue()}</span>,
    }),
    columnHelper.accessor('aprendizajePlaneado', {
      header: 'Aprend. Planeado',
      cell: (info) => info.getValue(),
    }),
    columnHelper.accessor('semanaPlaneada', {
      header: 'Sem. Planeada',
      cell: (info) => info.getValue() || '—',
    }),
    columnHelper.accessor('aprendizajeGanado', {
      header: 'Aprend. Ganado',
      cell: (info) => {
        const val = info.getValue();
        return val === 0 ? <span className={styles.zeroValue}>0</span> : val;
      },
    }),
    columnHelper.accessor('semanaCompletada', {
      header: 'Sem. Completada',
      cell: (info) => {
        const row = info.row.original;
        const isLocked = !!row.congelada;
        return (
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <input
              type="number"
              className={styles.inlineNumberInput}
              defaultValue={info.getValue()}
              min={0}
              disabled={isLocked}
              title={isLocked ? 'Congelada por el profesor' : undefined}
              onBlur={(e) => {
                const val = Number(e.target.value);
                if (!isNaN(val) && val !== info.getValue()) {
                  handleSemanaCompletadaChange(row.id, val);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              }}
            />
            {isLocked && (
              <span
                className="material-icons"
                title="Congelada por el profesor"
                style={{ fontSize: 16, color: 'var(--color-warning, #b58900)' }}
              >
                lock
              </span>
            )}
          </div>
        );
      },
    }),
    columnHelper.accessor('observaciones', {
      header: 'Observaciones',
      cell: (info) => (
        <TruncatedText
          text={info.getValue()}
          lines={2}
          placeholder={<span className={styles.zeroValue}>—</span>}
          className={styles.obsCell}
        />
      ),
    }),
  ];

  const getAlumnoActions = (row: ActividadAlumnoData): ActionItem[] => [
    { label: 'Editar observaciones', icon: 'edit_note', onClick: () => openObsModal(row) },
  ];

  /* ---------- Table columns for competencias (admin) ---------- */

  const compColumnHelper = createColumnHelper<CompetenciaAlumnoData>();

  const adminCompColumns = [
    compColumnHelper.accessor('competencia', {
      header: 'Competencia',
      cell: (info) => {
        const row = info.row.original;
        return (
          <span>
            {info.getValue()}
            {row.esCalculada && (
              <span style={{ marginLeft: '6px', fontSize: '0.75rem', color: 'var(--color-proyecto)', fontWeight: 500 }}>(Calc.)</span>
            )}
          </span>
        );
      },
    }),
    compColumnHelper.accessor('nivel', { header: 'Nivel' }),
    ...(hayFechaIdeal ? [compColumnHelper.accessor('fechaIdealEvaluacion', {
      header: 'Fecha Ideal',
      cell: (info) => {
        const val = info.getValue();
        return val || <span className={styles.zeroValue}>—</span>;
      },
    })] : []),
    compColumnHelper.accessor('valorPeriodo1', {
      header: 'Eval. 1',
      cell: (info) => {
        const row = info.row.original;
        if (row.esCalculada) {
          const val = info.getValue();
          const label = etiquetaNivel(val);
          return label
            ? <span className={styles.evalChip} title="Calculada: MIN de dependencias">{label}</span>
            : <span className={styles.zeroValue}>Sin evaluar</span>;
        }
        return (
          <select
            className={styles.evalSelect}
            value={String(info.getValue() ?? '')}
            onChange={(e) => handleEvalChange(row.id, 'valorPeriodo1', e.target.value)}
          >
            {opcionesEvaluacion(row.admitePenalizacion).map((opt) => (
              <option key={opt.label} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        );
      },
    }),
    compColumnHelper.accessor('retroPeriodo1', {
      header: 'Retro 1',
      cell: (info) => (
        <TruncatedText
          text={info.getValue()}
          lines={2}
          placeholder={<span className={styles.zeroValue}>—</span>}
          className={styles.obsCell}
        />
      ),
    }),
    compColumnHelper.accessor('valorPeriodo2', {
      header: 'Eval. 2',
      cell: (info) => {
        const row = info.row.original;
        if (row.esCalculada) {
          const val = info.getValue();
          const label = etiquetaNivel(val);
          return label
            ? <span className={styles.evalChip} title="Calculada: MIN de dependencias">{label}</span>
            : <span className={styles.zeroValue}>Sin evaluar</span>;
        }
        return (
          <select
            className={styles.evalSelect}
            value={String(info.getValue() ?? '')}
            onChange={(e) => handleEvalChange(row.id, 'valorPeriodo2', e.target.value)}
          >
            {opcionesEvaluacion(row.admitePenalizacion).map((opt) => (
              <option key={opt.label} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        );
      },
    }),
    compColumnHelper.accessor('retroPeriodo2', {
      header: 'Retro 2',
      cell: (info) => (
        <TruncatedText
          text={info.getValue()}
          lines={2}
          placeholder={<span className={styles.zeroValue}>—</span>}
          className={styles.obsCell}
        />
      ),
    }),
    compColumnHelper.display({
      id: 'evidencias',
      header: 'Evidencias',
      cell: (info) => {
        const row = info.row.original;
        const evs = row.evidencias ?? [];
        if (evs.length === 0) return <span className={styles.zeroValue}>—</span>;
        return (
          <div className={styles.evidenciasList}>
            {evs.map((url, i) => (
              <div key={i} className={styles.evidenciaRow}>
                <a
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles.evidenciaLink}
                  title={url}
                >
                  {url.length > 40 ? url.slice(0, 40) + '...' : url}
                </a>
              </div>
            ))}
          </div>
        );
      },
      enableSorting: false,
    }),
  ];

  /* ---------- Table columns for competencias (alumno) ---------- */

  const alumnoCompColumns = [
    compColumnHelper.accessor('competencia', {
      header: 'Competencia',
      cell: (info) => {
        const row = info.row.original;
        return (
          <span>
            {info.getValue()}
            {row.esCalculada && (
              <span style={{ marginLeft: '6px', fontSize: '0.75rem', color: 'var(--color-proyecto)', fontWeight: 500 }}>(Calc.)</span>
            )}
          </span>
        );
      },
    }),
    compColumnHelper.accessor('nivel', { header: 'Nivel' }),
    ...(hayFechaIdeal ? [compColumnHelper.accessor('fechaIdealEvaluacion', {
      header: 'Fecha Ideal',
      cell: (info) => {
        const val = info.getValue();
        return val || <span className={styles.zeroValue}>—</span>;
      },
    })] : []),
    compColumnHelper.accessor('valorPeriodo1', {
      header: 'Eval. 1',
      cell: (info) => {
        const val = info.getValue();
        const label = etiquetaNivel(val);
        return label ? <span className={styles.evalChip}>{label}</span> : <span className={styles.zeroValue}>Sin evaluar</span>;
      },
    }),
    compColumnHelper.accessor('retroPeriodo1', {
      header: 'Retro 1',
      cell: (info) => (
        <TruncatedText
          text={info.getValue()}
          lines={2}
          placeholder={<span className={styles.zeroValue}>—</span>}
          className={styles.obsCell}
        />
      ),
    }),
    compColumnHelper.accessor('valorPeriodo2', {
      header: 'Eval. 2',
      cell: (info) => {
        const val = info.getValue();
        const label = etiquetaNivel(val);
        return label ? <span className={styles.evalChip}>{label}</span> : <span className={styles.zeroValue}>Sin evaluar</span>;
      },
    }),
    compColumnHelper.accessor('retroPeriodo2', {
      header: 'Retro 2',
      cell: (info) => (
        <TruncatedText
          text={info.getValue()}
          lines={2}
          placeholder={<span className={styles.zeroValue}>—</span>}
          className={styles.obsCell}
        />
      ),
    }),
    compColumnHelper.display({
      id: 'evidencias',
      header: 'Evidencias',
      cell: (info) => {
        const row = info.row.original;
        const evs = row.evidencias ?? [];
        return (
          <div className={styles.evidenciasList}>
            {evs.map((url, i) => (
              <div key={i} className={styles.evidenciaRow}>
                <a
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles.evidenciaLink}
                  title={url}
                >
                  {url.length > 40 ? url.slice(0, 40) + '...' : url}
                </a>
                <button
                  className={styles.evidenciaRemove}
                  onClick={() => handleRemoveEvidencia(row.id, i)}
                  title="Eliminar"
                >
                  &times;
                </button>
              </div>
            ))}
            <div className={styles.evidenciaAddRow}>
              <input
                type="url"
                className={styles.evidenciaInput}
                placeholder="https://..."
                value={evidenciaInputs[row.id] ?? ''}
                onChange={(e) =>
                  setEvidenciaInputs((prev) => ({ ...prev, [row.id]: e.target.value }))
                }
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleAddEvidencia(row.id);
                }}
              />
              <button
                className={styles.evidenciaAddBtn}
                onClick={() => handleAddEvidencia(row.id)}
              >
                Agregar
              </button>
            </div>
          </div>
        );
      },
      enableSorting: false,
    }),
  ];

  const getCompActions = (row: CompetenciaAlumnoData): ActionItem[] => {
    if (row.esCalculada) return [];
    return [
      { label: 'Editar retro', icon: 'edit_note', onClick: () => openCompModal(row) },
    ];
  };

  /* ---------- Derived ---------- */

  const totalPesoFinal = periodos.reduce((sum, p) => sum + p.pesoFinal, 0);

  /* ---------- Calificación acumulada actual ---------- */

  // El cálculo es el compartido (`@tc2005b/evaluacion`); aquí solo se derivan
  // las actividades faltantes de las que el propio cálculo contó.
  const { periodos: scores, calificacionActual } = calcCalificacion(
    periodos,
    hasAlumnoData ? actividadesAlumno : [],
    hasAlumnoData ? competenciasAlumno : [],
  );

  const periodoScores = scores.map((p) => ({
    ...p,
    faltantes: p.actividadesContadas
      .filter((act) => act.semanaCompletada === 0)
      .map((act) => ({
        nombre: act.nombre,
        tipo: act.tipo,
        ganado: act.aprendizajeGanado,
        planeado: act.aprendizajePlaneado,
      })),
  }));

  /* ---------- Render ---------- */

  /*
   * Al pasar de un alumno a otro no se cambia la página por el «Cargando…»:
   * la barra de navegación se quedaría sin sitio y Alt+→ dejaría de responder
   * justo mientras carga.
   */
  const navegando = !isAlumno && !!alumnoId && companeros.length > 1;
  const teclaAlt = /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌥' : 'Alt';

  if (loading && !navegando) {
    return (
      <div className={styles.page}>
        <h1 className={styles.pageTitle}>Malla de Evaluación</h1>
        <p>Cargando...</p>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <h1 className={styles.pageTitle}>Malla de Evaluación</h1>
        {!isAlumno && alumnoId && (
          <DashButton variant="outline" onClick={handleExportXlsx} disabled={exporting || loadingCompetencias}>
            <span className="material-icons" style={{ fontSize: 18 }}>file_download</span>
            {exporting ? 'Exportando...' : 'Exportar XLSX'}
          </DashButton>
        )}
      </div>
      {navegando && (
        <nav className={styles.alumnoNav} aria-label="Cambiar de alumno">
          <button
            type="button"
            className={styles.alumnoNavBtn}
            onClick={() => irAAlumno(anterior)}
            disabled={!anterior}
            title={`Alumno anterior (${teclaAlt} + ←)`}
          >
            <span className="material-icons" style={{ fontSize: 20 }}>chevron_left</span>
            <span className={styles.alumnoNavNombre}>{anterior?.name ?? 'Anterior'}</span>
          </button>
          <div className={styles.alumnoNavCentro}>
            <span className={styles.alumnoNavPos}>
              {posicion >= 0 ? `${posicion + 1} de ${companeros.length}` : `${companeros.length} alumnos`}
            </span>
            <span className={styles.alumnoNavAtajo}>
              <kbd>{teclaAlt}</kbd> + <kbd>←</kbd> <kbd>→</kbd>
              {guardando > 0 && <span className={styles.alumnoNavGuardando}> · Guardando…</span>}
            </span>
          </div>
          <button
            type="button"
            className={`${styles.alumnoNavBtn} ${styles.alumnoNavBtnSiguiente}`}
            onClick={() => irAAlumno(siguiente)}
            disabled={!siguiente}
            title={`Alumno siguiente (${teclaAlt} + →)`}
          >
            <span className={styles.alumnoNavNombre}>{siguiente?.name ?? 'Siguiente'}</span>
            <span className="material-icons" style={{ fontSize: 20 }}>chevron_right</span>
          </button>
        </nav>
      )}
      {hasAlumnoData && alumnoInfo && (
        <p style={{ margin: 0, fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
          Alumno: <strong>{alumnoInfo.name}</strong> ({alumnoInfo.email})
        </p>
      )}

      {error && <div className={styles.error}>{error}</div>}

      {/* Calificación Final overview */}
      {periodos.length > 0 && (
        <div className={styles.finalCard}>
          <div className={styles.finalHeader}>
            <span className="material-icons" style={{ fontSize: '20px' }}>functions</span>
            <h2 className={styles.finalTitle}>Calificación Final</h2>
          </div>
          <div className={styles.finalFormula}>
            <span className={styles.finalFormulaText}>
              Final ={' '}
              {periodos.map((p, i) => (
                <span key={i}>
                  {i > 0 && ' + '}
                  <strong>{p.nombre || `P${i + 1}`}</strong> × {p.pesoFinal}%
                </span>
              ))}
            </span>
          </div>
          <div className={styles.finalWeightsRow}>
            {periodos.map((p, i) => {
              const totals = getActividadesTotals(p, i);
              return (
                <div key={i} className={styles.finalWeightItem}>
                  <span className={styles.finalWeightName}>{p.nombre || `P${i + 1}`}</span>
                  <span className={styles.finalWeightValue}>{p.pesoFinal}%</span>
                  <span className={styles.finalWeightDetail}>
                    Comp. {p.pesoCompetencias}% ({p.competencias.length} sel.)
                    {' · '}
                    Act. {p.pesoActividades}% ({totals.totalPoints} pts)
                  </span>
                </div>
              );
            })}
            <div className={styles.finalWeightTotal}>
              <span className={styles.finalWeightName}>Total</span>
              <span className={totalPesoFinal === 100 ? styles.finalWeightOk : styles.finalWeightError}>
                {totalPesoFinal}%
              </span>
              {totalPesoFinal !== 100 && (
                <span className={styles.finalWeightWarn}>Debe sumar 100%</span>
              )}
            </div>
          </div>
          <div className={styles.finalDesglose}>
            {periodos.map((p, i) => (
              <div key={i} className={styles.finalDesgloseItem}>
                <span className={styles.finalDesgloseName}>{p.nombre || `P${i + 1}`}</span>
                <span className={styles.finalDesgloseFormula}>
                  = Competencias × {p.pesoCompetencias}% + Actividades × {p.pesoActividades}%
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Calificación acumulada actual */}
      {hasAlumnoData && periodos.length > 0 && (
        <div className={styles.currentGradeCard}>
          <div className={styles.currentGradeHeader}>
            <span className="material-icons" style={{ fontSize: '20px' }}>trending_up</span>
            <h3 className={styles.currentGradeTitle}>Calificación Acumulada Actual</h3>
            <span className={styles.currentGradeValue}>
              {calificacionActual.toFixed(1)}
            </span>
          </div>
          <div className={styles.currentGradeBreakdown}>
            {periodoScores.map((ps, i) => (
              <div key={i} className={styles.currentGradePeriodo}>
                <div className={styles.currentGradePeriodoHeader}>
                  <span className={styles.currentGradePeriodoName}>{ps.nombre}</span>
                  <span className={styles.currentGradePeriodoPercent}>
                    {ps.periodoScore.toFixed(1)}%
                  </span>
                </div>
                <span className={styles.currentGradePoints}>
                  Aprendizaje: {ps.totalGanado} / {ps.totalPlaneado} pts
                </span>
                {ps.faltantes.length > 0 && (
                  <details className={styles.faltantesDetails}>
                    <summary className={styles.faltantesSummary}>
                      {ps.faltantes.length} actividad(es) incompleta(s)
                    </summary>
                    <ul className={styles.faltantesList}>
                      {ps.faltantes.map((f, j) => (
                        <li key={j}>
                          <span className={styles.faltanteTipo}>{TIPO_CHIP[f.tipo as ActividadTipo]?.label ?? f.tipo}</span>
                          {f.nombre} — {f.ganado}/{f.planeado} pts
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
                <div className={styles.currentGradeDetails}>
                  <span>Act: {ps.actScore.toFixed(1)}% × {periodos[i].pesoActividades}%</span>
                  <span>Comp: {ps.compScore.toFixed(1)}% × {periodos[i].pesoCompetencias}%</span>
                </div>
                {/* Sin esta línea la nota baja 30 puntos y el desglose de arriba
                    no cuadra: el lector suma los dos factores y le sale otra cosa. */}
                {ps.penalizaciones > 0 && (
                  <div className={styles.penalizacionAviso}>
                    − {ps.puntosPenalizados} pts por {ps.penalizaciones}{' '}
                    {ps.penalizaciones === 1 ? 'competencia' : 'competencias'} en{' '}
                    <strong>{PENALIZACION_LABEL}</strong> ({ps.periodoScoreBruto.toFixed(1)} →{' '}
                    {ps.periodoScore.toFixed(1)})
                  </div>
                )}
                <div className={styles.currentGradeBar}>
                  <div
                    className={styles.currentGradeBarFill}
                    style={{ width: `${Math.min(ps.periodoScore, 100)}%` }}
                  />
                </div>
                <span className={styles.currentGradePeriodoScore}>
                  {ps.periodoScore.toFixed(1)} × {ps.pesoFinal}% = {((ps.periodoScore * ps.pesoFinal) / 100).toFixed(1)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Con una sola pestaña con contenido no se pinta la barra: una pestaña
          suelta no es una elección, es un rótulo que ocupa sitio. */}
      {!soloCompetencias && !soloActividades && (
        <div className={styles.tabs}>
          {!soloCompetencias && (
            <button
              className={`${styles.tab} ${activeTab === 'actividades' ? styles.tabActive : ''}`}
              onClick={() => setActiveTab('actividades')}
            >
              Actividades
            </button>
          )}
          {!soloActividades && (
            <button
              className={`${styles.tab} ${activeTab === 'competencias' ? styles.tabActive : ''}`}
              onClick={() => setActiveTab('competencias')}
            >
              Competencias
            </button>
          )}
        </div>
      )}

      {/* Tab panel */}
      <div className={styles.tabPanel}>
        {/* Actividades tab — admin viewing alumno */}
        {activeTab === 'actividades' && !isAlumno && alumnoId && (
          loading ? (
            <p>Cargando actividades...</p>
          ) : (
          <AdminTable
            title={`Actividades del Alumno${alumnoInfo ? ` — ${alumnoInfo.name}` : ''}`}
            columns={adminAlumnoColumns}
            data={actividadesAlumno}
            searchPlaceholder="Buscar actividad..."
            emptyMessage="No hay actividades de evaluación para este alumno"
            pagination={false}
            actions={getAlumnoActions}
            initialSorting={[{ id: 'semanaPlaneada', desc: false }]}
          />
          )
        )}
        {/* Actividades tab — alumno viewing own */}
        {activeTab === 'actividades' && isAlumno && (
          <AdminTable
            title={`Mis Actividades${alumnoInfo ? ` — ${alumnoInfo.name}` : ''}`}
            columns={alumnoOwnColumns}
            data={actividadesAlumno}
            searchPlaceholder="Buscar actividad..."
            emptyMessage="No hay actividades de evaluación asignadas"
            pagination={false}
            initialSorting={[{ id: 'semanaPlaneada', desc: false }]}
          />
        )}
        {/* Actividades tab — no alumno context */}
        {activeTab === 'actividades' && !isAlumno && !alumnoId && (
          <div className={styles.placeholder}>
            <span className="material-icons" style={{ fontSize: '48px', opacity: 0.4 }}>assignment</span>
            <p>Panel de actividades — próximamente</p>
          </div>
        )}

        {/* Competencias tab — admin viewing alumno */}
        {activeTab === 'competencias' && !isAlumno && alumnoId && (
          loadingCompetencias ? (
            <p>Cargando competencias...</p>
          ) : (
            <>
            {competenciasEvaluables.length > 0 && (
              <details className={styles.grupal}>
                <summary className={styles.grupalSummary}>
                  <span className="material-icons" style={{ fontSize: 20 }}>groups</span>
                  Evaluar a todo el grupo
                  <span className={styles.grupalHint}>para competencias que se evalúan en equipo</span>
                </summary>
                <div className={styles.grupalForm}>
                  <label className={`${styles.grupalCampo} ${styles.grupalCompetencia}`}>
                    <span>Competencia</span>
                    <select
                      className={styles.evalSelect}
                      value={grupal.competenciaId}
                      onChange={(e) => setGrupal((g) => ({ ...g, competenciaId: e.target.value }))}
                    >
                      <option value="">Elige una competencia…</option>
                      {competenciasEvaluables.map((c) => (
                        <option key={c.competenciaId} value={c.competenciaId}>{c.competencia}</option>
                      ))}
                    </select>
                  </label>
                  <label className={styles.grupalCampo}>
                    <span>Evaluación</span>
                    <select
                      className={styles.evalSelect}
                      value={grupal.periodo}
                      onChange={(e) => setGrupal((g) => ({ ...g, periodo: e.target.value as CampoValor }))}
                    >
                      <option value="valorPeriodo1">Eval. 1</option>
                      <option value="valorPeriodo2">Eval. 2</option>
                    </select>
                  </label>
                  <label className={styles.grupalCampo}>
                    <span>Nivel</span>
                    {/* Sin la sanción: es individual y con motivo propio. */}
                    <select
                      className={styles.evalSelect}
                      value={grupal.valor}
                      onChange={(e) => setGrupal((g) => ({ ...g, valor: e.target.value }))}
                    >
                      {EVALUACION_OPTIONS.map((opt) => (
                        <option key={opt.label} value={opt.value}>{opt.label}</option>
                      ))}
                    </select>
                  </label>
                  <label className={`${styles.grupalCampo} ${styles.grupalRetro}`}>
                    <span>Comentario <em>(opcional: vacío deja el de cada alumno)</em></span>
                    <textarea
                      className={styles.grupalTextarea}
                      rows={3}
                      value={grupal.retro}
                      onChange={(e) => setGrupal((g) => ({ ...g, retro: e.target.value }))}
                      placeholder="Retroalimentación para todo el equipo…"
                    />
                  </label>
                  <div className={styles.grupalAcciones}>
                    <DashButton
                      onClick={handleAsignarGrupal}
                      disabled={!grupal.competenciaId || asignandoGrupal}
                    >
                      <span className="material-icons" style={{ fontSize: 18 }}>group_add</span>
                      {asignandoGrupal
                        ? 'Asignando…'
                        : companeros.length > 0 ? `Asignar a los ${companeros.length} alumnos` : 'Asignar a todos'}
                    </DashButton>
                  </div>
                </div>
              </details>
            )}
            <AdminTable
              title={`Competencias del Alumno${alumnoInfo ? ` — ${alumnoInfo.name}` : ''}`}
              columns={adminCompColumns}
              data={competenciasAlumno}
              searchPlaceholder="Buscar competencia..."
              emptyMessage="No hay competencias asignadas a este alumno"
              pagination={false}
              actions={getCompActions}
            />
            </>
          )
        )}
        {/* Competencias tab — alumno viewing own */}
        {activeTab === 'competencias' && isAlumno && (
          loadingCompetencias ? (
            <p>Cargando competencias...</p>
          ) : (
            <>
              {/* Indicaciones block — colapsable, forzar lectura la primera vez */}
              {indicaciones.length > 0 && (
                <div className={`${styles.indicacionesBlock} ${!indicacionesLeidas ? styles.indicacionesUnread : ''}`}>
                  <button
                    type="button"
                    className={styles.indicacionesToggle}
                    onClick={() => {
                      const willOpen = !indicacionesOpen;
                      setIndicacionesOpen(willOpen);
                      if (willOpen && !indicacionesLeidas) {
                        setIndicacionesLeidas(true);
                        localStorage.setItem(`indicaciones-leidas-${grupoId}`, 'true');
                      }
                    }}
                  >
                    <span className="material-icons" style={{ fontSize: '18px' }}>
                      {indicacionesOpen ? 'expand_less' : 'expand_more'}
                    </span>
                    <span className="material-icons" style={{ fontSize: '18px' }}>info</span>
                    <strong>Indicaciones — leer antes de evaluar</strong>
                    {!indicacionesLeidas && (
                      <span className={styles.indicacionesBadge}>Sin leer</span>
                    )}
                  </button>
                  {indicacionesOpen && (
                    <ul className={styles.indicacionesList}>
                      {indicaciones.map((ind) => (
                        <li key={ind.id} className={styles.indicacionItem}>
                          {ind.descripcion}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
              <AdminTable
                title={`Mis Competencias${alumnoInfo ? ` — ${alumnoInfo.name}` : ''}`}
                columns={alumnoCompColumns}
                data={competenciasAlumno}
                searchPlaceholder="Buscar competencia..."
                emptyMessage="No hay competencias asignadas"
                pagination={false}
              />
            </>
          )
        )}
        {/* Competencias tab — no alumno context */}
        {activeTab === 'competencias' && !isAlumno && !alumnoId && (
          <div className={styles.placeholder}>
            <span className="material-icons" style={{ fontSize: '48px', opacity: 0.4 }}>school</span>
            <p>Panel de competencias — próximamente</p>
          </div>
        )}
      </div>

      {/* Modal for editing observaciones (admin only) */}
      <Modal
        isOpen={showObsModal}
        onClose={closeObsModal}
        title={`Observaciones — ${obsItem?.nombre ?? ''}`}
      >
        <div className={styles.form}>
          <label className={styles.formLabel}>
            Observaciones
            <textarea
              className={styles.formTextarea}
              value={obsText}
              onChange={(e) => setObsText(e.target.value)}
              placeholder="Escribe observaciones sobre esta actividad..."
            />
          </label>
          <div className={styles.formActions}>
            <DashButton variant="outline" onClick={closeObsModal}>
              Cancelar
            </DashButton>
            <DashButton onClick={handleSaveObs} disabled={savingObs}>
              {savingObs ? 'Guardando...' : 'Guardar'}
            </DashButton>
          </div>
        </div>
      </Modal>

      {/* Modal for editing competencia retro (admin only) */}
      <Modal
        isOpen={showCompModal}
        onClose={closeCompModal}
        title={`Retroalimentación — ${compItem?.competencia ?? ''}`}
      >
        <div className={styles.form}>
          <label className={styles.formLabel}>
            Retroalimentación Periodo 1
            <textarea
              className={styles.formTextarea}
              value={compForm.retroPeriodo1}
              onChange={(e) => setCompForm({ ...compForm, retroPeriodo1: e.target.value })}
              placeholder="Retroalimentación del periodo 1..."
            />
          </label>
          <label className={styles.formLabel}>
            Retroalimentación Periodo 2
            <textarea
              className={styles.formTextarea}
              value={compForm.retroPeriodo2}
              onChange={(e) => setCompForm({ ...compForm, retroPeriodo2: e.target.value })}
              placeholder="Retroalimentación del periodo 2..."
            />
          </label>
          <div className={styles.formActions}>
            <DashButton variant="outline" onClick={closeCompModal}>
              Cancelar
            </DashButton>
            <DashButton onClick={handleSaveComp} disabled={savingComp}>
              {savingComp ? 'Guardando...' : 'Guardar'}
            </DashButton>
          </div>
        </div>
      </Modal>
      {logModalActId && (
        <Modal isOpen onClose={() => setLogModalActId(null)} title="Historial de cambios">
          <div className={styles.logModal}>
            {loadingLogs ? (
              <p className={styles.logEmpty}>Cargando...</p>
            ) : auditLogs.length === 0 ? (
              <p className={styles.logEmpty}>No hay cambios registrados</p>
            ) : (
              <ul className={styles.logList}>
                {auditLogs.map((log: any) => {
                  const date = new Date(log.createdAt?.iso ?? log.createdAt);
                  const dateStr = date.toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric' });
                  const timeStr = date.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });
                  return (
                    <li key={log.id} className={styles.logEntry}>
                      <div className={styles.logHeader}>
                        <span className={styles.logUser}>
                          <span className="material-icons" style={{ fontSize: 14 }}>
                            {log.rol === 'admin' ? 'admin_panel_settings' : 'person'}
                          </span>
                          {log.usuarioNombre} ({log.rol})
                        </span>
                        <span className={styles.logDate}>{dateStr} {timeStr}</span>
                      </div>
                      <div className={styles.logAction}>{log.accion}</div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </Modal>
      )}
      {toast && <div className={styles.toast}>{toast}</div>}
    </div>
  );
}
