import { Fragment, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import type { CSSProperties } from 'react';
import { useArrastre } from '../../../../hooks/useArrastre';
import { useParams, Link, useSearchParams } from 'react-router';
import { useAuth } from '../../../../context/AuthContext';
import Icon from '../../atoms/Icon/Icon';
import DashButton from '../../atoms/DashButton/DashButton';
import Modal from '../../atoms/Modal/Modal';
import SelectorPregunta from '../../organisms/SelectorPregunta/SelectorPregunta';
import SelectorAlumno from '../../organisms/SelectorAlumno/SelectorAlumno';
import BitacoraDiaModal from '../../organisms/BitacoraDiaModal/BitacoraDiaModal';
import AsignarCitaModal from '../../organisms/AsignarCitaModal/AsignarCitaModal';
import SaltoProyeccion from '../../organisms/SaltoProyeccion/SaltoProyeccion';
import PanelAsesorias from '../../organisms/PanelAsesorias/PanelAsesorias';
import ListaEvidencias from '../../molecules/ListaEvidencias/ListaEvidencias';
import TagIntento from '../../atoms/TagIntento/TagIntento';
import EvaluacionIntento, {
  type CambioEvaluacion, type CompetenciaDeMalla,
} from '../../molecules/EvaluacionIntento/EvaluacionIntento';
import AbrirDiasModal, { type FilaPlan } from '../../organisms/AbrirDiasModal/AbrirDiasModal';
import {
  aplicarAsignaciones, ajustarUso, faseProyeccion, formatearDuracion, quitarAsignaciones,
  repartirPreguntas, resumenPregunta,
} from '../../../../utils/preguntas';
import type {
  AlumnoConPregunta, CompetenciaEnBanco, DuracionConfig, EstadoProyeccion, FaseProyeccion,
  Pregunta, PreguntaAsignacion, Proyeccion,
} from '../../../../types/preguntas';
import { confirmar } from '../../../../utils/dialogos';
import {
  claveFecha, diaDelMes, diaMasProximo, diaSemanaCorto, esHoy, fechaConDia, fechaLarga,
  fechaYHora, hora, intentoTerminado, mesCorto, rangoHoras,
  HORAS_ANTELACION_EVIDENCIA, problemaDeEvidencias,
} from '../../../../utils/agenda';
import type { Agenda, CitaProfesor, DiaProfesor, Evidencia } from '../../../../types/agenda';
import styles from './PreguntasGrupoPage.module.css';
import '../../../../styles/contenido-render.css';

const API_BASE = '/api';
const SIN_COMPETENCIA = 'sin-competencia';
/** Prefijo de la zona de soltar de un chip de día, para distinguirla de una hora. */
const ZONA_DIA = 'dia:';
/** Espejo de `MAX_INTENTOS` del API: hasta dos entrevistas por competencia. */
const MAX_INTENTOS = 2;

/**
 * Cuántos matices tiene la paleta de competencias (`--tinte-competencia-N` en
 * `variables.css`). La competencia se lleva el suyo por su POSICIÓN en el
 * catálogo de la materia, para que el mapa de intentos se lea sin descifrar el
 * nombre recortado de cada chip.
 *
 * Por posición y no por id: así el mismo catálogo da siempre los mismos colores
 * —el profesor se aprende que el primero es azul— sin guardar nada, y una
 * materia con más de seis competencias repite matiz en vez de quedarse sin
 * color, que es lo de menos cuando ya hay siete chips en la fila.
 */
const TINTES_COMPETENCIA = 6;
/**
 * Cada cuánto se relee lo que hay proyectado. Mucho más espaciado que en la
 * pantalla proyectada porque aquí el panel es quien MANDA: lo suyo lo pinta al
 * pulsar y lo confirma la respuesta del PUT, así que esto solo cubre el caso de
 * tener el panel abierto en dos sitios. Y las dos pantallas comparten servidor:
 * sondear de más aquí le quita sitio a la que sí lo necesita.
 */
const PERIODO_SONDEO = 5000;
/** Cada cuánto se repinta el reloj del mando. */
const PERIODO_RELOJ = 250;

/** Dónde se recuerda si el mando flotante quedó desplegado. */
const CLAVE_MANDO_ABIERTO = 'preguntas.mandoAbierto';

function mensajeDeError(e: unknown, porDefecto: string): string {
  return e instanceof Error && e.message ? e.message : porDefecto;
}

/**
 * «STC0203. Diseño de componentes de software» → «STC0203».
 *
 * Para el selector del mando, donde el nombre entero no cabe y lo único que hace
 * falta es distinguir una competencia de la otra.
 */
function codigoCompetencia(nombre: string | null | undefined): string {
  return (nombre ?? '').split('.')[0].trim();
}

type Vista = 'alumnos' | 'preguntas' | 'agenda' | 'asesorias';

/**
 * La asignación de ESE intento de la cita, buscada en el roster por hueco
 * —competencia × intento— y no por el `asignacionId` que trae la cita: ese id
 * lo resolvió el servidor al servir la agenda y se queda atrás en cuanto se
 * reasigna algo. El roster sí se actualiza en el acto.
 */
function asignacionDeCita(cita: CitaProfesor, alumno: AlumnoConPregunta | null) {
  return alumno && cita.competencia
    ? alumno.asignaciones.find((x) => x.hueco === `${cita.competencia!.id}::${cita.intento}`) ?? null
    : null;
}

/**
 * Evaluado = ESE intento tiene pregunta y su periodo de la malla ya tiene retro
 * (o un nivel que no sea el 0 con el que nace). Sin malla, la única huella que
 * queda es la nota.
 */
function citaEvaluada(
  cita: CitaProfesor, asignacion: ReturnType<typeof asignacionDeCita>,
): boolean {
  return !!asignacion?.pregunta && (cita.evaluadaEnMalla ?? !!asignacion.nota?.trim());
}

/** Cómo se llama cada fase en el mando. En la pantalla proyectada no se escribe. */
const ETIQUETA_FASE: Record<FaseProyeccion, string> = {
  'sin-pregunta': 'Sin pregunta',
  espera: 'Por iniciar',
  corriendo: 'En curso',
  // El reloj ya está a cero pero la pregunta sigue puesta unos segundos.
  gracia: 'Se acabó el tiempo',
  finalizada: 'Finalizada',
  detenida: 'Detenida',
};

/**
 * Roster de PREGUNTAS de un grupo: a quién le toca qué.
 *
 * La regla que manda sobre el diseño: **una pregunta por competencia, alumno e
 * intento**. Cada competencia admite hasta dos entrevistas, así que cada alumno
 * tiene `competencias × 2` huecos.
 *
 * Competencia e intento no son filtros: son el MODO de trabajo. Con «todas» se
 * ve el mapa del grupo de un vistazo —cuántos huecos lleva llenos cada alumno en
 * cada competencia— y al elegir competencia + intento se trabaja en ese hueco
 * concreto (nota, proyectar, marcar como hecha). Sin ese corte, una tabla con
 * una columna por competencia y por intento no cabe en la pantalla.
 *
 * Repetir una pregunta está permitido —en el grupo y entre grupos—, así que el
 * reparto puede reciclar el banco y nadie se queda sin. Lo que sí se enseña es a
 * cuántos se la has puesto ya, para poder variar a propósito.
 *
 * De ahí la segunda vista, **Por pregunta**: leer el enunciado entero y decidir
 * a quién le va es el orden en que el profesor piensa cuando personaliza, y al
 * revés obligaba a abrir el banco en otra pestaña.
 */
export default function PreguntasGrupoPage() {
  const { id: grupoId } = useParams<{ id: string }>();
  const { sessionToken } = useAuth();
  // Bitácora del día abierta: `hueco` null = todo el día; con hueco, solo ese.
  const [bitacora, setBitacora] = useState<{ hueco: string | null } | null>(null);

  const [habilitado, setHabilitado] = useState(true);
  const [alumnos, setAlumnos] = useState<AlumnoConPregunta[]>([]);
  const [preguntas, setPreguntas] = useState<Pregunta[]>([]);
  const [competencias, setCompetencias] = useState<CompetenciaEnBanco[]>([]);
  const [duracion, setDuracion] = useState<DuracionConfig | null>(null);
  /** El manual de competencias del grupo, tal como está guardado. */
  const [manualUrl, setManualUrl] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');

  const [vista, setVista] = useState<Vista>('agenda');
  const [competenciaActiva, setCompetenciaActiva] = useState<string | null>(null);
  const [intentoActivo, setIntentoActivo] = useState(1);
  const [soloSinAsignar, setSoloSinAsignar] = useState(false);
  const [busqueda, setBusqueda] = useState('');
  const [busquedaPregunta, setBusquedaPregunta] = useState('');

  /**
   * Cuántos guardados hay en vuelo. Es un contador y no un booleano porque
   * repartir manda uno solo pero el profesor puede encadenar clics, y con un
   * booleano el primero en volver desbloquearía mientras el segundo sigue.
   *
   * Mientras haya alguno, el selector no admite clics: dos altas solapadas
   * calculan su hueco con un estado que el servidor todavía no ha visto, y lo
   * que queda guardado no es lo que se ve.
   */
  const [guardando, setGuardando] = useState(0);
  const [editandoDuracion, setEditandoDuracion] = useState(false);
  const [duracionBorrador, setDuracionBorrador] = useState('');

  // Hueco que se está llenando: alumno + competencia.
  // Se guarda el ID y no el alumno: el modal se queda abierto mientras se
  // asigna, así que tiene que repintarse con lo que el alumno tiene AHORA y no
  // con la copia de cuando se abrió.
  const [eligiendoPara, setEligiendoPara] = useState<
    { alumnoId: string; competenciaId: string; intentoFijo: number | null } | null
  >(null);
  // Camino inverso: pregunta elegida, falta el alumno.
  const [eligiendoAlumno, setEligiendoAlumno] = useState<Pregunta | null>(null);
  // Notas de TODOS los intentos de un alumno. Con «todas» las competencias no
  // hay columna de nota donde escribirlas —serían cuatro por fila—, y son justo
  // lo que se relee antes de la segunda entrevista.
  const [notasDe, setNotasDe] = useState<string | null>(null);
  /**
   * La malla del alumno que está abierto en las notas, para poder evaluar el
   * intento sin salir de ahí. Se pide al abrir el modal y no con el resto de la
   * pantalla: es de UN alumno, y la mayoría de las veces el modal ni se abre.
   *
   * Vacía significa «este grupo no evalúa competencias» —el módulo apagado, o
   * la malla sin crear— y entonces la conexión sencillamente no aparece: las
   * dos mitades son opcionales y ninguna presupone a la otra.
   */
  const [mallaAlumno, setMallaAlumno] = useState<CompetenciaDeMalla[]>([]);
  const [historialDe, setHistorialDe] = useState<AlumnoConPregunta | null>(null);
  const [historial, setHistorial] = useState<PreguntaAsignacion[]>([]);
  /**
   * Lo que hay en la pantalla proyectada. El panel es el MANDO: escribe aquí y
   * la otra pantalla —que suele estar en otro aparato— lo lee del servidor.
   */
  const [proyeccion, setProyeccion] = useState<Proyeccion | null>(null);
  const [ahora, setAhora] = useState(() => Date.now());
  /** `serverNow - Date.now()`: el reloj del mando no es el del servidor. */
  const desfaseRef = useRef(0);
  /**
   * La agenda: los días que el profesor abre y las citas que los alumnos
   * reservan. El reparto de preguntas puede hacerse semanas antes, pero el ORDEN
   * de la proyección lo deciden los alumnos al apuntarse.
   */
  const [agenda, setAgenda] = useState<Agenda | null>(null);
  /** El hueco libre que el profesor pulsó para apuntar a alguien a mano. */
  const [asignandoEn, setAsignandoEn] = useState<string | null>(null);
  const [asignandoCita, setAsignandoCita] = useState(false);
  /**
   * El traslado que está en vuelo: de quién, a qué hueco y de qué día.
   *
   * No vale mirar `arrastrando`: al soltar, el gesto TERMINA y ese estado se
   * vacía, así que la señal de «se está guardando» no llegaba a pintarse ni un
   * fotograma. Con esto las dos filas —la que suelta y la que recibe— lo dicen
   * hasta que la agenda vuelve del servidor.
   */
  const [moviendo, setMoviendo] = useState<
    { citaId: string; diaId: string; destino: string; quien: string } | null
  >(null);
  /** Lo último que se movió bien. Se enseña hasta el siguiente gesto. */
  const [movida, setMovida] = useState<string | null>(null);
  // `?dia=<id>` abre ese día de entrevistas (lo usa «Mi agenda»).
  const [searchParams] = useSearchParams();
  const diaPedido = searchParams.get('dia');
  const [diaActivo, setDiaActivo] = useState<string | null>(diaPedido);
  /** La cita cuyas evidencias se están mirando. */
  const [evidenciasDe, setEvidenciasDe] = useState<CitaProfesor | null>(null);
  /**
   * Las notas, tapadas.
   *
   * El modal se abre con la clase delante y a veces con el proyector puesto: lo
   * que el profesor apuntó de un alumno no tiene por qué verse. Tapadas, además,
   * el enunciado cabe entero, que es lo que hace falta para leer la pregunta.
   */
  const [notasVisibles, setNotasVisibles] = useState(true);
  /**
   * El enunciado en el mando. Abierto por defecto —es lo que el profesor
   * necesita leer mientras el alumno contesta—, pero plegable: a veces el
   * portátil también se ve desde la clase y no conviene adelantar la pregunta
   * antes de pulsar «Iniciar».
   */
  const [preguntaEnMando, setPreguntaEnMando] = useState(true);
  /** El manual de competencias del grupo, mientras se edita. */
  const [editandoManual, setEditandoManual] = useState(false);
  const [manualBorrador, setManualBorrador] = useState('');
  const [guardandoManual, setGuardandoManual] = useState(false);
  /**
   * Las preguntas de los intentos que todavía no han pasado.
   *
   * El modal se le enseña al alumno para darle la retroalimentación, y si tiene
   * el primer intento el 2 y el segundo el 4, el día 3 no puede ver la pregunta
   * del 4: se le estaría adelantando. Aparte de las notas a propósito —son dos
   * cosas distintas y a veces hace falta tapar solo una—.
   */
  const [pendientesVisibles, setPendientesVisibles] = useState(true);
  const [creandoDia, setCreandoDia] = useState(false);
  const [guardandoDias, setGuardandoDias] = useState(false);
  /**
   * Los huecos cuyo cierre está en vuelo. Es un conjunto y no uno solo porque
   * cerrar un rato son varios candados seguidos, y hay que poder picarlos de
   * golpe: cada fila dice por su cuenta que ya recibieron su petición.
   */
  const [huecosEnVuelo, setHuecosEnVuelo] = useState<Set<string>>(new Set());
  /** Cuántas peticiones de hueco quedan vivas, para recargar UNA vez al final. */
  const enVuelo = useRef(0);

  /** La pestaña proyectada, para volver a ella en vez de abrir otra. */
  const ventanaRef = useRef<Window | null>(null);
  /**
   * El profesor picó un día a mano: a partir de ahí no se le mueve solo.
   *
   * Sin esto, cualquier recarga de la agenda —cerrar un hueco, mover una cita—
   * le devolvería al día de hoy mientras está mirando el de la semana que viene.
   */
  const elegidoAMano = useRef(!!diaPedido);
  /** La tira de días, para traer a la vista el que se elige solo. */
  const tiraDias = useRef<HTMLDivElement | null>(null);
  /**
   * La ventana flotante del mando, desplegada o plegada en su botón.
   *
   * Se recuerda entre visitas: quien la pliega para calificar con la tabla
   * entera a la vista no quiere encontrársela abierta en cada recarga. La
   * primera vez, abierta: quien entra con algo proyectado viene a manejarlo.
   */
  const [mandoAbierto, setMandoAbiertoEstado] = useState(() => {
    try {
      return localStorage.getItem(CLAVE_MANDO_ABIERTO) !== '0';
    } catch {
      return true;
    }
  });
  const setMandoAbierto = useCallback((valor: boolean | ((v: boolean) => boolean)) => {
    setMandoAbiertoEstado((antes) => {
      const despues = typeof valor === 'function' ? valor(antes) : valor;
      try {
        localStorage.setItem(CLAVE_MANDO_ABIERTO, despues ? '1' : '0');
      } catch {
        // Sin almacenamiento —ventana privada—, se recuerda solo en esta visita.
      }
      return despues;
    });
  }, []);
  /** El botón del mando, para devolverle el foco al plegar con Escape. */
  const botonMandoRef = useRef<HTMLButtonElement | null>(null);
  /**
   * Qué orden está en vuelo. El mando escribe en el servidor y la pantalla que
   * cambia está en otro aparato, así que sin esto pulsar «Iniciar» parece no
   * hacer nada durante la ida y la vuelta —y el profesor vuelve a pulsar—.
   */
  const [mandando, setMandando] = useState<EstadoProyeccion | 'mover' | null>(null);

  const headers = useMemo<Record<string, string>>(() => ({
    'Content-Type': 'application/json',
    'x-session-token': sessionToken ?? '',
  }), [sessionToken]);

  const fetchTodo = useCallback(async () => {
    if (!grupoId) return;
    try {
      setLoading(true);
      const res = await fetch(`${API_BASE}/admin/grupos/${grupoId}/preguntas`, {
        headers: { 'x-session-token': sessionToken ?? '' },
      });
      if (!res.ok) throw new Error('Error al cargar las preguntas del grupo');
      const data = await res.json() as {
        habilitado?: boolean;
        alumnos?: AlumnoConPregunta[];
        preguntas?: Pregunta[];
        competencias?: CompetenciaEnBanco[];
        duracion?: DuracionConfig;
        manualUrl?: string;
      };
      setHabilitado(data.habilitado !== false);
      setAlumnos(data.alumnos ?? []);
      setPreguntas(data.preguntas ?? []);
      setCompetencias(data.competencias ?? []);
      setDuracion(data.duracion ?? null);
      setManualUrl(data.manualUrl ?? '');
    } catch (err: unknown) {
      setError(mensajeDeError(err, 'Error al cargar las preguntas del grupo'));
    } finally {
      setLoading(false);
    }
  }, [grupoId, sessionToken]);

  useEffect(() => { fetchTodo(); }, [fetchTodo]);

  const cargarAgenda = useCallback(async () => {
    if (!grupoId) return;
    try {
      const res = await fetch(`${API_BASE}/admin/grupos/${grupoId}/agenda-entrevistas`, {
        headers: { 'x-session-token': sessionToken ?? '' },
      });
      if (!res.ok) return;
      const data = await res.json() as Agenda;
      setAgenda(data);
      // El día que toca: el más próximo que no haya terminado, por HORA. Se
      // vuelve a decidir en cada recarga mientras el profesor no haya picado
      // uno: su pestaña se queda abierta toda la mañana, y cuando el día de hoy
      // se acaba lo que quiere ver es el siguiente, no el que ya pasó.
      setDiaActivo((actual) => (elegidoAMano.current && actual
        ? actual
        : diaMasProximo(data.dias) ?? actual));
    } catch {
      setError('No se pudo cargar la agenda de entrevistas');
    }
  }, [grupoId, sessionToken]);

  useEffect(() => { cargarAgenda(); }, [cargarAgenda]);

  /**
   * La vista previa del alta en lote: qué se abriría, sin escribir nada.
   *
   * La decide el SERVIDOR y no el navegador, aunque el navegador ya tenga los
   * días cargados: la regla de qué choca con qué vive en un solo sitio, y así
   * lo que se enseña aquí es exactamente lo que se va a crear al pulsar.
   */
  async function simularLote(bloques: { inicio: string; fin: string }[]): Promise<FilaPlan[] | null> {
    try {
      const res = await fetch(`${API_BASE}/admin/grupos/${grupoId}/agenda-entrevistas/dias/lote`, {
        method: 'POST', headers, body: JSON.stringify({ bloques, simular: true }),
      });
      if (!res.ok) return null;
      const data = await res.json() as { plan: FilaPlan[] };
      return data.plan;
    } catch {
      return null;
    }
  }

  async function abrirDias(bloques: { inicio: string; fin: string }[], nota: string) {
    setGuardandoDias(true);
    try {
      const res = await fetch(`${API_BASE}/admin/grupos/${grupoId}/agenda-entrevistas/dias/lote`, {
        method: 'POST', headers, body: JSON.stringify({ bloques, nota }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(err.message || 'No se pudieron abrir los días');
      }
      setCreandoDia(false);
      await cargarAgenda();
    } catch (err: unknown) {
      setError(mensajeDeError(err, 'No se pudieron abrir los días'));
    } finally {
      setGuardandoDias(false);
    }
  }

  /**
   * Cerrar o reabrir UN hueco.
   *
   * Es lo que el profesor usa de verdad: lo que quiere tapar son ratos sueltos
   * —la comida, la clase que le pisa las once—, y cerrar el día entero es el
   * caso raro. Sin confirmación: se deshace pulsando otra vez en el mismo sitio.
   */
  async function cerrarHueco(diaId: string, inicio: string, cerrado: boolean) {
    if (huecosEnVuelo.has(inicio)) return;
    setHuecosEnVuelo((s) => new Set(s).add(inicio));
    enVuelo.current += 1;
    try {
      const res = await fetch(
        `${API_BASE}/admin/grupos/${grupoId}/agenda-entrevistas/dias/${diaId}/huecos`,
        { method: 'PUT', headers, body: JSON.stringify({ inicio, cerrado }) },
      );
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.message ?? 'No se pudo guardar el hueco');
    } catch (err: unknown) {
      setError(mensajeDeError(err, 'No se pudo guardar el hueco'));
    } finally {
      enVuelo.current -= 1;
      // Una sola recarga para toda la ráfaga, y las filas siguen marcadas hasta
      // que llega: soltarlas antes las devolvería un instante a como estaban,
      // que es justo el parpadeo que hace dudar de si el clic entró.
      if (enVuelo.current === 0) {
        await cargarAgenda();
        setHuecosEnVuelo(new Set());
      }
    }
  }

  /**
   * Cerrar reservas no borra nada, pero es visible para los alumnos: el día deja
   * de admitirlos de golpe. Se pregunta por eso, no por peligro.
   */
  async function cerrarOReabrir(dia: DiaProfesor) {
    const cerrando = !dia.cerrado;
    if (!(await confirmar({
      titulo: cerrando ? '¿Cerrar las reservas de este día?' : '¿Reabrir las reservas?',
      texto: cerrando
        ? `${fechaLarga(dia.inicio)}: las citas ya apuntadas se quedan, pero nadie más podrá apuntarse.`
        : `${fechaLarga(dia.inicio)} volverá a admitir reservas en sus huecos libres.`,
      confirmar: cerrando ? 'Cerrar reservas' : 'Reabrir',
    }))) return;
    await cambiarDia(dia, { cerrado: cerrando });
  }

  async function cambiarDia(dia: DiaProfesor, cambios: { cerrado?: boolean }) {
    try {
      const res = await fetch(`${API_BASE}/admin/grupos/${grupoId}/agenda-entrevistas/dias/${dia.id}`, {
        method: 'PUT', headers, body: JSON.stringify(cambios),
      });
      if (!res.ok) throw new Error('No se pudo guardar el día');
      await cargarAgenda();
    } catch (err: unknown) {
      setError(mensajeDeError(err, 'No se pudo guardar el día'));
    }
  }

  async function borrarDia(dia: DiaProfesor) {
    const citas = dia.huecos.filter((h) => h.cita).length;
    if (!(await confirmar({
      titulo: '¿Borrar este día?',
      texto: citas > 0
        // El servidor lo va a rechazar; decirlo aquí ahorra el rechazo.
        ? `${fechaLarga(dia.inicio)} tiene ${citas} cita${citas === 1 ? '' : 's'} apuntada${citas === 1 ? '' : 's'}. Hay que cancelarlas antes.`
        : `${fechaLarga(dia.inicio)} desaparecerá de la agenda del grupo.`,
      confirmar: 'Borrar el día',
      peligro: true,
    }))) return;
    try {
      const res = await fetch(`${API_BASE}/admin/grupos/${grupoId}/agenda-entrevistas/dias/${dia.id}`, {
        method: 'DELETE', headers,
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(err.message || 'No se pudo borrar el día');
      }
      if (diaActivo === dia.id) {
        // Se va el que se estaba mirando: que vuelva a decidirlo la hora.
        elegidoAMano.current = false;
        setDiaActivo(null);
      }
      await cargarAgenda();
    } catch (err: unknown) {
      setError(mensajeDeError(err, 'No se pudo borrar el día'));
    }
  }

  /**
   * Apuntar a un alumno en un hueco sin que él lo reserve.
   *
   * El endpoint ya existía —el profesor podía crear citas desde el primer día—
   * pero no había por dónde llamarlo. El día de las entrevistas siempre pasa
   * algo que la hoja no previó, y sin esto la única salida era pedirle al
   * alumno que se apuntara desde su móvil, que es justo cuando no funciona.
   *
   * El servidor sigue siendo quien manda: comprueba que el hueco exista y siga
   * libre, y que al alumno le queden oportunidades en esa competencia.
   */
  async function asignarCita(inicio: string, alumnoId: string, competenciaId: string) {
    if (!dia) return;
    setAsignandoCita(true);
    try {
      const res = await fetch(`${API_BASE}/admin/grupos/${grupoId}/agenda-entrevistas/citas`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ diaId: dia.id, inicio, alumnoId, competenciaId }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(err.message || 'No se pudo apuntar la cita');
      }
      setAsignandoEn(null);
      await cargarAgenda();
    } catch (err: unknown) {
      setError(mensajeDeError(err, 'No se pudo apuntar la cita'));
    } finally {
      setAsignandoCita(false);
    }
  }

  /**
   * Cambiar una cita de hueco, incluso a otro día.
   *
   * Antes solo se podía cancelar y volver a apuntar: dos gestos, y entre uno y
   * otro el hueco quedaba libre para que lo tomara alguien. Aquí es una sola
   * escritura y el servidor comprueba que el destino siga libre.
   */
  /**
   * Mover una cita al hueco donde la soltaron.
   *
   * El reorganizador NO se cierra al terminar: mover a uno suele ser el primero
   * de tres, y cerrarlo obligaba a volver a abrirlo por cada persona. Lo que sí
   * hace falta es decir que salió bien, porque la tarjeta puede acabar fuera de
   * lo que se está viendo.
   */
  async function moverCita(citaId: string, diaId: string, inicio: string) {
    // El nombre se busca ANTES de mover: después de recargar, la cita ya no
    // está en el hueco viejo y la búsqueda no encontraría nada.
    const quien = (agenda?.dias ?? [])
      .flatMap((d) => d.huecos)
      .find((h) => h.cita?.id === citaId)?.cita?.alumno?.name ?? 'La cita';
    setAsignandoCita(true);
    setMoviendo({ citaId, diaId, destino: inicio, quien });
    setMovida(null);
    try {
      const res = await fetch(
        `${API_BASE}/admin/grupos/${grupoId}/agenda-entrevistas/citas/${citaId}`,
        { method: 'PUT', headers, body: JSON.stringify({ diaId, inicio }) },
      );
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(err.message || 'No se pudo mover la cita');
      }
      setMovida(`${quien} pasa a las ${hora(inicio)}.`);
      // Al día de destino, para no dejar al profesor mirando el hueco vacío que
      // acaba de dejar.
      setDiaActivo(diaId);
      await cargarAgenda();
    } catch (err: unknown) {
      setError(mensajeDeError(err, 'No se pudo mover la cita'));
    } finally {
      // Se sueltan DESPUÉS de recargar: quitarlas antes devolvería las dos filas
      // un instante a como estaban, que es el parpadeo que hace dudar de si el
      // gesto entró.
      setMoviendo(null);
      setAsignandoCita(false);
    }
  }

  /**
   * Cancelar una cita. Si su entrevista YA pasó es la acción especial del
   * profesor: se le devuelve al alumno el intento que gastó. Esa sí se pregunta,
   * y diciendo lo que NO se deshace solo —la nota de la malla y la pregunta que
   * ya vio—, porque eso lo tiene que revisar el profesor a mano.
   */
  async function cancelarCita(
    cita: CitaProfesor, pasada: boolean, asignacion: ReturnType<typeof asignacionDeCita>,
  ) {
    if (pasada) {
      const quien = cita.alumno?.name || 'El alumno';
      const deQue = cita.competencia?.nombre ? ` de ${cita.competencia.nombre}` : '';
      const avisos = [
        cita.evaluadaEnMalla
          ? 'Ese intento ya está evaluado en la malla: la calificación no se borra, revísala tú.'
          : '',
        asignacion?.pregunta
          ? 'La pregunta que ya vio sigue asignada a ese intento: cámbiala antes de su nueva entrevista.'
          : '',
      ].filter(Boolean).join(' ');
      if (!(await confirmar({
        titulo: '¿Cancelar una entrevista que ya pasó?',
        texto: `${quien} recupera su ${cita.intento}.º intento${deQue} y podrá volver a agendarlo.`
          + ' Queda en la bitácora como cancelación fuera de tiempo.'
          + (avisos ? ` ${avisos}` : ''),
        confirmar: 'Cancelar y devolver el intento',
        cancelar: 'No cancelar',
        peligro: true,
      }))) return;
    }
    try {
      const res = await fetch(`${API_BASE}/admin/grupos/${grupoId}/agenda-entrevistas/citas/${cita.id}`, {
        method: 'DELETE', headers,
      });
      if (!res.ok) {
        // El servidor dice POR QUÉ: una entrevista que ya pasó, o una que
        // renumeraría a otra ya hecha, no se cancela.
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(err.message || 'No se pudo cancelar la cita');
      }
      await cargarAgenda();
    } catch (err: unknown) {
      setError(mensajeDeError(err, 'No se pudo cancelar la cita'));
    }
  }

  /** La URL de la pantalla proyectada. Se abre aquí o se manda al iPad. */
  const urlProyeccion = `${window.location.origin}/admin/grupos/${grupoId}/proyeccion`;

  const leerProyeccion = useCallback(async () => {
    if (!grupoId) return;
    try {
      const res = await fetch(`${API_BASE}/admin/grupos/${grupoId}/preguntas/proyeccion`, {
        headers: { 'x-session-token': sessionToken ?? '' },
      });
      if (!res.ok) return;
      const data = await res.json() as { proyeccion?: Proyeccion; serverNow?: string };
      if (data.serverNow) desfaseRef.current = new Date(data.serverNow).getTime() - Date.now();
      setProyeccion(data.proyeccion ?? null);
    } catch {
      // El mando sigue funcionando sin esto: lo que manda se guarda igual y la
      // respuesta del PUT trae el estado. Sondear es solo para no mentir.
    }
  }, [grupoId, sessionToken]);

  useEffect(() => {
    leerProyeccion();
    const id = window.setInterval(leerProyeccion, PERIODO_SONDEO);
    return () => window.clearInterval(id);
  }, [leerProyeccion]);

  useEffect(() => {
    const id = window.setInterval(() => setAhora(Date.now()), PERIODO_RELOJ);
    return () => window.clearInterval(id);
  }, []);

  /**
   * Manda un cambio a la pantalla proyectada.
   *
   * La respuesta trae el estado ya resuelto, así que el mando se pinta con lo
   * que el servidor guardó y no con lo que creía haber mandado: si dos panelistas
   * pulsan a la vez, gana el servidor y los dos ven lo mismo.
   */
  async function proyectar(
    cambio: { asignacionId?: string | null; estado?: EstadoProyeccion },
    orden: EstadoProyeccion | 'mover' = cambio.estado ?? 'mover',
  ) {
    if (!grupoId) return;
    setMandando(orden);
    try {
      const res = await fetch(`${API_BASE}/admin/grupos/${grupoId}/preguntas/proyeccion`, {
        method: 'PUT', headers, body: JSON.stringify(cambio),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(err.message || 'Error al cambiar la proyección');
      }
      const data = await res.json() as { proyeccion?: Proyeccion; serverNow?: string };
      if (data.serverNow) desfaseRef.current = new Date(data.serverNow).getTime() - Date.now();
      setProyeccion(data.proyeccion ?? null);
    } catch (err: unknown) {
      setError(mensajeDeError(err, 'Error al cambiar la proyección'));
      // Lo que se pintó por adelantado ya no vale: manda lo que hay guardado.
      await leerProyeccion();
    } finally {
      setMandando(null);
    }
  }

  /**
   * Cambia el estado pintándolo YA y confirmando después.
   *
   * El reloj del panel arranca con el clic y no con la respuesta: la orden es de
   * las que no fallan casi nunca, y esperar a la ida y vuelta para mover el
   * número es justo lo que hace pensar que el botón no funciona. Si algo sale
   * mal, `proyectar` relee y deshace.
   */
  function mandarEstado(estado: EstadoProyeccion) {
    setProyeccion((p) => (p ? {
      ...p,
      estado,
      // En la hora del SERVIDOR, que es la que interpretan las dos pantallas.
      iniciadoEn: estado === 'corriendo'
        ? new Date(Date.now() + desfaseRef.current).toISOString()
        : estado === 'espera' ? null : p.iniciadoEn,
    } : p));
    proyectar({ estado }, estado);
  }

  /**
   * Abre —o trae al frente— la pestaña proyectada.
   *
   * Con nombre de ventana a propósito: pulsar «Proyectar» dos veces tiene que
   * llevar a la misma pantalla, no dejar dos abiertas peleándose por el cañón.
   */
  function abrirPantalla(traerAlFrente = true) {
    const abierta = ventanaRef.current;
    if (abierta && !abierta.closed) {
      // Desde una fila NO se trae al frente: el gesto es «prepara a este y
      // déjame darle a Iniciar», y saltar a la otra ventana obliga a volver.
      if (traerAlFrente) abierta.focus();
      return;
    }
    ventanaRef.current = window.open(urlProyeccion, `proyeccion-${grupoId}`);
  }

  /**
   * Poner a alguien en la pantalla desde su fila y desplegar el mando.
   *
   * Elegir a quién proyectar y arrancarlo son dos gestos, y el segundo está en
   * el mando: si estaba plegado, se abre para tener «Iniciar» a mano —el
   * alumno ya está sentado—.
   */
  function proyectarDesdeFila(asignacionId: string) {
    proyectar({ asignacionId });
    abrirPantalla(false);
    setMandoAbierto(true);
  }

  const porId = useMemo(() => new Map(preguntas.map((p) => [p.id, p])), [preguntas]);

  /** Qué tiempo rige y de dónde sale. Ver el comentario del control. */
  const { duracionVigente, fuenteDuracion } = useMemo(() => {
    if (!duracion) return { duracionVigente: 180, fuenteDuracion: '' };
    if (duracion.grupo !== null) {
      return { duracionVigente: duracion.grupo, fuenteDuracion: 'de este grupo' };
    }
    const valores = new Set(duracion.materias.map((m) => m.duracionSegundos ?? duracion.porDefecto));
    if (valores.size <= 1) {
      const materia = duracion.materias[0];
      return {
        duracionVigente: [...valores][0] ?? duracion.porDefecto,
        fuenteDuracion: materia?.duracionSegundos != null
          ? `de ${materia.clave ?? materia.nombre ?? 'la materia'}`
          : 'por defecto',
      };
    }
    return { duracionVigente: duracion.porDefecto, fuenteDuracion: 'según cada materia' };
  }, [duracion]);

  /** Asignación de un alumno en un hueco concreto (competencia + intento). */
  function asignacionDe(
    alumno: AlumnoConPregunta,
    competenciaId: string,
    intento: number,
  ): PreguntaAsignacion | null {
    return alumno.asignaciones.find(
      (a) => a.hueco === `${competenciaId}::${intento}`,
    ) ?? null;
  }

  /** Cuántos de los dos intentos lleva llenos en esa competencia. */
  function llenosEn(alumno: AlumnoConPregunta, competenciaId: string): number {
    let n = 0;
    for (let i = 1; i <= MAX_INTENTOS; i += 1) if (asignacionDe(alumno, competenciaId, i)) n += 1;
    return n;
  }

  /** El primer intento sin pregunta, o el último si están todos llenos. */
  function primerHuecoLibre(alumno: AlumnoConPregunta, competenciaId: string): number {
    for (let i = 1; i <= MAX_INTENTOS; i += 1) {
      if (!asignacionDe(alumno, competenciaId, i)) return i;
    }
    return MAX_INTENTOS;
  }

  /** Huecos que hay que llenar: todos los de la competencia activa, o todos. */
  const huecosVisibles = useMemo(
    () => (competenciaActiva ? competencias.filter((c) => c.id === competenciaActiva) : competencias),
    [competencias, competenciaActiva],
  );

  /**
   * A quién le falta algo de lo visible. Con «todas» mira los dos intentos de
   * cada competencia; con una elegida, solo el intento en el que se trabaja.
   */
  function leFalta(alumno: AlumnoConPregunta): boolean {
    if (competenciaActiva) return !asignacionDe(alumno, competenciaActiva, intentoActivo);
    return huecosVisibles.some(
      (c) => llenosEn(alumno, c.id) < MAX_INTENTOS,
    );
  }

  const visibles = useMemo(() => {
    const texto = busqueda.trim().toLowerCase();
    return alumnos.filter((a) => {
      if (soloSinAsignar && !leFalta(a)) return false;
      if (!texto) return true;
      return a.name.toLowerCase().includes(texto) || a.matricula.toLowerCase().includes(texto);
    });
    // `leFalta` depende de huecosVisibles, que ya está en las dependencias.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [alumnos, soloSinAsignar, busqueda, huecosVisibles]);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const sinLlenar = useMemo(() => alumnos.filter(leFalta).length, [alumnos, huecosVisibles, competenciaActiva, intentoActivo]);
  const totalHuecos = alumnos.length * huecosVisibles.length * (competenciaActiva ? 1 : MAX_INTENTOS);
  const llenos = useMemo(
    () => alumnos.reduce((n, a) => n + (competenciaActiva
      ? (asignacionDe(a, competenciaActiva, intentoActivo) ? 1 : 0)
      : huecosVisibles.reduce((m, c) => m + llenosEn(a, c.id), 0)), 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [alumnos, huecosVisibles, competenciaActiva, intentoActivo],
  );

  /** El día abierto en la pestaña de agenda, con sus huecos. */
  const dia = useMemo(
    () => agenda?.dias.find((d) => d.id === diaActivo) ?? null,
    [agenda, diaActivo],
  );

  /**
   * La fila del día: cada hueco con su cita resuelta contra el roster.
   *
   * La agenda dice QUIÉN viene y de qué competencia; el roster, con qué
   * pregunta. Se cruzan aquí, en el cliente, porque los dos datos ya están
   * cargados y así la fila se mueve sola al reasignarle una pregunta a alguien
   * sin tener que recargar la agenda.
   */
  const filaDelDia = useMemo(() => (dia?.huecos ?? []).map((h) => {
    const cita = h.cita;
    const alumno = cita ? alumnos.find((a) => a.id === cita.alumno?.id) ?? null : null;
    const asignacion = cita ? asignacionDeCita(cita, alumno) : null;
    return { inicio: h.inicio, cita, alumno, asignacion, cerrado: h.cerrado };
  }), [dia, alumnos]);

  /**
   * Qué hay en cada hueco `alumnoId::competenciaId::intento`: su cita y lo que
   * entregó.
   *
   * Sale de las CITAS y no de una consulta aparte: la evidencia cuelga de la
   * cita, y la cita ya sabe de qué competencia y qué intento es. Así el modal de
   * notas —que va por (competencia, intento)— encuentra sin pedir nada más
   * tanto las evidencias como la HORA, que es lo que dice si ese intento ya
   * pasó.
   */
  const porHueco = useMemo(() => {
    const mapa = new Map<string, {
      inicio: string; duracionSegundos: number; evidencias: Evidencia[];
    }>();
    for (const dia of agenda?.dias ?? []) {
      for (const h of dia.huecos) {
        const c = h.cita;
        if (!c?.alumno || !c.competencia) continue;
        mapa.set(`${c.alumno.id}::${c.competencia.id}::${c.intento}`, {
          inicio: h.inicio,
          duracionSegundos: dia.duracionSegundos,
          evidencias: c.evidencias,
        });
      }
    }
    return mapa;
  }, [agenda]);

  /** La hora del SERVIDOR: es la que decide si una entrevista ya pasó. */
  const relojServidor = new Date(ahora + desfaseRef.current);

  /**
   * Si la pregunta de esa asignación está CONGELADA: la entrevista de su
   * intento ya pasó, así que ya se le hizo al alumno y cambiarla —o quitarla,
   * que destapa la anterior— reescribiría lo que se le preguntó. Espeja la
   * regla del servidor, que es quien decide; aquí solo apaga los botones.
   * La nota y el «ya preguntada» siguen abiertos: son apuntes, no la pregunta.
   */
  function congelada(a: PreguntaAsignacion | null | undefined): boolean {
    if (!a || a.pendiente || !a.hueco) return false;
    return intentoTerminado(porHueco.get(`${a.alumnoId}::${a.hueco}`), relojServidor);
  }

  /** Si el hueco de la agenda que empieza en `inicio` ya terminó. */
  function huecoPasado(inicio: string, duracionSegundos: number): boolean {
    return intentoTerminado({ inicio, duracionSegundos }, relojServidor);
  }

  const TITULO_CONGELADA = 'La entrevista de este intento ya pasó: su pregunta ya no se puede cambiar';

  /**
   * Los bloques agrupados por FECHA.
   *
   * Desde que un mismo día puede tener varios bloques, repetir la fecha en cada
   * chip era ilegible: la fecha pasa a encabezar la fila y los chips solo llevan
   * su hora. Cada fila se desplaza por dentro, así que un día con ocho bloques
   * no empuja a los botones de la derecha.
   *
   * Cada fecha llega ya partida en sus piezas —número, día de la semana, mes—
   * porque el chip las pinta en renglones distintos, y `mesRotulo` dice cuáles
   * abren mes: la tira los separa para no perder el contexto al desplazarse,
   * que es lo único que el número suelto no cuenta.
   */
  const porFecha = useMemo(() => {
    const mapa = new Map<string, DiaProfesor[]>();
    for (const d of agenda?.dias ?? []) {
      const clave = claveFecha(d.inicio);
      mapa.set(clave, [...(mapa.get(clave) ?? []), d]);
    }
    let mesPrevio = '';
    return [...mapa]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([clave, dias]) => {
        const bloques = [...dias].sort((a, b) => a.inicio.localeCompare(b.inicio));
        const inicio = bloques[0].inicio;
        const mes = mesCorto(inicio);
        const mesRotulo = mes === mesPrevio ? null : mes;
        mesPrevio = mes;
        return {
          clave,
          inicio,
          etiqueta: fechaConDia(inicio),
          numero: diaDelMes(inicio),
          diaSemana: diaSemanaCorto(inicio),
          mesRotulo,
          hoy: esHoy(inicio),
          bloques,
          citas: bloques.reduce((t, d) => t + d.huecos.filter((h) => h.cita).length, 0),
          // Con el mismo criterio que la palomita de cada fila.
          evaluadas: bloques.reduce((t, d) => t + d.huecos.filter((h) => {
            if (!h.cita) return false;
            const alumno = alumnos.find((a) => a.id === h.cita!.alumno?.id) ?? null;
            return citaEvaluada(h.cita, asignacionDeCita(h.cita, alumno));
          }).length, 0),
          huecos: bloques.reduce((t, d) => t + d.huecos.length, 0),
        };
      });
  }, [agenda, alumnos]);

  /** El día que se está mirando, con todos sus bloques. */
  const fechaActiva = useMemo(
    () => porFecha.find((f) => f.bloques.some((d) => d.id === diaActivo)) ?? porFecha[0] ?? null,
    [porFecha, diaActivo],
  );

  /**
   * Reorganizar el día arrastrando, sobre la propia tabla.
   *
   * Antes esto era un diálogo con dos desplegables —día y hora— y había que
   * saber de memoria qué hueco estaba libre. Aquí se arrastra a alguien a su
   * hora nueva sobre la misma tabla que se está leyendo, que es donde el
   * profesor ya tiene los ojos el día de las entrevistas.
   *
   * La zona de destino es el instante del hueco. Los chips de los días también
   * son zona: soltar a alguien encima lo manda a ese día, a su primer hueco
   * libre, y la vista salta allí para poder colocarlo a la hora exacta.
   */
  const cuerpoAgenda = useRef<HTMLDivElement>(null);
  const { iniciar, arrastrando, posicion, zona } = useArrastre<CitaProfesor>({
    alSoltar: (cita, destino) => {
      if (asignandoCita) return;
      if (destino.startsWith(ZONA_DIA)) {
        const otro = (agenda?.dias ?? []).find((d) => d.id === destino.slice(ZONA_DIA.length));
        // El primer hueco libre que no haya pasado: a uno pasado se le daría
        // por hecha una entrevista que no tuvo.
        const libre = otro?.huecos.find((h) => !h.cita && !huecoPasado(h.inicio, otro.duracionSegundos));
        if (!otro || !libre) return;
        void moverCita(cita.id, otro.id, libre.inicio);
        return;
      }
      if (!dia || destino === cita.inicio) return;
      if (huecoPasado(destino, dia.duracionSegundos)) {
        setAviso('Ese hueco ya pasó: mueve la cita a una hora que todavía no haya terminado.');
        return;
      }
      void moverCita(cita.id, dia.id, destino);
    },
    contenedor: cuerpoAgenda,
  });

  /** Las horas del día que siguen libres, para poder ofrecerlas a mano. */
  const libresDelDia = useMemo(
    () => (dia?.huecos ?? []).filter((h) => !h.cita).map((h) => h.inicio),
    [dia],
  );

  /**
   * Cuántas citas lleva cada alumno por competencia, clave `alumnoId::compId`.
   *
   * Sale de la agenda entera y no del día abierto: las oportunidades se gastan
   * en cualquier día. Es la misma cuenta que hace el servidor antes de aceptar
   * una cita; aquí solo evita ofrecer a quien va a ser rechazado.
   */
  const usadosPorAlumno = useMemo(() => {
    const cuenta = new Map<string, number>();
    for (const d of agenda?.dias ?? []) {
      for (const h of d.huecos) {
        const alumnoId = h.cita?.alumno?.id;
        const compId = h.cita?.competencia?.id;
        if (!alumnoId || !compId) continue;
        const clave = `${alumnoId}::${compId}`;
        cuenta.set(clave, (cuenta.get(clave) ?? 0) + 1);
      }
    }
    return cuenta;
  }, [agenda]);

  /** Pares (alumno, asignación) proyectables, en el orden en que se ven. */
  const paraProyectarRoster = useMemo(
    () => visibles.flatMap((alumno) => huecosVisibles
      .flatMap((c) => (competenciaActiva
        ? [asignacionDe(alumno, c.id, intentoActivo)]
        : Array.from({ length: MAX_INTENTOS }, (_, i) => asignacionDe(alumno, c.id, i + 1))))
      .filter((a): a is PreguntaAsignacion => !!a?.pregunta)
      // La pista distingue dos filas del mismo alumno en el selector del mando:
      // aquí, de qué competencia e intento son.
      .map((a) => ({
        alumno,
        asignacion: a,
        pista: `${codigoCompetencia(a.pregunta?.competencia)} ${a.intento}.º`.trim(),
      }))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visibles, huecosVisibles, competenciaActiva, intentoActivo],
  );

  /**
   * En la agenda manda la HORA, no la lista de alumnos: el profesor reparte las
   * preguntas cuando quiere, pero el orden del día lo escribieron los alumnos al
   * apuntarse. Las citas sin pregunta asignada no entran en la fila proyectable
   * —no hay nada que enseñar—, y la tabla las señala aparte.
   */
  const paraProyectar = useMemo(
    () => (vista === 'agenda'
      ? filaDelDia
        // Una recién asignada todavía lleva un id de mentira: proyectarla
        // pediría al servidor una asignación que aún no existe. Entra en cuanto
        // confirma, que es cuestión de un instante.
        .filter((f) => f.alumno && f.asignacion && !f.asignacion.pendiente)
        // En la agenda la pista es la HORA: es lo que el profesor está leyendo
        // en la tabla, y lo que separa las dos citas de quien viene dos veces.
        .map((f) => ({ alumno: f.alumno!, asignacion: f.asignacion!, pista: hora(f.inicio) }))
      : paraProyectarRoster),
    [vista, filaDelDia, paraProyectarRoster],
  );

  /** Dónde cae lo proyectado dentro de la lista que el profesor está viendo. */
  const indiceProyectado = useMemo(
    () => paraProyectar.findIndex((x) => x.asignacion.id === proyeccion?.asignacionId),
    [paraProyectar, proyeccion],
  );

  /**
   * En qué punto está la pantalla proyectada. Sale de la MISMA función pura que
   * usa el proyector, con el reloj corregido: el mando enseña el número que se
   * está viendo en la otra pantalla, no una aproximación suya.
   */
  const enPantalla = proyeccion ? faseProyeccion(proyeccion, ahora + desfaseRef.current) : null;

  /** La asignación que está proyectándose, para escribirle la nota sin buscarla. */
  const asignacionProyectada = useMemo(
    () => alumnos.flatMap((a) => a.asignaciones)
      .find((a) => a.id === proyeccion?.asignacionId) ?? null,
    [alumnos, proyeccion],
  );

  /**
   * Trae a la vista el día elegido.
   *
   * La tira se desplaza por dentro y con nueve fechas no caben todas: el que se
   * elige solo puede quedar fuera, y entonces parece que no hay ninguno puesto.
   * Con `nearest` no hace nada si ya se veía, así que picar uno no da tirones.
   */
  useEffect(() => {
    tiraDias.current
      ?.querySelector<HTMLElement>('[data-activo]')
      ?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
    // `vista` entra en la cuenta porque la tira solo existe en la agenda: al
    // entrar por otra pestaña, el día ya estaba elegido y sin esto el efecto
    // no llegaba a correr con la tira pintada.
  }, [diaActivo, vista, porFecha.length]);

  /** Salta a la pregunta de al lado en el orden en que se ve la tabla. */
  function moverProyeccion(paso: number) {
    if (paraProyectar.length === 0) return;
    const desde = indiceProyectado < 0 ? (paso > 0 ? -1 : 0) : indiceProyectado;
    irAProyeccion(Math.min(paraProyectar.length - 1, Math.max(0, desde + paso)));
  }

  /**
   * Poner en la pantalla al que ocupa ese lugar de la fila.
   *
   * Las flechas se apoyan en esto y el selector también: ir al siguiente y
   * saltar al séptimo son el mismo gesto con distinto destino, y separarlos
   * habría dejado dos sitios donde acordarse de reiniciar el reloj.
   */
  function irAProyeccion(destino: number) {
    const siguiente = paraProyectar[destino];
    if (!siguiente || siguiente.asignacion.id === proyeccion?.asignacionId) return;
    // Lo que el mando enseña se sabe ya de la tabla; el texto de la pregunta no
    // se pinta aquí, así que no hay que esperarlo para cambiar de nombre.
    setProyeccion((p) => (p ? {
      ...p,
      asignacionId: siguiente.asignacion.id,
      alumno: { name: siguiente.alumno.name },
      competencia: siguiente.asignacion.pregunta?.competencia ?? null,
      intento: siguiente.asignacion.intento,
      estado: 'espera',
      iniciadoEn: null,
    } : p));
    // Sin `estado`: cambiar de alumno reinicia el reloj en el servidor.
    proyectar({ asignacionId: siguiente.asignacion.id }, 'mover');
  }

  /**
   * Asigna y pinta EN EL ACTO, confirmando cuando el servidor responde.
   *
   * Antes esto recargaba la pantalla entera, y con razón: mientras una pregunta
   * solo podía ser de un alumno, asignar cambiaba el estado de las demás. Ya no
   * es así, y el precio del refresco se veía —la tabla parpadeaba y el sitio
   * donde estabas trabajando se perdía en cada clic—.
   *
   * Ahora la fila cambia inmediatamente, marcada como pendiente, y el servidor
   * solo confirma o revierte. Si falla, la tabla vuelve exactamente a como
   * estaba: se guarda una foto antes de tocar nada.
   */
  async function asignar(pares: { alumnoId: string; preguntaId: string; intento: number }[]) {
    if (pares.length === 0 || !grupoId) return;
    setError('');
    setAviso('');

    const foto = alumnos;
    const fotoPreguntas = preguntas;

    // Optimista: se fabrica la asignación con lo que el cliente ya sabe de la
    // pregunta. El id temporal se sustituye por el real al confirmar.
    const provisionales = pares.map((par, i) => {
      const p = porId.get(par.preguntaId);
      const asignacion: PreguntaAsignacion = {
        id: `pendiente-${i}-${par.alumnoId}`,
        alumnoId: par.alumnoId,
        intento: par.intento,
        hueco: `${p?.competenciaId ?? SIN_COMPETENCIA}::${par.intento}`,
        pregunta: p
          ? {
            id: p.id,
            texto: p.texto,
                competencia: p.competencia?.competencia ?? null,
            competenciaId: p.competenciaId,
            archivada: p.archivada,
          }
          : null,
        nota: '',
        usada: false,
        createdAt: new Date().toISOString(),
        pendiente: true,
      };
      return asignacion;
    });

    setAlumnos((prev) => aplicarAsignaciones(prev, provisionales));
    setPreguntas((prev) => ajustarUso(prev, pares.map((p) => p.preguntaId), []));
    setGuardando((n) => n + 1);

    try {
      const res = await fetch(`${API_BASE}/admin/grupos/${grupoId}/preguntas/asignaciones`, {
        method: 'POST', headers, body: JSON.stringify({ asignaciones: pares }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(err.message || 'Error al asignar');
      }
      const data = await res.json() as { asignaciones?: PreguntaAsignacion[]; retiradas?: string[] };
      // Confirmado: entran las reales (con su id) y salen las provisionales.
      setAlumnos((prev) => aplicarAsignaciones(
        quitarAsignaciones(prev, provisionales.map((a) => a.id)),
        data.asignaciones ?? [],
      ));
      // Lo que el servidor retiró al sustituir deja de contar como uso.
      const retiradas = data.retiradas ?? [];
      if (retiradas.length > 0) {
        const preguntasRetiradas = foto.flatMap((a) => a.asignaciones)
          .filter((a) => retiradas.includes(a.id))
          .map((a) => a.pregunta?.id)
          .filter((id): id is string => !!id);
        setPreguntas((prev) => ajustarUso(prev, [], preguntasRetiradas));
      }
    } catch (err: unknown) {
      setError(mensajeDeError(err, 'Error al asignar'));
      setAlumnos(foto);
      setPreguntas(fotoPreguntas);
    } finally {
      setGuardando((n) => n - 1);
    }
  }

  async function quitar(asignacion: PreguntaAsignacion) {
    if (!grupoId) return;
    const foto = alumnos;
    const fotoPreguntas = preguntas;
    setAlumnos((prev) => quitarAsignaciones(prev, [asignacion.id]));
    setPreguntas((prev) => ajustarUso(prev, [], asignacion.pregunta ? [asignacion.pregunta.id] : []));
    setGuardando((n) => n + 1);
    try {
      const res = await fetch(
        `${API_BASE}/admin/grupos/${grupoId}/preguntas/asignaciones/${asignacion.id}`,
        { method: 'DELETE', headers },
      );
      if (!res.ok) throw new Error('Error al quitar la asignación');
      // Quitar la vigente puede destapar la anterior del mismo hueco: el
      // servidor dice qué queda, y así no hay que recargar para averiguarlo.
      const data = await res.json() as { vigente?: PreguntaAsignacion | null };
      if (data.vigente) setAlumnos((prev) => aplicarAsignaciones(prev, [data.vigente!]));
    } catch (err: unknown) {
      setError(mensajeDeError(err, 'Error al quitar la asignación'));
      setAlumnos(foto);
      setPreguntas(fotoPreguntas);
    } finally {
      setGuardando((n) => n - 1);
    }
  }

  async function actualizar(asignacionId: string, cambios: { nota?: string; usada?: boolean }) {
    if (!grupoId) return;
    // Optimista: la nota se escribe letra a letra y el tic se pulsa en medio de
    // una entrevista; esperar al servidor para repintar se nota.
    setAlumnos((prev) => prev.map((a) => ({
      ...a,
      asignaciones: a.asignaciones.map((x) => (x.id === asignacionId ? { ...x, ...cambios } : x)),
    })));
    try {
      const res = await fetch(
        `${API_BASE}/admin/grupos/${grupoId}/preguntas/asignaciones/${asignacionId}`,
        { method: 'PUT', headers, body: JSON.stringify(cambios) },
      );
      if (!res.ok) throw new Error('Error al guardar el cambio');
    } catch (err: unknown) {
      setError(mensajeDeError(err, 'Error al guardar el cambio'));
      await fetchTodo();
    }
  }

  /**
   * El enlace que el alumno ve como «Manual de competencias».
   *
   * Va por el MISMO endpoint que el tiempo —los dos son configuración del módulo
   * en este grupo— y manda solo su campo, así que guardar uno no pisa el otro.
   */
  async function guardarManual() {
    setGuardandoManual(true);
    try {
      const res = await fetch(`${API_BASE}/admin/grupos/${grupoId}/preguntas/configuracion`, {
        method: 'PUT',
        headers,
        // Vacío = quitar el manual; el alumno deja de ver el enlace.
        body: JSON.stringify({ manualUrl: manualBorrador.trim() }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(err.message || 'Error al guardar el manual');
      }
      setEditandoManual(false);
      await fetchTodo();
    } catch (err: unknown) {
      setError(mensajeDeError(err, 'Error al guardar el manual'));
    } finally {
      setGuardandoManual(false);
    }
  }

  async function guardarDuracion() {
    const crudo = duracionBorrador.trim();
    try {
      const res = await fetch(`${API_BASE}/admin/grupos/${grupoId}/preguntas/configuracion`, {
        method: 'PUT',
        headers,
        // Vacío = quitar la anulación y volver al tiempo de la materia.
        body: JSON.stringify({ duracionSegundos: crudo === '' ? null : Number(crudo) }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(err.message || 'Error al guardar el tiempo');
      }
      setEditandoDuracion(false);
      await fetchTodo();
    } catch (err: unknown) {
      setError(mensajeDeError(err, 'Error al guardar el tiempo'));
    }
  }

  /**
   * La malla del alumno. Silenciosa a propósito: si el grupo no evalúa
   * competencias esto devuelve una lista vacía —o falla, si nunca se le creó
   * malla— y lo que toca entonces es no enseñar la conexión, no gritar un
   * error en un modal que se abrió para leer notas.
   */
  const cargarMalla = useCallback(async (alumnoId: string) => {
    if (!grupoId) return;
    try {
      const res = await fetch(
        `${API_BASE}/admin/grupos/${grupoId}/alumnos/${alumnoId}/competencias`,
        { headers: { 'x-session-token': sessionToken ?? '' } },
      );
      if (!res.ok) { setMallaAlumno([]); return; }
      const data = await res.json() as { competencias?: CompetenciaDeMalla[] };
      setMallaAlumno(data.competencias ?? []);
    } catch {
      setMallaAlumno([]);
    }
  }, [grupoId, sessionToken]);

  useEffect(() => {
    if (!notasDe) { setMallaAlumno([]); return; }
    void cargarMalla(notasDe);
  }, [notasDe, cargarMalla]);

  /**
   * Guarda un nivel o una retro de la malla. Devuelve el mensaje del servidor
   * cuando se niega —la sanción sin retro, o una competencia calculada—, que es
   * lo que el componente enseña debajo del campo.
   *
   * Recarga la malla entera después de tocar el nivel y no solo la fila: una
   * competencia calculada cambia de valor sin que nadie la haya tocado.
   */
  async function guardarEvaluacion(
    compAlumnoId: string, periodo: 1 | 2, cambios: CambioEvaluacion,
  ): Promise<string | null> {
    if (!notasDe) return null;
    const cuerpo: Record<string, string> = {};
    if (cambios.valor !== undefined) cuerpo[`valorPeriodo${periodo}`] = cambios.valor;
    if (cambios.retro !== undefined) cuerpo[`retroPeriodo${periodo}`] = cambios.retro;
    try {
      const res = await fetch(
        `${API_BASE}/admin/grupos/${grupoId}/alumnos/${notasDe}/competencias/${compAlumnoId}`,
        { method: 'PUT', headers, body: JSON.stringify(cuerpo) },
      );
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        // Se relee para deshacer lo que el selector ya pintó: el servidor dijo
        // que no, y dejar el nivel puesto en pantalla sería mentir.
        await cargarMalla(notasDe);
        return err.message || 'No se pudo guardar la evaluación';
      }
      await cargarMalla(notasDe);
      // La agenda marca los intentos ya evaluados: el nivel y la retro son
      // lo que la decide, así que tiene que verse en su fila al cerrar el modal.
      void cargarAgenda();
      return null;
    } catch {
      return 'No se pudo guardar la evaluación';
    }
  }

  /**
   * Aparta una pregunta para las asesorías, o la devuelve. Se pinta YA y se
   * deshace si el servidor dice que no. Va por el banco del grupo: la marca es
   * de la pregunta y la ve cualquier grupo de la materia.
   */
  async function marcarAsesoria(p: Pregunta) {
    const valor = !p.paraAsesoria;
    const poner = (v: boolean) => setPreguntas((prev) => prev.map(
      (x) => (x.id === p.id ? { ...x, paraAsesoria: v } : x),
    ));
    poner(valor);
    try {
      const res = await fetch(`${API_BASE}/admin/grupos/${grupoId}/banco/preguntas/${p.id}`, {
        method: 'PUT', headers, body: JSON.stringify({ paraAsesoria: valor }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(err.message || 'No se pudo marcar la pregunta');
      }
    } catch (e) {
      poner(!valor);
      setError(mensajeDeError(e, 'No se pudo marcar la pregunta'));
    }
  }

  async function abrirHistorial(alumno: AlumnoConPregunta) {
    setHistorialDe(alumno);
    setHistorial([]);
    try {
      const res = await fetch(
        `${API_BASE}/admin/grupos/${grupoId}/preguntas/alumnos/${alumno.id}`,
        { headers: { 'x-session-token': sessionToken ?? '' } },
      );
      if (!res.ok) return;
      const data = await res.json() as { historial?: PreguntaAsignacion[] };
      setHistorial(data.historial ?? []);
    } catch {
      // El historial es consulta: si falla, el modal se queda vacío y ya.
    }
  }

  /**
   * Reparto: a cada alumno sin pregunta en un hueco, una de esa competencia.
   *
   * `repartirPreguntas` agota el banco antes de reciclarlo, así que con más
   * preguntas que alumnos nadie repite, y con menos las repeticiones quedan lo
   * más espaciadas posible. Repetir está permitido, así que nadie se queda sin.
   */
  function repartir() {
    const pares: { alumnoId: string; preguntaId: string; intento: number }[] = [];
    // Con una competencia elegida se reparte SU intento; con «todas», los dos de
    // cada competencia, y el segundo después del primero para que ya sepa qué le
    // tocó al alumno y no se lo repita.
    const intentos = competenciaActiva
      ? [intentoActivo]
      : Array.from({ length: MAX_INTENTOS }, (_, i) => i + 1);

    for (const competencia of huecosVisibles) {
      const disponibles = preguntas.filter(
        (p) => !p.archivada && (p.competenciaId ?? SIN_COMPETENCIA) === competencia.id,
      );
      if (disponibles.length === 0) continue;
      for (const intento of intentos) {
        const pendientes = alumnos.filter((a) => !asignacionDe(a, competencia.id, intento));
        const reparto = repartirPreguntas(
          pendientes.map((a) => a.id),
          disponibles.map((p) => p.id),
        );
        for (const r of reparto) {
          // Repetirle a un alumno la MISMA pregunta en su segundo intento no
          // evalúa nada: se le busca otra del montón, y solo si el banco tiene
          // una sola pregunta se deja pasar.
          const alumno = alumnos.find((a) => a.id === r.alumnoId);
          const yaLaTiene = !!alumno && Array.from({ length: MAX_INTENTOS }, (_, i) => i + 1)
            .some((otro) => asignacionDe(alumno, competencia.id, otro)?.pregunta?.id === r.preguntaId)
            || pares.some((x) => x.alumnoId === r.alumnoId && x.preguntaId === r.preguntaId);
          let preguntaId = r.preguntaId;
          if (yaLaTiene && disponibles.length > 1) {
            const otra = disponibles.find((p) => p.id !== r.preguntaId
              && !pares.some((x) => x.alumnoId === r.alumnoId && x.preguntaId === p.id));
            if (otra) preguntaId = otra.id;
          }
          pares.push({ alumnoId: r.alumnoId, preguntaId, intento });
        }
      }
    }
    if (pares.length === 0) {
      setAviso('No hay huecos que llenar, o esas competencias no tienen preguntas en el banco.');
      return;
    }
    asignar(pares);
  }

  /**
   * A quién le ha tocado ya cada pregunta EN ESTE GRUPO.
   *
   * El `uso` que trae el banco cuenta todos los grupos en curso; al repartir lo
   * que hace falta es lo de casa. Además sale del mismo estado que la tabla, así
   * que la cuenta se mueve con el clic y no cuando conteste el servidor.
   */
  const asignadosPorPregunta = useMemo(() => {
    const mapa = new Map<string, AlumnoConPregunta[]>();
    for (const alumno of alumnos) {
      // Un alumno puede llevar la misma pregunta en sus dos intentos: cuenta una
      // vez, que lo que se enseña son ALUMNOS, no asignaciones.
      const suyas = new Set(
        alumno.asignaciones.map((a) => a.pregunta?.id).filter((id): id is string => !!id),
      );
      for (const id of suyas) {
        const lista = mapa.get(id) ?? [];
        lista.push(alumno);
        mapa.set(id, lista);
      }
    }
    return mapa;
  }, [alumnos]);

  const preguntasDeVista = useMemo(() => {
    const q = busquedaPregunta.trim().toLowerCase();
    return preguntas
      .filter((p) => !p.archivada)
      .filter((p) => !competenciaActiva || (p.competenciaId ?? SIN_COMPETENCIA) === competenciaActiva)
      .filter((p) => !q
        || p.texto.toLowerCase().includes(q)
        || (p.competencia?.competencia ?? '').toLowerCase().includes(q));
  }, [preguntas, competenciaActiva, busquedaPregunta]);

  const relojMando = proyeccion && enPantalla ? formatearDuracion(
    enPantalla.fase === 'espera' || enPantalla.fase === 'detenida'
      ? proyeccion.duracionSegundos
      : enPantalla.restante,
  ) : '';

  /**
   * El MANDO de la proyección, como ventana flotante.
   *
   * Vivía en medio de la página, entre los días y la tabla, y con la pregunta y
   * la nota abiertas se comía media pantalla justo encima de lo que el profesor
   * mira para calificar. Ahora flota en la esquina: un botón que enseña siempre
   * el reloj y a quién hay en pantalla, y que despliega los controles encima de
   * la tabla sin moverla. Se pliega cuando estorba y sigue diciendo qué se está
   * proyectando.
   */
  const mando = proyeccion?.asignacionId && enPantalla ? (
    <div className={styles.mandoFlotante}>
      {mandoAbierto && (
        <section
          id="mando-proyeccion"
          className={styles.mando}
          aria-label="Mando de la proyección"
          onKeyDown={(e) => {
            // Escape pliega, salvo escribiendo la nota: ahí es fácil pulsarlo
            // sin querer y perder de vista el campo a media frase.
            if (e.key !== 'Escape' || e.target instanceof HTMLTextAreaElement) return;
            setMandoAbierto(false);
            botonMandoRef.current?.focus();
          }}
        >
          <div className={styles.mandoCabecera}>
            <div className={styles.mandoQuien}>
              <span className={styles.mandoNombre}>{proyeccion.alumno?.name}</span>
              <span className={styles.mandoCompetencia}>
                {proyeccion.competencia ?? 'Sin competencia'}
                {proyeccion.intento ? ` · ${proyeccion.intento}.º intento` : ''}
                {indiceProyectado >= 0
                ? ` · ${indiceProyectado + 1} de ${paraProyectar.length}`
                // Sin sitio en la lista de delante: pasa al cambiar de día con
                // algo puesto de otro. Decirlo evita leer el mando como si fuera
                // de este día.
                : ' · no es de esta lista'}
              </span>
            </div>

            <div className={`${styles.mandoEstado} ${styles[`fase_${enPantalla.fase}`] ?? ''}`}>
              <span className={styles.mandoReloj}>{relojMando}</span>
              <span className={styles.mandoFase}>
                {mandando !== null ? (
                  <span className={styles.mandoEnviando}><Icon name="sync" size="sm" /> Enviando…</span>
                ) : ETIQUETA_FASE[enPantalla.fase]}
              </span>
            </div>
          </div>

          {/* A quién: las flechas para el día seguido y el selector para
              rescatar a quien pide su turno antes o llega tarde. */}
          <div className={styles.mandoFila}>
            <button
              className={styles.iconBtn}
              onClick={() => moverProyeccion(-1)}
              disabled={indiceProyectado <= 0 || mandando !== null}
              title="Anterior de la lista"
              aria-label="Anterior de la lista"
            >
              <Icon name="chevron_left" size="sm" />
            </button>
            <SaltoProyeccion
              opciones={paraProyectar.map((x) => ({
                id: x.asignacion.id,
                nombre: x.alumno.name,
                pista: x.pista,
              }))}
              indice={indiceProyectado}
              deshabilitado={mandando !== null}
              onElegir={irAProyeccion}
              haciaAbajo
              className={styles.mandoSalto}
            />
            <button
              className={styles.iconBtn}
              onClick={() => moverProyeccion(1)}
              disabled={indiceProyectado >= paraProyectar.length - 1 || mandando !== null}
              title="Siguiente de la lista"
              aria-label="Siguiente de la lista"
            >
              <Icon name="chevron_right" size="sm" />
            </button>
          </div>

          {/* Qué pasa en la pantalla. El botón grande dice lo que está pasando
              mientras pasa: la pantalla que cambia está en otro aparato y el
              profesor no la tiene delante. */}
          <div className={styles.mandoFila}>
            {enPantalla.visible ? (
              <DashButton
                variant="outline"
                className={styles.mandoPrincipal}
                onClick={() => mandarEstado('detenido')}
                disabled={mandando !== null}
                title="Retira la pregunta de la pantalla"
              >
                <Icon name={mandando === 'detenido' ? 'sync' : 'stop'} size="sm" />
                {mandando === 'detenido' ? 'Deteniendo…' : 'Detener'}
              </DashButton>
            ) : (
              <DashButton
                className={styles.mandoPrincipal}
                onClick={() => mandarEstado('corriendo')}
                disabled={mandando !== null}
                title="Enseña la pregunta y arranca el reloj"
              >
                <Icon name={mandando === 'corriendo' ? 'sync' : 'play_arrow'} size="sm" />
                {mandando === 'corriendo'
                  ? 'Iniciando…'
                  : enPantalla.fase === 'espera' ? 'Iniciar' : 'Otra vez'}
              </DashButton>
            )}
            <button
              className={styles.iconBtn}
              onClick={() => mandarEstado('espera')}
              disabled={enPantalla.fase === 'espera' || mandando !== null}
              title="Deja el reloj a cero, sin enseñar la pregunta"
              aria-label="Reiniciar el reloj"
            >
              <Icon name="restart_alt" size="sm" />
            </button>
            <button
              className={styles.iconBtn}
              onClick={() => abrirPantalla()}
              title="Abrir o traer al frente la pantalla proyectada"
              aria-label="Abrir la pantalla proyectada"
            >
              <Icon name="open_in_new" size="sm" />
            </button>
            <button
              className={styles.iconBtn}
              onClick={() => {
                navigator.clipboard?.writeText(urlProyeccion);
                setAviso(`Enlace copiado: ${urlProyeccion} — ábrelo en el iPad con tu sesión iniciada.`);
              }}
              title="Copiar el enlace para abrirlo en otro aparato"
              aria-label="Copiar el enlace de la proyección"
            >
              <Icon name="link" size="sm" />
            </button>
            <button
              className={styles.iconBtn}
              onClick={() => proyectar({ asignacionId: null }, 'mover')}
              disabled={mandando !== null}
              title="Dejar la pantalla en blanco"
              aria-label="Dejar la pantalla en blanco"
            >
              <Icon name="cancel_presentation" size="sm" />
            </button>
          </div>

          {/* Lo que se lee y lo que se escribe, en su propia zona con scroll:
              una pregunta larga no puede empujar los botones fuera de la
              ventana. */}
          <div className={styles.mandoCuerpo}>
            {/* La pregunta ENTERA, la misma que pinta la pantalla proyectada:
                sale del mismo `textoHtml` de la proyección y no del banco, así
                que es exactamente lo que el alumno está leyendo. */}
            {proyeccion.textoHtml && (
              <div className={styles.mandoPregunta}>
                <button
                  type="button"
                  className={styles.mandoPreguntaToggle}
                  onClick={() => setPreguntaEnMando((v) => !v)}
                  aria-expanded={preguntaEnMando}
                  title={preguntaEnMando ? 'Plegar la pregunta' : 'Ver la pregunta completa'}
                >
                  <Icon name="quiz" size="sm" />
                  {enPantalla.visible ? 'Pregunta en pantalla' : 'Pregunta que se proyectará'}
                  <Icon name={preguntaEnMando ? 'expand_less' : 'expand_more'} size="sm" />
                </button>
                {preguntaEnMando && (
                  <div
                    className={`${styles.mandoPreguntaTexto} contenido-render`}
                    dangerouslySetInnerHTML={{ __html: proyeccion.textoHtml }}
                  />
                )}
              </div>
            )}

            {/* La nota se escribe MIENTRAS se pregunta, no después: es el
                momento en que uno se acuerda de lo que quería anotar. */}
            {asignacionProyectada && (
              <label className={styles.mandoNota}>
                <Icon name="edit_note" size="sm" />
                <NotaInline
                  key={asignacionProyectada.id}
                  valor={asignacionProyectada.nota}
                  deshabilitado={false}
                  className={styles.notaAncha}
                  lineas={3}
                  placeholder="Nota de este intento: qué respondió, en qué insistir…"
                  onGuardar={(nota) => actualizar(asignacionProyectada.id, { nota })}
                />
              </label>
            )}
          </div>
        </section>
      )}

      {/* Plegado sigue diciendo lo esencial —reloj, fase y a quién—: el
          profesor tiene que saber qué hay en la pantalla sin abrir nada. */}
      <button
        ref={botonMandoRef}
        type="button"
        className={`${styles.mandoBoton} ${mandoAbierto ? styles.mandoBotonAbierto : ''} ${styles[`fase_${enPantalla.fase}`] ?? ''}`}
        onClick={() => setMandoAbierto((v) => !v)}
        aria-expanded={mandoAbierto}
        aria-controls="mando-proyeccion"
        title={mandoAbierto ? 'Plegar el mando' : 'Abrir el mando de la proyección'}
      >
        {mandoAbierto ? (
          <Icon name="expand_more" />
        ) : (
          <>
            <span className={styles.mandoBotonIcono}><Icon name="cast" size="sm" /></span>
            <span className={styles.mandoBotonTexto}>
              <span className={styles.mandoReloj}>{relojMando}</span>
              <span className={styles.mandoBotonNombre}>{proyeccion.alumno?.name}</span>
            </span>
          </>
        )}
      </button>
    </div>
  ) : null;

  if (loading) return <div className={styles.page}><p>Cargando...</p></div>;

  if (!habilitado) {
    return (
      <div className={styles.page}>
        <h1 className={styles.pageTitle}>Entrevistas TC2007B</h1>
        <div className={styles.apagado}>
          <Icon name="quiz" size="lg" />
          <p>Ninguna materia de este grupo tiene el módulo <strong>Entrevistas TC2007B</strong> encendido.</p>
          <p className={styles.hint}>
            Se enciende en <Link to="/admin/grupos">Grupos → Asignaciones</Link>, dentro de la materia
            que se evalúa. El banco se llena en Contenidos → la materia → Preguntas.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className={`${styles.page} ${mando && (vista === 'agenda' || vista === 'alumnos') ? styles.pageConMando : ''}`}>
      <div className={styles.header}>
        <div>
          <h1 className={styles.pageTitle}>Entrevistas TC2007B</h1>
          <p className={styles.subtitulo}>
            Una pregunta por competencia e intento: cada competencia admite hasta {MAX_INTENTOS}{' '}
            entrevistas. Los alumnos no ven nada de esto y no afecta a su calificación.
          </p>
        </div>
        <div className={styles.headerLado}>
          {/* El tiempo es del módulo, no de cada pregunta: se ve y se ajusta una
              vez, aquí, y vale para todo el grupo. */}
          <div className={styles.duracion}>
            <Icon name="timer" size="sm" />
            {editandoDuracion ? (
              <>
                <input
                  className={styles.duracionInput}
                  type="number"
                  min={15}
                  max={3600}
                  autoFocus
                  value={duracionBorrador}
                  onChange={(e) => setDuracionBorrador(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') guardarDuracion();
                    if (e.key === 'Escape') setEditandoDuracion(false);
                  }}
                  placeholder={String(duracionVigente)}
                />
                <button className={styles.enlaceBtn} onClick={guardarDuracion}>Guardar</button>
                <button className={styles.enlaceBtn} onClick={() => setEditandoDuracion(false)}>Cancelar</button>
              </>
            ) : (
              <>
                <span>
                  Tiempo: <strong>{formatearDuracion(duracionVigente)}</strong>
                  {fuenteDuracion && <span className={styles.duracionFuente}> ({fuenteDuracion})</span>}
                </span>
                <button
                  className={styles.enlaceBtn}
                  onClick={() => {
                    setDuracionBorrador(duracion?.grupo == null ? '' : String(duracion.grupo));
                    setEditandoDuracion(true);
                  }}
                  title="Ajustar el tiempo solo para este grupo; vacío vuelve al de la materia"
                >
                  editar
                </button>
              </>
            )}
          </div>
          <span className={styles.contador}>{llenos} de {totalHuecos} asignadas</span>
        </div>

        {/* El manual del grupo, debajo del tiempo: los dos son lo mismo —cómo
            está configurado el módulo aquí— y se tocan una vez al semestre. */}
        <div className={styles.duracion}>
          {editandoManual ? (
            <>
              <span>Manual de competencias:</span>
              <input
                className={styles.manualInput}
                type="url"
                autoFocus
                value={manualBorrador}
                disabled={guardandoManual}
                onChange={(e) => setManualBorrador(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void guardarManual();
                  if (e.key === 'Escape') setEditandoManual(false);
                }}
                placeholder="https://… el documento que el alumno tiene que leerse"
              />
              <button className={styles.enlaceBtn} disabled={guardandoManual} onClick={() => void guardarManual()}>
                {guardandoManual ? 'Guardando…' : 'Guardar'}
              </button>
              <button className={styles.enlaceBtn} disabled={guardandoManual} onClick={() => setEditandoManual(false)}>
                Cancelar
              </button>
            </>
          ) : (
            <>
              <span>
                <Icon name="menu_book" size="sm" /> Manual de competencias:{' '}
                {manualUrl ? (
                  <a
                    className={styles.manualEnlace}
                    href={manualUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {manualUrl}
                  </a>
                ) : (
                  <span className={styles.duracionFuente}>sin poner</span>
                )}
              </span>
              <button
                className={styles.enlaceBtn}
                onClick={() => { setManualBorrador(manualUrl); setEditandoManual(true); }}
                title="El enlace que el alumno ve al agendar su entrevista"
              >
                {manualUrl ? 'editar' : 'poner'}
              </button>
            </>
          )}
        </div>
      </div>

      {error && <div className={styles.error} onClick={() => setError('')}>{error}</div>}
      {aviso && <div className={styles.aviso} onClick={() => setAviso('')}>{aviso}</div>}

      <div className={styles.tabs}>
        {/* El día de las entrevistas manda sobre las otras dos: el orden no lo
            decide el profesor al repartir, lo escriben los alumnos al apuntarse. */}
        <button
          className={`${styles.tab} ${vista === 'agenda' ? styles.tabActiva : ''}`}
          onClick={() => setVista('agenda')}
        >
          <Icon name="event_available" size="sm" /> Agenda
        </button>
        <button
          className={`${styles.tab} ${vista === 'alumnos' ? styles.tabActiva : ''}`}
          onClick={() => setVista('alumnos')}
        >
          <Icon name="group" size="sm" /> Por alumno
        </button>
        {/* El camino inverso: leer la pregunta entera y decidir a quién le va.
            Es el orden en que se piensa cuando se personaliza. */}
        <button
          className={`${styles.tab} ${vista === 'preguntas' ? styles.tabActiva : ''}`}
          onClick={() => setVista('preguntas')}
        >
          <Icon name="quiz" size="sm" /> Por pregunta
        </button>
        {/* Práctica, no entrevista: las preguntas apartadas para asesoría, cada
            una con su visor sin reloj. */}
        <button
          className={`${styles.tab} ${vista === 'asesorias' ? styles.tabActiva : ''}`}
          onClick={() => setVista('asesorias')}
        >
          <Icon name="school" size="sm" /> Asesorías
        </button>
      </div>

      {/* El filtro de competencia no es un filtro: es el MODO de trabajo, y por
          eso manda sobre las dos vistas y sobre lo que reparte el botón. En la
          agenda no pinta nada: ahí el orden y la competencia los trae la cita. */}
      {/* `hidden` no bastaba: el `display: flex` de la clase lo pisa. */}
      {vista !== 'agenda' && (
      <div className={styles.filtros}>
        <span className={styles.chipsTitulo}>Competencia:</span>
        <button
          className={`${styles.chip} ${competenciaActiva === null ? styles.chipActivo : ''}`}
          onClick={() => setCompetenciaActiva(null)}
        >
          todas
        </button>
        {competencias.map((c) => (
          <button
            key={c.id}
            className={`${styles.chip} ${competenciaActiva === c.id ? styles.chipActivo : ''}`}
            onClick={() => setCompetenciaActiva(competenciaActiva === c.id ? null : c.id)}
            title={`${c.total} preguntas en el banco de esta competencia`}
          >
            {c.nombre} <span className={styles.chipContador}>{c.total}</span>
          </button>
        ))}

        {/* El intento solo tiene sentido dentro de una competencia: con «todas»
            la tabla enseña los dos a la vez. */}
        {competenciaActiva && vista !== 'asesorias' && (
          <span className={styles.intentos}>
            <span className={styles.chipsTitulo}>Intento:</span>
            {Array.from({ length: MAX_INTENTOS }, (_, i) => i + 1).map((n) => (
              <button
                key={n}
                className={`${styles.chip} ${intentoActivo === n ? styles.chipActivo : ''}`}
                onClick={() => setIntentoActivo(n)}
                title={n === 1 ? 'Primera entrevista' : 'Segunda oportunidad'}
              >
                {n}.º
              </button>
            ))}
          </span>
        )}
      </div>
      )}

      {vista === 'agenda' ? (
        <>
          <div className={styles.barra}>
            <div className={styles.dias}>
              {porFecha.length === 0 && (
                <span className={styles.hint}>Todavía no has abierto ningún día.</span>
              )}

              {/* Primero el DÍA, en una tira horizontal de fichas de calendario:
                  número grande arriba, día de la semana debajo y la ocupación
                  al pie. Antes era una línea de texto —«jueves 3 de sep 2/48»—
                  y con un semestre abierto todas se leían iguales; con la fecha
                  desmontada en renglones se localiza «el 3» de un vistazo y la
                  barra dice de lejos cuánto queda por llenar, que es lo que se
                  mira al abrir esta pestaña.

                  El mes NO va en la ficha: se rotula una vez por grupo. En la
                  ficha se repetiría en cada una de las quince del mes sin
                  distinguir ninguna, y al desplazarse es justo el dato que se
                  pierde. */}
              {porFecha.length > 0 && (
                <div className={styles.tiraDia} ref={tiraDias}>
                  {porFecha.map((f) => {
                    const activa = fechaActiva?.clave === f.clave;
                    const lleno = f.huecos > 0 ? Math.round((f.citas / f.huecos) * 100) : 0;
                    return (
                      <Fragment key={f.clave}>
                        {f.mesRotulo && (
                          <span className={styles.rotuloMes} aria-hidden="true">{f.mesRotulo}</span>
                        )}
                        <button
                          data-activo={activa || undefined}
                          // Soltar a alguien encima lo manda a ese día. Solo con
                          // UN horario: con varios no hay respuesta a «a cuál».
                          data-zona={arrastrando && f.bloques.length === 1
                            ? `${ZONA_DIA}${f.bloques[0].id}`
                            : undefined}
                          className={[
                            styles.chipDia,
                            activa ? styles.chipDiaActivo : '',
                            f.hoy ? styles.chipDiaHoy : '',
                            arrastrando && f.bloques.length === 1 ? styles.chipSoltable : '',
                            zona === `${ZONA_DIA}${f.bloques[0].id}` ? styles.chipDestino : '',
                          ].filter(Boolean).join(' ')}
                          onClick={() => {
                            elegidoAMano.current = true;
                            setDiaActivo(f.bloques[0].id);
                          }}
                          // El rótulo accesible lleva la fecha ENTERA: en la
                          // ficha está repartida en tres trozos y leída seguida
                          // sonaría «3 jue 2/48».
                          aria-label={`${f.etiqueta}${f.hoy ? ' (hoy)' : ''}: ${f.citas} de ${f.huecos} lugares agendados, ${f.evaluadas} calificadas`}
                          title={[
                            f.etiqueta,
                            f.bloques.length === 1
                              ? rangoHoras(f.bloques[0].inicio, f.bloques[0].fin)
                              : `${f.bloques.length} bloques`,
                            `${f.citas} de ${f.huecos} lugares agendados`,
                            `${f.evaluadas} calificada${f.evaluadas === 1 ? '' : 's'}, ${f.citas - f.evaluadas} por calificar`,
                          ].join(' · ')}
                        >
                          <span className={styles.chipDiaNumero}>{f.numero}</span>
                          <span className={styles.chipDiaSemana}>{f.diaSemana}</span>
                          {/* Va con la fecha y ANTES de la ocupación, aunque sea
                              el dato menos importante de los tres: es el único
                              renglón que no todas las fichas llevan, y detrás
                              empujaba la barra hacia abajo solo en las suyas,
                              que es lo que descuadraba la tira. */}
                          {f.bloques.length > 1 && (
                            <span className={styles.chipDiaHorarios}>
                              {f.bloques.length} horarios
                            </span>
                          )}
                          {/* Agendados sobre lugares. La cifra manda —es la que
                              se apunta— y la barra solo la acompaña: de lejos
                              distingue el día que va lleno del que está vacío
                              sin tener que leer dos números. */}
                          <span className={styles.chipDiaOcupacion}>
                            <span className={styles.chipDiaCuenta}>{f.citas}/{f.huecos}</span>
                            <span className={styles.chipDiaBarra} aria-hidden="true">
                              <span
                                className={styles.chipDiaBarraLlena}
                                style={{ width: `${lleno}%` }}
                              />
                            </span>
                          </span>
                          {/* Las ya calificadas, en su propio renglón y con la
                              palabra: pegadas a la cifra de agendados no se
                              sabía cuál era cuál. Se reserva el renglón aunque
                              sea 0 para que todas las fichas midan lo mismo. */}
                          <span
                            className={styles.chipDiaEvaluadas}
                            style={f.evaluadas > 0 ? undefined : { visibility: 'hidden' }}
                          >
                            ✓ {f.evaluadas} calif.
                          </span>
                        </button>
                      </Fragment>
                    );
                  })}
                </div>
              )}

              {/* Y después sus horarios, solo cuando hay más de uno: con uno
                  solo, una segunda tira con un único chip es una línea que no
                  dice nada. */}
              {fechaActiva && fechaActiva.bloques.length > 1 && (
                <div className={styles.tiraDia}>
                  {fechaActiva.bloques.map((d) => (
                      <button
                        key={d.id}
                        className={`${styles.chip} ${styles.chipBloque} ${diaActivo === d.id ? styles.chipActivo : ''}`}
                        onClick={() => {
                          elegidoAMano.current = true;
                          setDiaActivo(d.id);
                        }}
                        title={d.nota || rangoHoras(d.inicio, d.fin)}
                      >
                        {rangoHoras(d.inicio, d.fin)}
                        <span className={styles.chipContador}>
                          {d.huecos.filter((h) => h.cita).length}/{d.huecos.length}
                        </span>
                        {d.cerrado && <Icon name="lock" size="sm" />}
                      </button>
                  ))}
                </div>
              )}
            </div>
            <div className={styles.acciones}>
              <DashButton variant="outline" onClick={() => setCreandoDia(true)}>
                <Icon name="add" size="sm" /> Abrir días
              </DashButton>
              <DashButton
                onClick={() => {
                  abrirPantalla();
                  setMandoAbierto(true);
                  // SIEMPRE por el primero de este día, aunque hubiera algo
                  // puesto de otro: es lo que se pide al pulsar «Proyectar el
                  // día», y si no, cambiar de día dejaba el mando en un alumno
                  // que no estaba en la fila que se mira.
                  const primera = paraProyectar[0];
                  if (primera && primera.asignacion.id !== proyeccion?.asignacionId) {
                    proyectar({ asignacionId: primera.asignacion.id });
                  }
                }}
                disabled={paraProyectar.length === 0}
                title="Abre la pantalla de proyección empezando por la primera cita de este día"
              >
                <Icon name="cast" size="sm" /> Proyectar el día
              </DashButton>
            </div>
          </div>

          {movida && !arrastrando && (
            /* Mover a alguien lo saca de donde estaba: si el destino quedó
               fuera de lo que se ve, el cambio no se nota. Se dice. */
            <p className={styles.movida} role="status">
              <Icon name="check_circle" size="sm" /> {movida}
            </p>
          )}

          {dia && (
            <>
              <div className={styles.diaCabecera}>
                <span className={styles.diaRango}>
                  <Icon name="schedule" size="sm" /> {rangoHoras(dia.inicio, dia.fin)}
                  {' · '}bloques de {formatearDuracion(dia.duracionSegundos)}
                </span>
                {dia.nota && <span className={styles.diaNota}>{dia.nota}</span>}
                {/* Botones y no enlaces: son acciones sobre el día, y como
                    enlaces subrayados se leían como navegación —y «Borrar el
                    día» pesa lo mismo que «Cerrar reservas», que no es el caso—. */}
                <span className={styles.diaAcciones}>
                  <button
                    className={styles.botonDia}
                    onClick={() => setBitacora({ hueco: null })}
                    title="Quién reservó, canceló o movió cada hueco de este día, y cuándo"
                  >
                    <Icon name="history" size="sm" /> Bitácora
                  </button>
                  <button
                    className={styles.botonDia}
                    onClick={() => cerrarOReabrir(dia)}
                    title={dia.cerrado
                      ? 'Volver a admitir reservas'
                      : 'Dejar de admitir reservas sin borrar lo agendado'}
                  >
                    <Icon name={dia.cerrado ? 'lock_open' : 'lock'} size="sm" />
                    {dia.cerrado ? 'Reabrir' : 'Cerrar reservas'}
                  </button>
                  <button
                    className={`${styles.botonDia} ${styles.botonDiaPeligro}`}
                    onClick={() => borrarDia(dia)}
                    title="Borrar el día de la agenda"
                  >
                    <Icon name="delete" size="sm" /> Borrar el día
                  </button>
                </span>
              </div>

              {/* La tabla se desplaza DENTRO de su caja, y no la página.
                  Mientras se arrastra la lista se abre a los cuarenta y ocho
                  huecos: sin un contenedor propio, la página crecería de golpe
                  y el hook no tendría qué desplazar al llegar al borde —llevar
                  a alguien de las 10:30 a las 12:55 sería imposible sin soltar. */}
              <div
                className={`${styles.cuerpoAgenda} ${arrastrando ? styles.cuerpoEnArrastre : ''}`}
                ref={cuerpoAgenda}
              >
              <table className={`${styles.tabla} ${styles.tablaAgenda}`}>
                <thead>
                  {/* Hora, alumno y acciones se quedan fijos y lo único que se
                      desplaza de lado, si no cabe, es la pregunta: es lo que se
                      lee, y lo demás es para situarse y actuar. Competencia y
                      pregunta van juntas porque la competencia es la etiqueta
                      de la pregunta; separadas, la competencia se comía un
                      cuarto del ancho y el enunciado se cortaba a media frase. */}
                  <tr>
                    <th className={`${styles.agHora} ${styles.fija}`}>Hora</th>
                    <th className={`${styles.agAlumno} ${styles.fija}`}>Alumno</th>
                    <th className={styles.agPregunta}>Competencia y pregunta</th>
                    <th className={`${styles.agAcciones} ${styles.fija}`}>
                      <span className={styles.srOnly}>Acciones</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {/* UNA FILA POR HUECO, sin agrupar los vacíos.
                      Antes los vacíos seguidos se resumían en «sin entrevistas
                      hasta las 09:10 · 2 libres». Se lee bien, pero sobre un
                      resumen no se puede actuar: cerrar las 09:00 y dejar
                      abiertas las 09:05 no tiene dónde pulsarse. Y cerrar
                      huecos sueltos es justo lo que el profesor hace —tapar la
                      comida, el rato de la otra clase—, así que manda eso. */}
                  {filaDelDia.map((f) => {
                    if (!f.cita) {
                      const encima = zona === f.inicio && !f.cerrado;
                      const yendo = huecosEnVuelo.has(f.inicio);
                      // Este hueco es el destino de un traslado que va en vuelo.
                      const recibiendo = moviendo?.destino === f.inicio && moviendo.diaId === dia.id;
                      return (
                        <tr
                          key={`libre-${f.inicio}`}
                          // Un hueco cerrado no recibe a nadie: soltar ahí sería
                          // meter una cita en el rato que se acaba de tapar.
                          data-zona={f.cerrado ? undefined : f.inicio}
                          className={[
                            styles.filaVacia,
                            f.cerrado ? styles.filaCerrada : styles.filaSoltable,
                            encima || recibiendo ? styles.filaDestino : '',
                            yendo ? styles.filaEnVuelo : '',
                          ].filter(Boolean).join(' ')}
                        >
                          <td className={`${styles.agHora} ${styles.fija}`}>
                            {hora(f.inicio)}
                            {/* El cierre va al servidor y vuelve. Sin decirlo,
                                picar tres candados seguidos no da señal de que
                                los tres entraron y se vuelven a picar. */}
                            {(yendo || recibiendo)
                              && <span className={styles.girandoFila} aria-label="Guardando" />}
                          </td>
                          {/* Mientras se arrastra, solo el hueco de DEBAJO DEL
                              PUNTERO dice algo, y dice a quién va a recibir:
                              cuarenta y ocho filas repitiendo «soltar aquí» son
                              cuarenta y ocho iguales y no se sabe en cuál se
                              está. */}
                          <td className={`${styles.agAlumno} ${styles.fija}`}>
                            {/* Soltado ya: el hueco dice a quién está esperando
                                mientras el servidor contesta. Antes se quedaba
                                en «libre» y el cambio aparecía de golpe. */}
                            {recibiendo
                              ? <span className={styles.destinoAviso}>
                                  <Icon name="south_east" size="sm" />
                                  Llegando: {moviendo.quien}…
                                </span>
                              : encima
                              ? <span className={styles.destinoAviso}>
                                  <Icon name="south_east" size="sm" />
                                  Aquí: {arrastrando?.alumno?.name}
                                </span>
                              : f.cerrado
                                ? <span className={styles.cerradoAviso}>
                                    <Icon name="lock" size="sm" /> cerrado
                                  </span>
                                : <span className={styles.libreTenue}>libre</span>}
                          </td>
                          <td className={styles.agPregunta} />
                          <td className={`${styles.agAcciones} ${styles.fija}`}>
                            {/* Las acciones salen al pasar por encima: con
                                cuarenta y ocho filas, dos iconos fijos en cada
                                una tapan la agenda que se está leyendo. El
                                candado de un hueco cerrado sí se queda: es lo
                                que explica por qué esa fila está apagada. */}
                            {!arrastrando && !recibiendo && (
                              <button
                                className={`${styles.iconBtn} ${styles.accionHover}`}
                                onClick={() => setBitacora({ hueco: f.inicio })}
                                title="Quién ha reservado o soltado este hueco"
                              >
                                <Icon name="history" size="sm" />
                              </button>
                            )}
                            {!arrastrando && !recibiendo && !f.cerrado && (
                              <button
                                className={`${styles.iconBtn} ${styles.accionHover}`}
                                disabled={yendo}
                                onClick={() => setAsignandoEn(f.inicio)}
                                title="Apuntar a alguien en este hueco"
                              >
                                <Icon name="person_add" size="sm" />
                              </button>
                            )}
                            {!arrastrando && !recibiendo && (
                              <button
                                className={`${styles.iconBtn} ${f.cerrado ? '' : styles.accionHover}`}
                                disabled={yendo}
                                onClick={() => void cerrarHueco(dia.id, f.inicio, !f.cerrado)}
                                title={f.cerrado
                                  ? 'Volver a ofrecer este hueco'
                                  : 'Cerrar este hueco: nadie podrá apuntarse a esta hora'}
                              >
                                <Icon name={f.cerrado ? 'lock_open' : 'block'} size="sm" />
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    }
                    const { inicio, cita, alumno, asignacion } = f;
                    const enPantalla = !!asignacion && asignacion.id === proyeccion?.asignacionId;
                    // Al soltar, `arrastrando` ya se vació: manda `moviendo`.
                    const viajando = moviendo?.citaId === cita!.id;
                    // La entrega se pide con antelación, así que la hora de la
                    // cita es también el plazo: si no se cumplió, se dice AQUÍ.
                    // Con el reloj del servidor, que es el que decide si el
                    // plazo venció.
                    const problema = problemaDeEvidencias(
                      cita!.evidencias, inicio, new Date(ahora + desfaseRef.current),
                    );
                    // Una entrevista que ya se hizo no se mueve: el intento
                    // sale del orden de las citas, y tocarla le cambiaría la
                    // pregunta a esta o a su otra cita. Cancelarla sí se
                    // puede, como acción especial que devuelve el intento.
                    const pasada = huecoPasado(inicio, dia.duracionSegundos);
                    const preguntaCongelada = pasada && !!asignacion && !asignacion.pendiente;
                    const evaluada = citaEvaluada(cita!, asignacion);
                    return (
                      <tr
                        key={inicio}
                        onPointerDown={asignandoCita || pasada ? undefined : iniciar(cita!)}
                        className={[
                          styles.filaCita,
                          enPantalla ? styles.filaProyectada : '',
                          arrastrando?.id === cita!.id || viajando ? styles.filaAtenuada : '',
                        ].filter(Boolean).join(' ')}
                        title={pasada
                          ? 'Esta entrevista ya pasó: no se puede cambiar de hora'
                          : 'Arrástralo para cambiarlo de hora'}
                      >
                        <td className={`${styles.agHora} ${styles.fija}`}>
                          {/* La hora en rojo es el aviso de que hay algo que
                              mirar con este alumno ANTES de sentarse con él.
                              Va aquí y no en una columna aparte porque la hora
                              es lo que se recorre al leer el día, y una columna
                              más de avisos se mira solo cuando ya se sabe que
                              hay que mirarla. */}
                          <strong
                            className={problema ? styles.horaConProblema : ''}
                            title={problema === 'sin-entregar'
                              ? `Ya pasó el plazo —se pide con ${HORAS_ANTELACION_EVIDENCIA} h hábiles de antelación— y no ha subido ninguna evidencia`
                              : problema === 'tarde'
                                ? `Subió evidencias con menos de ${HORAS_ANTELACION_EVIDENCIA} h hábiles de antelación`
                                : undefined}
                          >
                            {problema && (
                              <Icon
                                name={problema === 'sin-entregar' ? 'error' : 'schedule'}
                                size="sm"
                              />
                            )}
                            {hora(inicio)}
                          </strong>
                          {problema && (
                            <span className={styles.avisoEntrega}>
                              {problema === 'sin-entregar' ? 'sin entregar' : 'entregó tarde'}
                            </span>
                          )}
                          {viajando && <span className={styles.girandoFila} aria-label="Moviendo" />}
                        </td>
                        <td className={`${styles.agAlumno} ${styles.fija}`}>
                          {/* Con un bloque de veinte citas, el profesor tiene que
                              saber por dónde va calificando sin abrir las notas
                              de cada uno. Una palomita junto al nombre basta. */}
                          <span className={styles.alumnoNombre}>
                            {evaluada && (
                              <span
                                className={styles.evaluadaMarca}
                                role="img"
                                title={`Ya evaluado: su ${cita!.intento}.º intento`}
                                aria-label="Ya evaluado"
                              >
                                <Icon name="check_circle" size="sm" />
                              </span>
                            )}
                            {cita!.alumno?.name}
                          </span>
                          <span className={styles.alumnoMatricula}>{cita!.alumno?.matricula}</span>
                        </td>
                        <td className={styles.agPregunta}>
                          <span className={styles.agCompetencia}>
                            <span className={styles.competenciaTag}>
                              {cita!.competencia?.nombre ?? 'Sin competencia'}
                            </span>
                            <span className={styles.historialIntento}>{cita!.intento}.º intento</span>
                          </span>
                          {/* La celda ES el botón de asignar: el aviso se pulsa
                              para poner la pregunta que falta, y una vez puesta
                              se pulsa el enunciado para cambiarla. Antes había
                              que irse a la pestaña de preguntas, buscar al
                              alumno y volver, con el siguiente ya sentándose.

                              El intento no se pregunta: es el de ESTA cita, el
                              que el alumno eligió al apuntarse. */}
                          {alumno && cita!.competencia ? (
                            <button
                              className={`${styles.celdaPreguntaCita} ${asignacion?.pendiente ? styles.pendiente : ''}`}
                              disabled={preguntaCongelada}
                              onClick={() => setEligiendoPara({
                                alumnoId: alumno.id,
                                competenciaId: cita!.competencia!.id,
                                intentoFijo: cita!.intento,
                              })}
                              title={preguntaCongelada
                                ? TITULO_CONGELADA
                                : asignacion?.pregunta
                                  ? `Cambiar la pregunta de su ${cita!.intento}.º intento`
                                  : `Elegir la pregunta de su ${cita!.intento}.º intento`}
                            >
                              {asignacion?.pregunta ? (
                                <>
                                  {/* ENTERA: el nombre ya ocupa varias
                                      líneas, así que hay alto de sobra para
                                      leerla sin abrir nada. */}
                                  <span className={styles.preguntaTitulo}>
                                    {resumenPregunta(asignacion.pregunta.texto, Infinity)}
                                  </span>
                                  {asignacion.pregunta.archivada && (
                                    <span
                                      className={styles.archivadaTag}
                                      title="Esta pregunta ya no está en el banco"
                                    >
                                      archivada
                                    </span>
                                  )}
                                  {asignacion.pendiente && (
                                    <span className={styles.guardando} title="Guardando…">
                                      <Icon name="sync" size="sm" />
                                    </span>
                                  )}
                                </>
                              ) : (
                                <span className={styles.sinPreguntaAviso}>
                                  <Icon name="warning" size="sm" />
                                  Sin pregunta para su {cita!.intento}.º intento
                                </span>
                              )}
                            </button>
                          ) : (
                            /* Sin competencia, o con un alumno que ya no está en
                               el roster, no hay hueco al que asignar nada: se
                               dice y no se ofrece un botón que no haría nada. */
                            <span className={styles.sinPregunta}>—</span>
                          )}
                        </td>
                        <td className={`${styles.agAcciones} ${styles.fija}`}>
                          <button
                            className={`${styles.iconBtn} ${enPantalla ? styles.iconBtnOn : ''}`}
                            disabled={!asignacion || !!asignacion.pendiente}
                            onClick={() => asignacion && proyectarDesdeFila(asignacion.id)}
                            title="Poner esta pregunta en la pantalla y bajar al mando"
                          >
                            <Icon name="cast" size="sm" />
                          </button>
                          {/* Si entregó o no, de un vistazo y sin abrir nada:
                              es lo primero que se mira al sentarse con alguien.
                              Encendido = hay evidencias; apagado = no subió. */}
                          <button
                            className={`${styles.iconBtn} ${cita!.evidencias.length > 0 ? styles.iconBtnOn : ''}`}
                            disabled={cita!.evidencias.length === 0}
                            onClick={() => setEvidenciasDe(cita!)}
                            title={cita!.evidencias.length > 0
                              ? `Ver sus ${cita!.evidencias.length} evidencia${cita!.evidencias.length === 1 ? '' : 's'}`
                              : 'No ha subido evidencias'}
                          >
                            <Icon name={cita!.evidencias.length > 0 ? 'attachment' : 'block'} size="sm" />
                          </button>
                          <button
                            className={`${styles.iconBtn} ${alumno?.asignaciones.some((a) => a.nota) ? styles.iconBtnOn : ''}`}
                            disabled={!alumno}
                            onClick={() => alumno && setNotasDe(alumno.id)}
                            title="Notas de todos sus intentos"
                          >
                            <Icon name="edit_note" size="sm" />
                          </button>
                          <button
                            className={styles.iconBtn}
                            onClick={() => setBitacora({ hueco: inicio })}
                            title="Bitácora de este hueco: quién lo reservó, soltó o movió, y cuándo"
                          >
                            <Icon name="history" size="sm" />
                          </button>
                          <button
                            className={`${styles.iconBtn} ${pasada ? styles.iconBtnFueraDeTiempo : ''}`}
                            onClick={() => cancelarCita(cita!, pasada, asignacion)}
                            title={pasada
                              ? 'Cancelar fuera de tiempo: la entrevista ya pasó y se le devuelve el intento'
                              : 'Cancelar esta cita (no llegó, se cambió de día…)'}
                          >
                            <Icon name="close" size="sm" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  {filaDelDia.length === 0 && (
                    <tr><td colSpan={4} className={styles.vacio}>Ese día no tiene huecos.</td></tr>
                  )}
                </tbody>
              </table>
              </div>
            </>
          )}
        </>
      ) : vista === 'alumnos' ? (
        <>
          <div className={styles.barra}>
            <div className={styles.filtrosIzq}>
              <input
                className={styles.buscador}
                type="search"
                value={busqueda}
                onChange={(e) => setBusqueda(e.target.value)}
                placeholder="Buscar alumno..."
              />
              <label className={styles.check}>
                <input type="checkbox" checked={soloSinAsignar} onChange={(e) => setSoloSinAsignar(e.target.checked)} />
                <span>Solo a quien le falta</span>
              </label>
            </div>
            <div className={styles.acciones}>
              <DashButton
                variant="outline"
                onClick={repartir}
                disabled={sinLlenar === 0 || guardando > 0}
                title={competenciaActiva
                  ? `Da una pregunta de esta competencia a cada alumno sin ${intentoActivo}.º intento`
                  : 'Llena todos los huecos vacíos: cada competencia y cada intento'}
              >
                Repartir al grupo ({sinLlenar})
              </DashButton>
              <DashButton
                onClick={() => {
                  abrirPantalla();
                  // Si no hay nada puesto, empieza por el primero de la lista tal
                  // como se está viendo; si ya lo hay, solo trae la pestaña.
                  if (!proyeccion?.asignacionId && paraProyectar[0]) {
                    proyectar({ asignacionId: paraProyectar[0].asignacion.id });
                  }
                }}
                disabled={paraProyectar.length === 0 && !proyeccion?.asignacionId}
                title="Abre la pantalla de proyección en otra pestaña; se maneja desde aquí"
              >
                <Icon name="cast" size="sm" /> Proyectar
              </DashButton>
            </div>
          </div>

          <table className={styles.tabla}>
            <thead>
              <tr>
                <th>Alumno</th>
                <th>{competenciaActiva ? `Pregunta · ${intentoActivo}.º intento` : 'Intentos por competencia'}</th>
                {competenciaActiva && <th>Nota para ti</th>}
                <th className={styles.colAcciones}>{competenciaActiva ? 'Acciones' : ''}</th>
              </tr>
            </thead>
            <tbody>
              {visibles.length === 0 && (
                <tr><td colSpan={4} className={styles.vacio}>No hay alumnos que mostrar.</td></tr>
              )}
              {visibles.map((alumno) => {
                const unica = competenciaActiva
                  ? asignacionDe(alumno, competenciaActiva, intentoActivo)
                  : null;
                return (
                  <tr
                    key={alumno.id}
                    className={`${unica?.usada ? styles.filaUsada : ''} ${
                      alumno.asignaciones.some((a) => a.id === proyeccion?.asignacionId)
                        ? styles.filaProyectada : ''}`}
                  >
                    <td>
                      <span className={styles.alumnoNombre}>{alumno.name}</span>
                      <span className={styles.alumnoMatricula}>{alumno.matricula}</span>
                    </td>

                    {competenciaActiva ? (
                      <td>
                        <button
                          className={`${styles.celdaPregunta} ${unica ? '' : styles.celdaVacia} ${unica?.pendiente ? styles.pendiente : ''}`}
                          disabled={congelada(unica)}
                          onClick={() => setEligiendoPara({
                            alumnoId: alumno.id,
                            competenciaId: competenciaActiva,
                            // Desde el modo de trabajo el intento lo eligió el
                            // profesor arriba: lo que se elija va ahí.
                            intentoFijo: intentoActivo,
                          })}
                          title={congelada(unica)
                            ? TITULO_CONGELADA
                            : unica ? 'Cambiar la pregunta' : 'Elegir pregunta'}
                        >
                          {unica?.pregunta ? (
                            <>
                              <span className={styles.preguntaTitulo}>
                                {resumenPregunta(unica.pregunta.texto, 70)}
                              </span>
                              {unica.pregunta.archivada && (
                                <span className={styles.archivadaTag} title="Esta pregunta ya no está en el banco">archivada</span>
                              )}
                              {unica.pendiente && (
                                <span className={styles.guardando} title="Guardando…">
                                  <Icon name="sync" size="sm" />
                                </span>
                              )}
                            </>
                          ) : (
                            <span className={styles.sinPregunta}>Sin asignar</span>
                          )}
                        </button>
                      </td>
                    ) : (
                      // Vista de conjunto: un chip por hueco. Sirve para ver de
                      // un vistazo a quién le falta qué, no para trabajar.
                      <td>
                        <div className={styles.chipsHuecos}>
                          {competencias.map((c, i) => {
                            const llenos = llenosEn(alumno, c.id);
                            const libre = primerHuecoLibre(alumno, c.id);
                            const completa = llenos === MAX_INTENTOS;
                            const guardando = alumno.asignaciones.some(
                              (a) => a.pendiente && a.hueco?.startsWith(`${c.id}::`),
                            );
                            return (
                              <button
                                key={c.id}
                                // El matiz de SU competencia. Va en una propiedad
                                // y no en una clase por competencia porque
                                // cuántas hay lo decide la materia, no el CSS.
                                style={{
                                  '--tinte': `var(--tinte-competencia-${(i % TINTES_COMPETENCIA) + 1})`,
                                  '--tinte-texto': `var(--tinte-competencia-${(i % TINTES_COMPETENCIA) + 1}-texto)`,
                                } as CSSProperties}
                                className={`${styles.hueco} ${llenos > 0 ? styles.huecoParcial : ''} ${completa ? styles.huecoCompleto : ''} ${guardando ? styles.pendiente : ''}`}
                                // Un clic aquí llena el PRIMER intento libre; para
                                // trabajar uno concreto se entra por su modo.
                                onClick={() => setEligiendoPara({
                                  alumnoId: alumno.id,
                                  competenciaId: c.id,
                                  // Desde el mapa no hay intento elegido: cada
                                  // pregunta cae en el primero que esté libre.
                                  intentoFijo: null,
                                })}
                                title={completa
                                  ? `${c.nombre}: los ${MAX_INTENTOS} intentos asignados`
                                  : `${c.nombre}: asignar el ${libre}.º intento`}
                              >
                                <span className={styles.huecoNombre}>{c.nombre}</span>
                                <span className={styles.huecoCuenta}>{llenos}/{MAX_INTENTOS}</span>
                              </button>
                            );
                          })}
                        </div>
                      </td>
                    )}

                    {competenciaActiva && (
                      <td>
                        <NotaInline
                          key={unica?.id ?? 'sin'}
                          valor={unica?.nota ?? ''}
                          deshabilitado={!unica}
                          onGuardar={(nota) => unica && actualizar(unica.id, { nota })}
                        />
                      </td>
                    )}

                    <td className={styles.colAcciones}>
                      {competenciaActiva ? (
                        <>
                          <button
                            className={`${styles.iconBtn} ${unica && unica.id === proyeccion?.asignacionId ? styles.iconBtnOn : ''}`}
                            disabled={!unica?.pregunta}
                            // Poner en pantalla es una cosa y arrancar el reloj
                            // es otra: esto solo la pone, en «por iniciar», y
                            // lleva al mando, que es donde se arranca.
                            onClick={() => unica && proyectarDesdeFila(unica.id)}
                            title="Poner esta pregunta en la pantalla y subir al mando"
                          >
                            <Icon name="cast" size="sm" />
                          </button>
                          <button
                            className={`${styles.iconBtn} ${unica?.usada ? styles.iconBtnOn : ''}`}
                            disabled={!unica}
                            onClick={() => unica && actualizar(unica.id, { usada: !unica.usada })}
                            title={unica?.usada ? 'Marcar como pendiente' : 'Marcar como ya preguntada'}
                          >
                            <Icon name="check_circle" size="sm" />
                          </button>
                          <button
                            className={`${styles.iconBtn} ${alumno.asignaciones.some((a) => a.nota) ? styles.iconBtnOn : ''}`}
                            onClick={() => setNotasDe(alumno.id)}
                            title="Notas de todos sus intentos"
                          >
                            <Icon name="edit_note" size="sm" />
                          </button>
                          <button
                            className={styles.iconBtn}
                            onClick={() => abrirHistorial(alumno)}
                            title={`Historial (${alumno.totalAsignaciones})`}
                          >
                            <Icon name="history" size="sm" />
                          </button>
                          <button
                            className={styles.iconBtn}
                            disabled={!unica || unica.pendiente || congelada(unica)}
                            onClick={() => unica && quitar(unica)}
                            title={congelada(unica)
                              ? TITULO_CONGELADA
                              : 'Quitar la asignación y devolver la pregunta al banco'}
                          >
                            <Icon name="close" size="sm" />
                          </button>
                        </>
                      ) : (
                        <>
                          {/* Sin competencia elegida no hay columna de nota: son
                              cuatro huecos por fila. Se entra por aquí. */}
                          <button
                            className={`${styles.iconBtn} ${alumno.asignaciones.some((a) => a.nota) ? styles.iconBtnOn : ''}`}
                            onClick={() => setNotasDe(alumno.id)}
                            title="Notas de todos sus intentos"
                          >
                            <Icon name="edit_note" size="sm" />
                          </button>
                          <button
                            className={styles.iconBtn}
                            onClick={() => abrirHistorial(alumno)}
                            title={`Historial (${alumno.totalAsignaciones})`}
                          >
                            <Icon name="history" size="sm" />
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      ) : vista === 'asesorias' ? (
        <PanelAsesorias
          grupoId={grupoId!}
          // Solo el filtro de competencia: el buscador es de «Por pregunta» y
          // aquí no se ve, así que lo escrito allí no puede esconder nada.
          preguntas={preguntas.filter((p) => p.paraAsesoria && !p.archivada
            && (!competenciaActiva || (p.competenciaId ?? SIN_COMPETENCIA) === competenciaActiva))}
          headers={headers}
          onError={setError}
        />
      ) : (
        <>
          <div className={styles.barra}>
            <input
              className={styles.buscador}
              type="search"
              value={busquedaPregunta}
              onChange={(e) => setBusquedaPregunta(e.target.value)}
              placeholder="Buscar en las preguntas..."
            />
            <span className={styles.barraLado}>
              <span className={styles.contador}>
                {preguntasDeVista.filter((p) => !asignadosPorPregunta.has(p.id)).length} sin
                {' '}repartir de {preguntasDeVista.length}
              </span>
              {/* El banco de SUS materias, sin pasar por Contenidos: esa
                  pantalla es de administrador y además enseña todas. */}
              {(duracion?.materias ?? []).map((m) => (
                <Link
                  key={m.id}
                  to={`/admin/grupos/${grupoId}/preguntas/banco/${m.id}`}
                  className={styles.enlaceBanco}
                  title={`Agregar, editar o archivar las preguntas de ${m.nombre ?? m.clave ?? 'la materia'}`}
                >
                  <Icon name="edit_note" size="sm" />
                  {(duracion?.materias.length ?? 0) > 1
                    ? `Banco ${m.clave ?? m.nombre}`
                    : 'Administrar banco'}
                </Link>
              ))}
            </span>
          </div>

          <div className={styles.listaPreguntas}>
            {preguntasDeVista.length === 0 && (
              <p className={styles.vacio}>No hay preguntas que mostrar.</p>
            )}
            {preguntasDeVista.map((p) => {
              const suyos = asignadosPorPregunta.get(p.id) ?? [];
              // Lo que trae `uso` menos lo de casa: los otros grupos en curso.
              const enOtros = Math.max(0, (p.uso?.veces ?? 0) - suyos.length);
              const enVuelo = suyos.some((a) => a.asignaciones.some(
                (x) => x.pregunta?.id === p.id && x.pendiente,
              ));
              return (
                <article key={p.id} className={styles.tarjeta}>
                  <div className={styles.tarjetaMeta}>
                    {p.competencia && <span className={styles.competenciaTag}>{p.competencia.competencia}</span>}
                    {enOtros > 0 && (
                      <span className={styles.tomadaTag} title={p.uso?.quienes.join('\n')}>
                        <Icon name="history" size="sm" />
                        también en {enOtros} de otros grupos
                      </span>
                    )}
                    {p.uso?.algunaUsada && <span className={styles.libreTag}>ya preguntada</span>}
                  </div>
                  {/* El enunciado entero: es el motivo de esta vista. */}
                  <p className={styles.tarjetaTexto}>{p.texto}</p>
                  <div className={styles.tarjetaAcciones}>
                    <button
                      className={`${styles.asesoriaBtn} ${p.paraAsesoria ? styles.asesoriaBtnOn : ''}`}
                      onClick={() => void marcarAsesoria(p)}
                      aria-pressed={!!p.paraAsesoria}
                      title={p.paraAsesoria
                        ? 'Quitarla de las preguntas para asesoría'
                        : 'Apartarla para las asesorías'}
                    >
                      <Icon name={p.paraAsesoria ? 'bookmark' : 'bookmark_border'} size="sm" />
                      Asesoría
                    </button>
                    {/* El MISMO chip que en la vista por alumno, aquí del lado de
                        la pregunta: dice a cuántos les ha tocado y se pulsa para
                        repartirla. No hay tope —una pregunta se repite cuantas
                        veces haga falta—, así que la cuenta es informativa. */}
                    <button
                      className={`${styles.hueco} ${styles.huecoAccion} ${suyos.length > 0 ? styles.huecoLleno : ''} ${enVuelo ? styles.pendiente : ''}`}
                      onClick={() => setEligiendoAlumno(p)}
                      title={suyos.length === 0
                        ? 'Elegir a quién se la asignas'
                        : `Ya es de:\n${suyos.map((a) => a.name).join('\n')}`}
                    >
                      <Icon name={suyos.length > 0 ? 'group' : 'person_add'} size="sm" />
                      <span className={styles.huecoNombre}>
                        {suyos.length === 0 ? 'Asignar a un alumno' : 'Asignada a'}
                      </span>
                      {suyos.length > 0 && (
                        <span className={styles.huecoCuenta}>
                          {suyos.length} de {alumnos.length}
                        </span>
                      )}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}

      {/* Alumno → pregunta */}
      {/* La tarjeta que sigue al puntero. Fuera de la tabla para que no la
          recorte el desplazamiento. */}
      {arrastrando && posicion && (
        <div
          className={styles.fantasma}
          style={{ transform: `translate(${posicion.x}px, ${posicion.y}px)` }}
        >
          <span className={styles.fantasmaNombre}>{arrastrando.alumno?.name}</span>
          {/* La hora de destino viaja con el puntero: mirando la tarjeta ya se
              sabe dónde va a caer, sin tener que buscar cuál fila está
              encendida entre cuarenta y ocho. */}
          <span className={zona ? styles.fantasmaHora : styles.fantasmaFuera}>
            {zona
              ? (zona.startsWith(ZONA_DIA)
                ? '→ a ese día'
                : `→ ${hora(zona)}`)
              : 'suelta sobre un hueco libre'}
          </span>
        </div>
      )}

      {asignandoEn && (
        <AsignarCitaModal
          libres={libresDelDia}
          inicioSugerido={asignandoEn}
          competencias={agenda?.competencias ?? []}
          alumnos={alumnos}
          usados={usadosPorAlumno}
          maxIntentos={agenda?.reglas.maxIntentos ?? MAX_INTENTOS}
          guardando={asignandoCita}
          onAsignar={asignarCita}
          onCerrar={() => setAsignandoEn(null)}
        />
      )}

      {eligiendoPara && (() => {
        const alumno = alumnos.find((a) => a.id === eligiendoPara.alumnoId);
        if (!alumno) return null;
        const { competenciaId } = eligiendoPara;
        // Lo que ya tiene en ESTA competencia, sea del intento que sea.
        const suyas = alumno.asignaciones.filter((a) => a.hueco?.startsWith(`${competenciaId}::`));
        const destino = eligiendoPara.intentoFijo ?? primerHuecoLibre(alumno, competenciaId);
        // Con el intento FIJO —una cita de la agenda, o el modo de trabajo de
        // una competencia— el destino no es «el primer hueco libre» sino ese, y
        // si ya tiene pregunta lo que se elija la SUSTITUYE. El tope de intentos
        // no aplica entonces, porque no se añade ninguna: por eso «cambiar la
        // pregunta» se hace de un clic y no obliga a quitarla antes.
        //
        // Desde el mapa de competencias (intento libre) sigue sin aplicar: ahí
        // el hueco lo elige el programa, y sustituir sin avisar sería cambiarle
        // al alumno una pregunta que nadie señaló.
        const sustituye = eligiendoPara.intentoFijo !== null
          && !!asignacionDe(alumno, competenciaId, eligiendoPara.intentoFijo);
        // El hueco de destino ya tuvo su entrevista: su pregunta no se sustituye.
        const destinoCongelado = eligiendoPara.intentoFijo !== null
          && congelada(asignacionDe(alumno, competenciaId, eligiendoPara.intentoFijo));
        const nombreCompetencia = competencias.find((c) => c.id === competenciaId)?.nombre ?? '';
        return (
          <SelectorPregunta
            preguntas={preguntas.filter((p) => !p.archivada)}
            competencias={competencias}
            competenciaInicial={competenciaId}
            titulo={`Preguntas de ${alumno.name}`}
            subtitulo={destinoCongelado
              ? `${nombreCompetencia} · la entrevista de su ${destino}.º intento ya pasó: su pregunta ya no se cambia.`
              : sustituye
              ? `${nombreCompetencia} · lo que elijas sustituye la pregunta de su ${destino}.º intento.`
              : suyas.length >= MAX_INTENTOS
                ? `${nombreCompetencia} · ya tiene sus ${MAX_INTENTOS} intentos. Quita una para poner otra.`
                : `${nombreCompetencia} · lleva ${suyas.length} de ${MAX_INTENTOS}. Lo que elijas entra en el ${destino}.º intento.`}
            asignadas={new Map(suyas
              .filter((a) => a.pregunta?.id)
              .map((a) => [a.pregunta!.id, a.intento]))}
            permiteAgregar={!destinoCongelado && (sustituye || suyas.length < MAX_INTENTOS)}
            congeladas={new Set(suyas
              .filter((a) => a.pregunta?.id && congelada(a))
              .map((a) => a.pregunta!.id))}
            guardando={guardando > 0}
            onAlternar={(p) => {
              // Pulsar una que ya tiene la QUITA; pulsar otra la mete en el
              // hueco de destino, sustituyendo lo que hubiera ahí.
              const yaLaTiene = suyas.find((a) => a.pregunta?.id === p.id);
              // Una que todavía se está guardando no tiene id real: quitarla
              // daría un 404. Se ignora el clic hasta que confirme.
              if (yaLaTiene?.pendiente || congelada(yaLaTiene) || (!yaLaTiene && destinoCongelado)) return;
              if (yaLaTiene) quitar(yaLaTiene);
              else asignar([{ alumnoId: alumno.id, preguntaId: p.id, intento: destino }]);
            }}
            onCerrar={() => setEligiendoPara(null)}
          />
        );
      })()}

      {/* Pregunta → alumno */}
      {eligiendoAlumno && (() => {
        const competenciaId = eligiendoAlumno.competenciaId ?? SIN_COMPETENCIA;
        const suyos = asignadosPorPregunta.get(eligiendoAlumno.id) ?? [];
        return (
          <SelectorAlumno
            alumnos={alumnos}
            titulo="¿A quién se la asignas?"
            subtitulo={`${resumenPregunta(eligiendoAlumno.texto, 120)} — ${suyos.length === 0
              ? 'todavía no es de nadie'
              : `ya es de ${suyos.length} alumno${suyos.length === 1 ? '' : 's'}`}`}
            seleccionados={new Set(suyos.map((a) => a.id))}
            // A quien ya agotó sus intentos no se le puede añadir otra: se apaga
            // en vez de sustituirle una en silencio.
            sinHuecos={new Set(
              alumnos
                .filter((a) => llenosEn(a, competenciaId) >= MAX_INTENTOS)
                .map((a) => a.id),
            )}
            llenosPorAlumno={new Map(alumnos.map((a) => [a.id, llenosEn(a, competenciaId)]))}
            maxIntentos={MAX_INTENTOS}
            congelados={new Set(
              alumnos
                .filter((a) => congelada(a.asignaciones.find((x) => x.pregunta?.id === eligiendoAlumno.id)))
                .map((a) => a.id),
            )}
            guardando={guardando > 0}
            onAlternar={(alumno) => {
              // Pulsar a quien ya la tiene se la QUITA; a quien no, se la pone en
              // su primer intento libre de esa competencia.
              const ya = alumno.asignaciones.find((x) => x.pregunta?.id === eligiendoAlumno.id);
              if (ya?.pendiente || congelada(ya)) return;
              if (ya) quitar(ya);
              else {
                asignar([{
                  alumnoId: alumno.id,
                  preguntaId: eligiendoAlumno.id,
                  intento: primerHuecoLibre(alumno, competenciaId),
                }]);
              }
            }}
            onCerrar={() => setEligiendoAlumno(null)}
          />
        );
      })()}

      {/* Abrir un día: fecha y franja. Los huecos salen solos, del tiempo que
          rige en el grupo, y quedan congelados en el día para que cambiarlo
          después no mueva las citas que los alumnos ya tienen apuntadas. */}
      {creandoDia && (
        <AbrirDiasModal
          duracionSegundos={duracionVigente}
          guardando={guardandoDias}
          onSimular={simularLote}
          onAbrir={(bloques, nota) => void abrirDias(bloques, nota)}
          onCerrar={() => setCreandoDia(false)}
        />
      )}

      {/* Notas de un alumno, todas juntas. Es la vista que se abre antes de la
          segunda entrevista: qué se le preguntó ya y qué se apuntó entonces. */}
      {notasDe && (() => {
        const alumno = alumnos.find((a) => a.id === notasDe);
        if (!alumno) return null;
        const huecos = competencias.flatMap((c) => Array
          .from({ length: MAX_INTENTOS }, (_, i) => i + 1)
          .map((intento) => ({ competencia: c, intento, asignacion: asignacionDe(alumno, c.id, intento) }))
          .filter((h) => h.asignacion));
        // Por id del catálogo: la competencia del banco de preguntas y la de la
        // malla son la misma, y así el empate no depende de cómo esté escrito
        // el nombre. Sin fila no hay conexión para ese hueco, sin más.
        const enMalla = new Map(mallaAlumno.map((c) => [c.competenciaId, c]));
        return (
          <Modal isOpen onClose={() => setNotasDe(null)} title={`Notas — ${alumno.name}`} wide>
            <div className={styles.notasBarra}>
              <button
                type="button"
                className={styles.notasTapar}
                onClick={() => setPendientesVisibles((v) => !v)}
                title={pendientesVisibles
                  ? 'Tapar las preguntas de los intentos que todavía no ha tenido'
                  : 'Enseñar también las preguntas de los intentos que faltan'}
              >
                <Icon name={pendientesVisibles ? 'lock_open' : 'lock'} size="sm" />
                {pendientesVisibles ? 'Ocultar lo que falta' : 'Ver lo que falta'}
              </button>
              <button
                type="button"
                className={styles.notasTapar}
                onClick={() => setNotasVisibles((v) => !v)}
                title={notasVisibles
                  ? 'Tapar las notas: el enunciado se lee entero'
                  : 'Volver a enseñar las notas'}
              >
                <Icon name={notasVisibles ? 'visibility_off' : 'visibility'} size="sm" />
                {notasVisibles ? 'Ocultar notas' : 'Ver notas'}
              </button>
            </div>
            {huecos.length === 0 ? (
              <p className={styles.hint}>Todavía no tiene ninguna pregunta asignada.</p>
            ) : (
              <div className={styles.notasLista}>
                {huecos.map(({ competencia, intento, asignacion }) => {
                  const suHueco = porHueco.get(`${alumno.id}::${competencia.id}::${intento}`);
                  // Con el reloj del SERVIDOR: el del profesor puede ir
                  // adelantado, y de eso depende si se enseña la pregunta.
                  const terminado = intentoTerminado(
                    suHueco, new Date(ahora + desfaseRef.current),
                  );
                  return (
                  <div key={asignacion!.id} className={styles.notaBloque}>
                    <div className={styles.notaCabecera}>
                      <span className={styles.competenciaTag}>{competencia.nombre}</span>
                      <TagIntento intento={intento} />
                      {asignacion!.usada && <span className={styles.libreTag}>ya preguntada</span>}
                      {asignacion!.id === proyeccion?.asignacionId && (
                        <span className={styles.tomadaTag}>
                          <Icon name="cast" size="sm" /> en pantalla
                        </span>
                      )}
                    </div>
                    {/* Entero, sin cortar: recortado a 160 no se sabe qué se
                        le preguntó, que es justo lo que se viene a mirar. Pero
                        solo si ese intento YA PASÓ o se pidió verlo todo: la
                        pregunta de una entrevista que aún no ha ocurrido se le
                        estaría adelantando al alumno que está mirando. */}
                    {terminado || pendientesVisibles ? (
                      <p className={styles.notaEnunciado}>
                        {asignacion!.pregunta ? asignacion!.pregunta.texto : '—'}
                      </p>
                    ) : (
                      <p className={styles.pendienteAviso}>
                        <Icon name="lock" size="sm" />
                        {suHueco
                          ? `Todavía no le toca: ${fechaYHora(suHueco.inicio)}`
                          : 'Todavía no ha agendado este intento'}
                      </p>
                    )}
                    {/* Las evidencias, DENTRO del intento y no en filas aparte:
                        pertenecen a esta entrevista, y una fila por enlace
                        haría del modal una lista interminable. Se enseñan
                        siempre: son del alumno, no hay nada que adelantarle. */}
                    {(suHueco?.evidencias.length ?? 0) > 0 && (
                      <ListaEvidencias
                        evidencias={suHueco!.evidencias}
                        citaInicio={suHueco!.inicio}
                        voz="profesor"
                      />
                    )}
                    {/* La evaluación de la malla, si este grupo la lleva. Va
                        ANTES de la nota: es lo que cuenta para la calificación,
                        y la nota de abajo es el apunte privado. */}
                    {(() => {
                      const enLaMalla = enMalla.get(competencia.id);
                      if (!enLaMalla) return null;
                      const periodo = intento as 1 | 2;
                      return (
                        <EvaluacionIntento
                          competencia={enLaMalla}
                          periodo={periodo}
                          onGuardar={(cambios) => guardarEvaluacion(enLaMalla.id, periodo, cambios)}
                        />
                      );
                    })()}
                    {notasVisibles && (
                      <NotaInline
                        key={asignacion!.id}
                        valor={asignacion!.nota}
                        deshabilitado={!!asignacion!.pendiente}
                        className={styles.notaAncha}
                        lineas={3}
                        placeholder="Qué respondió, en qué insistir…"
                        onGuardar={(nota) => actualizar(asignacion!.id, { nota })}
                      />
                    )}
                  </div>
                  );
                })}
              </div>
            )}
            <p className={styles.hint}>
              {notasVisibles
                ? 'Se guardan al salir del campo. Solo las ves tú: no se proyectan ni afectan a la calificación.'
                : 'Notas ocultas. Los enlaces son lo que entregó el alumno.'}
              {enMalla.size > 0
                && ' La evaluación y la retroalimentación sí son de la malla: el alumno las ve y cuentan para su nota.'}
              {!pendientesVisibles
                && ' Un intento cuenta como hecho cuando tuvo cita y ya pasó su hora.'}
            </p>
          </Modal>
        );
      })()}

      {/* Lo que entregó para ESA entrevista. Se abre desde su fila, para no
          tener que buscarlo en el modal de notas con el alumno sentado. */}
      {evidenciasDe && (
        <Modal
          isOpen
          onClose={() => setEvidenciasDe(null)}
          title={`Evidencias — ${evidenciasDe.alumno?.name ?? ''}`}
        >
          <p className={styles.hint}>
            {evidenciasDe.competencia?.nombre ?? 'Sin competencia'} · {evidenciasDe.intento}.º intento
            {' · '}{hora(evidenciasDe.inicio)}
          </p>
          <ListaEvidencias
            evidencias={evidenciasDe.evidencias}
            citaInicio={evidenciasDe.inicio}
            voz="profesor"
            vacio="No ha subido ninguna evidencia para esta entrevista."
          />
        </Modal>
      )}

      {bitacora && dia && grupoId && (
        <BitacoraDiaModal
          key={`${dia.id}-${bitacora.hueco ?? 'dia'}`}
          grupoId={grupoId}
          dia={dia}
          hueco={bitacora.hueco}
          onClose={() => setBitacora(null)}
        />
      )}

      <Modal
        isOpen={historialDe !== null}
        onClose={() => setHistorialDe(null)}
        title={historialDe ? `Historial — ${historialDe.name}` : 'Historial'}
      >
        {historial.length === 0 ? (
          <p className={styles.hint}>Sin asignaciones previas.</p>
        ) : (
          <ul className={styles.historial}>
            {historial.map((a) => (
              <li key={a.id}>
                <span className={styles.historialFecha}>
                  {new Date(a.createdAt).toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric' })}
                </span>
                <span className={styles.historialIntento}>{a.intento}.º</span>
                <span>{a.pregunta ? resumenPregunta(a.pregunta.texto, 70) : '—'}</span>
                {a.pregunta?.competencia && (
                  <span className={styles.competenciaTag}>{a.pregunta.competencia}</span>
                )}
                {a.usada && <span className={styles.historialUsada}>preguntada</span>}
                {a.nota && <span className={styles.historialNota}>{a.nota}</span>}
              </li>
            ))}
          </ul>
        )}
      </Modal>

      {/* Fuera del flujo: flota en la esquina en la agenda y en «Por alumno»,
          que son las dos vistas desde las que se proyecta. */}
      {(vista === 'agenda' || vista === 'alumnos') && mando}
    </div>
  );
}

/**
 * Nota por alumno. Guarda al salir del campo y no en cada tecla: es un texto
 * corto que se escribe de una sentada, y una petición por pulsación llenaría la
 * red de escrituras a medio escribir.
 */
function NotaInline({ valor, deshabilitado, onGuardar, className, placeholder, lineas }: {
  valor: string;
  deshabilitado: boolean;
  onGuardar: (nota: string) => void;
  className?: string;
  placeholder?: string;
  /** Alto en líneas. Con esto es un `textarea`: Enter escribe, no guarda. */
  lineas?: number;
}) {
  const [texto, setTexto] = useState(valor);
  const inicial = useRef(valor);

  useEffect(() => { setTexto(valor); inicial.current = valor; }, [valor]);

  const comunes = {
    value: texto,
    disabled: deshabilitado,
    placeholder: deshabilitado ? '' : (placeholder ?? 'p. ej. insistir en el conflicto…'),
    onChange: (e: { target: { value: string } }) => setTexto(e.target.value),
    onBlur: () => { if (texto !== inicial.current) { inicial.current = texto; onGuardar(texto); } },
  };

  // Con varias líneas es un `textarea` y Enter escribe en vez de guardar: una
  // nota de entrevista se toma en trozos, no en una frase seguida.
  if (lineas) {
    return (
      <textarea
        className={`${styles.nota} ${styles.notaCaja} ${className ?? ''}`}
        rows={lineas}
        {...comunes}
      />
    );
  }

  return (
    <input
      className={`${styles.nota} ${className ?? ''}`}
      type="text"
      {...comunes}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
    />
  );
}
