import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useParams, Link } from 'react-router';
import { useAuth } from '../../../../context/AuthContext';
import Icon from '../../atoms/Icon/Icon';
import DashButton from '../../atoms/DashButton/DashButton';
import Modal from '../../atoms/Modal/Modal';
import ListaEvidencias from '../../molecules/ListaEvidencias/ListaEvidencias';
import {
  adelantar, claveFecha, estadoHueco, fechaCorta, fechaLarga, fechaYHora, hora,
  puedeSerOtroIntento, rangoHoras, turnoDelDia,
} from '../../../../utils/agenda';
import type { AgendaAlumno, DiaAlumno, HuecoAlumno } from '../../../../types/agenda';
import styles from './AgendaEntrevistasAlumnoPage.module.css';

const API_BASE = '/api';
/**
 * Cada cuánto se relee la agenda con la pantalla abierta.
 *
 * No es un capricho: el límite de las 24 horas hábiles lo calcula el SERVIDOR y
 * llega resuelto, así que con la página abierta se quedaba congelado. Un alumno
 * que la dejó puesta veía como libre un hueco que ya había cruzado el límite, y
 * se llevaba el rechazo con el clic dado. De paso se entera de los huecos que
 * otros van tomando, que el día que se abre la agenda pasa a cada rato.
 */
const PERIODO_REFRESCO = 60000;

/**
 * El refresco el DÍA de las entrevistas. Ese día se sigue en vivo quién está con
 * el profesor, y un minuto de atraso es justo lo que tarda en entrar el
 * siguiente.
 */
const PERIODO_REFRESCO_EN_VIVO = 15000;

/**
 * Cada cuánto corre el reloj de la pantalla entre refresco y refresco.
 *
 * El refresco trae los instantes buenos del servidor; esto los adelanta mientras
 * tanto, para que los huecos se vayan cerrando SOLOS en vez de en tandas de un
 * minuto. Diez segundos bastan: los huecos van de cinco en cinco minutos.
 */
const PERIODO_RELOJ = 10000;

/**
 * Cuánto se adelanta la pantalla al servidor al decidir si un hueco sigue
 * abierto.
 *
 * El error tiene que caer siempre del mismo lado: es mejor apagar un hueco medio
 * minuto antes de tiempo que dejar pulsar uno que el servidor va a rechazar. Lo
 * primero se explica solo —«ya no da tiempo»—; lo segundo parece una avería.
 */
const MARGEN_MS = 30000;

function mensajeDeError(e: unknown, porDefecto: string): string {
  return e instanceof Error && e.message ? e.message : porDefecto;
}

/**
 * Donde el alumno elige su hora de entrevista.
 *
 * Es lo ÚNICO del módulo "Preguntas" que el alumno ve: ni el banco, ni qué
 * pregunta le tocará, ni la de nadie más. De aquí sale el orden en que el
 * profesor proyecta el día de las entrevistas.
 *
 * Sustituye a una hoja de cálculo compartida en la que las reglas eran un texto
 * en la cabecera y el cumplimiento, voluntario. Aquí las aplica el servidor; la
 * pantalla se limita a explicarlas ANTES de que alguien pulse, que es lo que
 * evita el rechazo con el clic ya dado. Por eso los huecos que aún no cumplen la
 * antelación salen apagados y con su motivo, en vez de desaparecer.
 *
 * Los huecos de otros salen como «ocupado» y con el nombre de quien lo tomó: el
 * día de las entrevistas el horario se retrasa, y saber quién va antes y quién
 * después es lo que deja estar listo cuando toca. La competencia no se enseña.
 */
export default function AgendaEntrevistasAlumnoPage() {
  const { grupoId } = useParams();
  const { sessionToken } = useAuth();

  const [agenda, setAgenda] = useState<AgendaAlumno | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');
  const [guardando, setGuardando] = useState(false);
  /** El enlace que se está escribiendo, por cita. */
  const [enlaces, setEnlaces] = useState<Record<string, string>>({});
  /** Qué evidencia está en vuelo, para apagar solo su fila. */
  const [subiendo, setSubiendo] = useState<string | null>(null);
  /** Hueco elegido, a la espera de que diga qué competencia viene a evaluar. */
  const [eligiendo, setEligiendo] = useState<{ dia: DiaAlumno; hueco: HuecoAlumno } | null>(null);
  /** Cuándo llegó la agenda que se está enseñando, para adelantar sus relojes. */
  /**
   * ¿Se enseñan también los días que ya pasaron? Por defecto no: lo que el
   * alumno viene a ver es hoy o lo siguiente, y con los días viejos arriba había
   * que bajar media página para encontrarlo.
   */
  const [verPasados, setVerPasados] = useState(false);
  const [pestana, setPestana] = useState<'agenda' | 'citas'>('citas');
  /** La cita cuya evidencia se acaba de guardar, para confirmarlo ahí mismo. */
  const [guardadaEn, setGuardadaEn] = useState<string | null>(null);
  const recibidaEn = useRef(Date.now());
  const [ahoraLocal, setAhoraLocal] = useState(() => Date.now());

  const headers = useMemo<Record<string, string>>(() => ({
    'Content-Type': 'application/json',
    'x-session-token': sessionToken ?? '',
  }), [sessionToken]);

  const cargar = useCallback(async (silencioso = false) => {
    if (!grupoId) return;
    try {
      if (!silencioso) setLoading(true);
      const res = await fetch(`${API_BASE}/alumno/grupos/${grupoId}/agenda-entrevistas`, {
        headers: { 'x-session-token': sessionToken ?? '' },
      });
      if (!res.ok) throw new Error('No se pudo cargar la agenda');
      setAgenda(await res.json() as AgendaAlumno);
      recibidaEn.current = Date.now();
      setAhoraLocal(Date.now());
    } catch (err: unknown) {
      // Un refresco que falla no borra lo que ya se ve: se reintenta al minuto.
      if (!silencioso) setError(mensajeDeError(err, 'No se pudo cargar la agenda'));
    } finally {
      if (!silencioso) setLoading(false);
    }
  }, [grupoId, sessionToken]);

  useEffect(() => { cargar(); }, [cargar]);

  // El reloj de la pantalla. Sin esto los huecos se cerraban de golpe al llegar
  // el refresco; con esto se van apagando a su hora.
  useEffect(() => {
    const id = window.setInterval(() => setAhoraLocal(Date.now()), PERIODO_RELOJ);
    return () => window.clearInterval(id);
  }, []);

  // ¿Hay hoy un día de entrevistas? Entonces se relee más seguido. Se calcula
  // con la hora del aparato: aquí solo decide la frecuencia, no lo que se enseña.
  const enVivo = !!agenda?.dias.some((d) => claveFecha(d.inicio) === claveFecha(new Date().toISOString()));

  useEffect(() => {
    const id = window.setInterval(() => cargar(true), enVivo ? PERIODO_REFRESCO_EN_VIVO : PERIODO_REFRESCO);
    // Y al volver a la pestaña, en el acto: es cuando el retraso se nota.
    function alVolver() { if (document.visibilityState === 'visible') cargar(true); }
    document.addEventListener('visibilitychange', alVolver);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', alVolver);
    };
  }, [cargar, enVivo]);

  /**
   * Enlaces escritos y SIN guardar. Varios alumnos pegaban el enlace y se iban
   * sin pulsar «Agregar evidencia», convencidos de que ya estaba. Mientras haya
   * alguno, salir de la página pide confirmación.
   */
  const sinGuardar = Object.values(enlaces).some((v) => v.trim() !== '');
  useEffect(() => {
    if (!sinGuardar) return;
    function avisar(e: BeforeUnloadEvent) { e.preventDefault(); e.returnValue = ''; }
    window.addEventListener('beforeunload', avisar);
    return () => window.removeEventListener('beforeunload', avisar);
  }, [sinGuardar]);

  async function reservar(competenciaId: string) {
    if (!eligiendo || !grupoId) return;
    setError('');
    setGuardando(true);
    try {
      const res = await fetch(`${API_BASE}/alumno/grupos/${grupoId}/agenda-entrevistas/citas`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          diaId: eligiendo.dia.id, inicio: eligiendo.hueco.inicio, competenciaId,
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(err.message || 'No se pudo agendar');
      }
      setEligiendo(null);
      setAviso(`Listo: ${fechaYHora(eligiendo.hueco.inicio)}. Agrega aquí tu evidencia.`);
      // Directo a la cita: lo siguiente que hay que hacer es entregar la
      // evidencia, y es donde se olvidaba.
      setPestana('citas');
      // Se recarga entera y no se pinta por adelantado: un hueco lo puede tomar
      // otro entre que se ve y se pulsa, y lo que manda es lo que quedó.
      await cargar();
    } catch (err: unknown) {
      setError(mensajeDeError(err, 'No se pudo agendar'));
      // Y se recarga: si el servidor dijo que no, la pantalla estaba enseñando
      // algo que ya no era verdad —el hueco lo tomaron, o cruzó el límite—.
      // Dejar el error sin refrescar es lo que hacía que pareciera una avería.
      setEligiendo(null);
      await cargar(true);
    } finally {
      setGuardando(false);
    }
  }

  /* ── Evidencias ─────────────────────────────────────────────────────── */

  async function agregarEvidencia(citaId: string) {
    if (!grupoId) return;
    const url = (enlaces[citaId] ?? '').trim();
    if (!url) return;
    setError('');
    setSubiendo(citaId);
    try {
      const res = await fetch(`${API_BASE}/alumno/grupos/${grupoId}/agenda-entrevistas/evidencias`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ citaId, url }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(err.message || 'No se pudo guardar la evidencia');
      }
      setEnlaces((e) => ({ ...e, [citaId]: '' }));
      await cargar();
      setGuardadaEn(citaId);
      window.setTimeout(() => setGuardadaEn((g) => (g === citaId ? null : g)), 5000);
    } catch (err: unknown) {
      setError(mensajeDeError(err, 'No se pudo guardar la evidencia'));
    } finally {
      setSubiendo(null);
    }
  }

  async function quitarEvidencia(evidenciaId: string) {
    if (!grupoId) return;
    setError('');
    setSubiendo(evidenciaId);
    try {
      const res = await fetch(
        `${API_BASE}/alumno/grupos/${grupoId}/agenda-entrevistas/evidencias/${evidenciaId}`,
        { method: 'DELETE', headers },
      );
      if (!res.ok) throw new Error('No se pudo quitar la evidencia');
      await cargar();
    } catch (err: unknown) {
      setError(mensajeDeError(err, 'No se pudo quitar la evidencia'));
    } finally {
      setSubiendo(null);
    }
  }

  async function cancelar(citaId: string) {
    if (!grupoId) return;
    setError('');
    setGuardando(true);
    try {
      const res = await fetch(
        `${API_BASE}/alumno/grupos/${grupoId}/agenda-entrevistas/citas/${citaId}`,
        { method: 'DELETE', headers },
      );
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(err.message || 'No se pudo cancelar');
      }
      await cargar();
    } catch (err: unknown) {
      setError(mensajeDeError(err, 'No se pudo cancelar'));
    } finally {
      setGuardando(false);
    }
  }

  if (loading) return <div className={styles.page}><p>Cargando…</p></div>;

  if (!agenda || agenda.dias.length === 0) {
    return (
      <div className={styles.page}>
        <h1 className={styles.titulo}>Agendar entrevistas</h1>
        <div className={styles.apagado}>
          <Icon name="event_busy" size="lg" />
          <p>Todavía no hay días abiertos para entrevistas.</p>
          <p className={styles.hint}>Tu profesor los publicará aquí; vuelve a mirar más adelante.</p>
        </div>
      </div>
    );
  }

  const { reglas } = agenda;
  const sinOportunidades = agenda.competencias.every((c) => c.usados >= reglas.maxIntentos);

  /*
   * Los dos relojes del servidor, adelantados lo que lleva la pantalla abierta.
   *
   * El de «desde cuándo se puede agendar» va con MARGEN_MS de propina: entre
   * semana ese umbral avanza un minuto por minuto igual que el reloj, así que
   * adelantarlo así es exacto, y el margen deja el error siempre del lado
   * seguro —apagar un hueco un poco antes, nunca dejar pulsar uno muerto—.
   */
  const transcurrido = Math.max(0, ahoraLocal - recibidaEn.current);
  const ahoraServidor = adelantar(agenda.serverNow, transcurrido);
  const agendableAhora = adelantar(agenda.agendableDesde, transcurrido + MARGEN_MS);

  /**
   * Citas que piden atención: un enlace escrito y sin guardar, o ninguna
   * evidencia en una cita que aún no empieza. Las ya pasadas no cuentan: ahí no
   * hay nada que hacer y el aviso sería ruido.
   */
  const pendientes = agenda.misCitas.filter((c) => (enlaces[c.id] ?? '').trim() !== ''
    || (c.evidencias.length === 0 && new Date(c.inicio) > new Date(ahoraServidor))).length;

  return (
    <div className={styles.page}>
      <h1 className={styles.titulo}>Agendar entrevistas</h1>

      {/* Las reglas ARRIBA y siempre, como en la cabecera de la hoja: son la
          parte que se reclama después si no se leyó antes. */}
      <ul className={styles.reglas}>
        <li>
          Cada hueco es <strong>una competencia</strong>. Si quieres evaluar dos, aparta dos huecos.
        </li>
        <li>
          Tienes <strong>{reglas.maxIntentos} oportunidades por competencia</strong>.
        </li>
        <li>
          Hay que agendar con al menos <strong>{reglas.horasHabilesAntelacion} horas hábiles</strong>{' '}
          de anticipación: el fin de semana no cuenta.
        </li>
        <li>
          Puedes cancelar hasta <strong>{reglas.margenCancelacionMinutos} minutos antes</strong> de tu
          hora. Después cuenta como celebrada, aunque no te presentes.
        </li>
        {/* La consecuencia de lo anterior, dicha con todas las letras: «cuenta
            como celebrada» no dice con qué nota, y es lo que se acaba
            reclamando. */}
        <li>
          En caso de agendar y no asistir, la evaluación se tomará en cuenta y el nivel será{' '}
          <strong>Incipiente B</strong>.
        </li>
      </ul>

      {/* Debajo de las reglas: es lo que hay que leerse ANTES de agendar, y ahí
          es donde se está mirando qué hace falta para venir. Sin manual puesto
          no se enseña nada: un enlace vacío es peor que ninguno. */}
      <div className={styles.atajos}>
        {agenda.manualUrl && (
          <a
            className={styles.manual}
            href={agenda.manualUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            <Icon name="menu_book" size="sm" />
            Manual de competencias
            <Icon name="open_in_new" size="sm" />
          </a>
        )}
        {/* El atajo a la rúbrica: aquí se decide qué competencia se agenda, y
            eso se decide mirando en qué nivel se está. Solo si el grupo enseña
            esa pantalla —el mismo interruptor que la pone en el menú—: ofrecer
            una puerta que el sidebar no tiene lleva a una pantalla vacía. */}
        {agenda.hayCompetencias && grupoId && (
          <Link className={styles.atajoSecundario} to={`/alumno/grupos/${grupoId}/competencias`}>
            <Icon name="emoji_events" size="sm" />
            Ver mis competencias
          </Link>
        )}
      </div>

      {error && <div className={styles.error} onClick={() => setError('')}>{error}</div>}
      {aviso && <div className={styles.aviso} onClick={() => setAviso('')}>{aviso}</div>}

      {/* Dos pestañas: lo que ya tengo (primero, y la que se abre) y elegir hora. Juntas, «Tus citas» con
          sus evidencias empujaba la agenda media pantalla abajo. La pestaña de
          citas avisa con un número si alguna necesita atención —sin evidencia,
          o con un enlace escrito y sin guardar—, para que no se quede así sin
          que nadie lo vea. */}
      <div className={styles.pestanas} role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={pestana === 'citas'}
          className={`${styles.pestana} ${pestana === 'citas' ? styles.pestanaActiva : ''}`}
          onClick={() => setPestana('citas')}
        >
          <Icon name="event_available" size="sm" /> Tus citas
          <span className={styles.cuenta}>{agenda.misCitas.length}</span>
          {pendientes > 0 && (
            <span
              className={styles.alerta}
              title={`${pendientes} ${pendientes === 1 ? 'cita necesita' : 'citas necesitan'} atención con sus evidencias`}
            >
              <Icon name="warning" size="sm" /> {pendientes}
            </span>
          )}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={pestana === 'agenda'}
          className={`${styles.pestana} ${pestana === 'agenda' ? styles.pestanaActiva : ''}`}
          onClick={() => setPestana('agenda')}
        >
          <Icon name="calendar_month" size="sm" /> Agenda
        </button>
      </div>

      {pestana === 'citas' && (
      <section className={styles.bloque}>
        {agenda.misCitas.length === 0 ? (
          <p className={styles.hint}>
            Todavía no tienes ninguna. Elige un hueco libre en la pestaña{' '}
            <button type="button" className={styles.enlaceTexto} onClick={() => setPestana('agenda')}>
              Agenda
            </button>.
          </p>
        ) : (
          <ul className={styles.misCitas}>
            {agenda.misCitas.map((cita) => (
              <li key={cita.id} className={styles.miCita}>
                <div className={styles.citaCabecera}>
                  <div>
                    <span className={styles.citaHora}>{fechaYHora(cita.inicio)}</span>
                    <span className={styles.citaCompetencia}>
                      {cita.competencia?.nombre ?? 'Sin competencia'} · {cita.intento}.º intento
                    </span>
                    {cita.diaNota && <span className={styles.citaNota}>{cita.diaNota}</span>}
                  </div>
                  <DashButton
                    variant="outline"
                    disabled={!cita.cancelable || guardando}
                    onClick={() => cancelar(cita.id)}
                    title={cita.cancelable
                      ? 'Cancelar esta cita'
                      : `Ya pasó el margen de ${reglas.margenCancelacionMinutos} minutos`}
                  >
                    Cancelar
                  </DashButton>
                </div>

                {/* Las evidencias van AQUÍ, dentro de la cita, y no en una
                    sección aparte: son de esta entrevista, y verlas al lado de
                    su hora es lo que dice si falta algo por entregar. */}
                <ListaEvidencias
                  evidencias={cita.evidencias}
                  enVuelo={subiendo}
                  // Con la hora de la cita, cada evidencia dice si llegó dentro
                  // del plazo. El alumno lo ve antes que el profesor, que es
                  // cuando todavía puede hacer algo al respecto.
                  citaInicio={cita.inicio}
                  onQuitar={quitarEvidencia}
                  // Ya empezada, lo entregado se queda: el servidor tampoco deja
                  // quitarlo, porque se perdería si llegó a tiempo.
                  sePuedeQuitar={() => new Date(cita.inicio).getTime() > Date.now()}
                />
                {/* Sin ninguna evidencia, se dice con todas las letras: una lista
                    vacía no se ve, y el alumno no echa de menos lo que no ve. */}
                {cita.evidencias.length === 0 && !(enlaces[cita.id] ?? '').trim() && (
                  <p className={styles.sinEvidencia}>
                    <Icon name="error_outline" size="sm" />
                    Todavía no has agregado ninguna evidencia a esta cita.
                  </p>
                )}
                <div className={styles.evidenciaAlta}>
                  <input
                    type="url"
                    className={styles.evidenciaInput}
                    placeholder="https://… enlace a tu repo, documento o vídeo"
                    value={enlaces[cita.id] ?? ''}
                    disabled={subiendo === cita.id}
                    onChange={(e) => setEnlaces((x) => ({ ...x, [cita.id]: e.target.value }))}
                    onKeyDown={(e) => { if (e.key === 'Enter') void agregarEvidencia(cita.id); }}
                  />
                  <DashButton
                    // Con un enlace escrito pasa a botón principal: es lo único
                    // que falta, y tiene que verse.
                    variant={(enlaces[cita.id] ?? '').trim() ? 'primary' : 'outline'}
                    disabled={!(enlaces[cita.id] ?? '').trim() || subiendo === cita.id}
                    onClick={() => void agregarEvidencia(cita.id)}
                  >
                    {subiendo === cita.id ? 'Guardando…' : 'Agregar evidencia'}
                  </DashButton>
                </div>
                {(enlaces[cita.id] ?? '').trim() && subiendo !== cita.id && (
                  <p className={styles.sinGuardar} role="status">
                    <Icon name="warning" size="sm" />
                    <span>
                      Este enlace <strong>todavía no está guardado</strong>. Pulsa «Agregar evidencia»
                      (o Enter) para guardarlo.
                    </span>
                  </p>
                )}
                {guardadaEn === cita.id && (
                  <p className={styles.guardada} role="status">
                    <Icon name="check_circle" size="sm" /> Evidencia guardada.
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}

        {agenda.evidenciasSueltas.length > 0 && (
          /* Cancelar una cita no se lleva lo que ya habías entregado: se queda
             aquí y vuelve sola a la próxima que reserves de esa competencia. */
          <div className={styles.sueltas}>
            <span className={styles.sueltasTitulo}>
              <Icon name="link_off" size="sm" /> Evidencias de citas que cancelaste
            </span>
            <p className={styles.hint}>
              No se han perdido. Vuelven solas a tu próxima cita de esa competencia.
            </p>
            <ListaEvidencias
              evidencias={agenda.evidenciasSueltas}
              enVuelo={subiendo}
              conCompetencia
              onQuitar={quitarEvidencia}
            />
          </div>
        )}
      </section>
      )}

      {pestana === 'agenda' && (
      <>
      <section className={styles.bloque}>
        <h2 className={styles.subtitulo}>Oportunidades que te quedan</h2>
        <ul className={styles.competencias}>
          {agenda.competencias.map((c) => (
            <li key={c.id} className={c.usados >= reglas.maxIntentos ? styles.compAgotada : ''}>
              <span>{c.nombre}</span>
              <span className={styles.compCuenta}>{c.usados}/{reglas.maxIntentos}</span>
            </li>
          ))}
        </ul>
      </section>

      {/* Qué significa cada color. Los dos del día en curso solo salen si hoy hay
          entrevistas: explicar algo que no está en pantalla confunde más. */}
      <ul className={styles.leyenda} aria-label="Qué significa cada hueco">
        <li><span className={`${styles.muestra} ${styles.muestraLibre}`} />Libre</li>
        <li><span className={`${styles.muestra} ${styles.muestraPronto}`} />Ya no da tiempo</li>
        <li><span className={`${styles.muestra} ${styles.muestraOcupado}`} />Apartado por alguien</li>
        <li><span className={`${styles.muestra} ${styles.muestraMio}`} />Tuyo</li>
        {agenda.dias.some((d) => turnoDelDia(d, ahoraServidor)) && (
          <>
            <li><span className={`${styles.muestra} ${styles.muestraYa}`} />Ya pasó a entrevista</li>
            <li><span className={`${styles.muestra} ${styles.muestraEnTurno}`} />En entrevista ahora</li>
            <li><span className={`${styles.muestra} ${styles.muestraAhora}`} />Hora actual (según la agenda)</li>
          </>
        )}
      </ul>

      {/* Un día es «pasado» cuando su FECHA ya quedó atrás, no su hora: el de
          hoy se queda a la vista aunque haya terminado, porque es donde se
          comprueba lo que acaba de pasar. */}
      {(() => {
        const hoy = claveFecha(ahoraServidor);
        const pasados = agenda.dias.filter((d) => claveFecha(d.inicio) < hoy).length;
        const proximos = agenda.dias.length - pasados;
        return (
          <>
            {pasados > 0 && (
              <button
                type="button"
                className={styles.verPasados}
                onClick={() => setVerPasados((v) => !v)}
                aria-expanded={verPasados}
              >
                <Icon name={verPasados ? 'expand_less' : 'history'} size="sm" />
                {verPasados
                  ? 'Ocultar los días que ya pasaron'
                  : `Ver los días que ya pasaron (${pasados})`}
              </button>
            )}
            {proximos === 0 && !verPasados && (
              <p className={styles.hint}>
                No hay días de entrevistas próximos. Tu profesor los publicará aquí.
              </p>
            )}
          </>
        );
      })()}

      {agenda.dias
        .filter((dia) => verPasados || claveFecha(dia.inicio) >= claveFecha(ahoraServidor))
        .map((dia) => {
        const turno = turnoDelDia(dia, ahoraServidor);
        const enTurno = turno?.enTurno ? dia.huecos.find((h) => h.inicio === turno.enTurno) : null;
        const porHorario = turno?.porHorario
          ? dia.huecos.find((h) => h.inicio === turno.porHorario) : null;
        return (
        <section key={dia.id} className={styles.bloque}>
          <h2 className={styles.subtitulo}>
            {fechaLarga(dia.inicio)}
            <span className={styles.diaRango}>{rangoHoras(dia.inicio, dia.fin)}</span>
            {dia.cerrado && <span className={styles.cerrado}>cerrado</span>}
          </h2>
          {dia.nota && <p className={styles.diaNota}>{dia.nota}</p>}

          {/* «En quién vamos», solo el día de hoy. Lo de verdad (el visor del
              profesor) va primero y grande; la hora de la agenda, debajo y
              como referencia, para que no se lean como lo mismo. */}
          {turno && (
            <div className={styles.enVivo} aria-live="polite">
              <div className={styles.enVivoFila}>
                <span className={styles.enVivoReloj}>
                  <Icon name="schedule" size="sm" /> {hora(ahoraServidor)}
                </span>
                {enTurno ? (
                  <span className={styles.enVivoTurno}>
                    <span className={styles.punto} aria-hidden />
                    En entrevista: <strong>{turno.esTuTurno ? 'tú' : enTurno.alumno || 'alguien'}</strong>
                    <span className={styles.enVivoDetalle}>(su hora era {hora(enTurno.inicio)})</span>
                  </span>
                ) : (
                  <span className={styles.enVivoDetalle}>
                    Todavía no hay nadie en el visor de preguntas.
                  </span>
                )}
              </div>
              <div className={styles.enVivoFila}>
                {turno.retrasoMin != null && turno.retrasoMin >= 5 && (
                  <span className={styles.retraso}>Vamos {turno.retrasoMin} min tarde</span>
                )}
                {turno.retrasoMin != null && turno.retrasoMin <= -5 && (
                  <span className={styles.adelanto}>Vamos {-turno.retrasoMin} min adelantados</span>
                )}
                {porHorario && porHorario.inicio !== turno.enTurno && (
                  <span className={styles.enVivoDetalle}>
                    Según la agenda tocaría el de las {hora(porHorario.inicio)}
                    {porHorario.mia ? ' (el tuyo)' : porHorario.alumno ? ` (${porHorario.alumno})` : ''}.
                  </span>
                )}
                {turno.esTuTurno && <strong className={styles.tuTurno}>¡Es tu turno!</strong>}
                {turno.antesDeTi != null && (
                  <strong className={styles.antesDeTi}>
                    {turno.antesDeTi === 0
                      ? 'Sigues tú.'
                      : `Antes de ti: ${turno.antesDeTi} ${turno.antesDeTi === 1 ? 'persona' : 'personas'}.`}
                  </strong>
                )}
              </div>
            </div>
          )}
          {/* Con nombres, los huecos se ensanchan para que quepan; un día sin
              nadie apuntado se queda con la rejilla compacta de siempre. */}
          <div className={`${styles.huecos} ${dia.huecos.some((h) => h.alumno) ? styles.huecosConNombre : ''}`}>
            {dia.huecos.map((hueco) => {
              const estado = estadoHueco(hueco, agendableAhora, ahoraServidor);
              const puedo = estado === 'libre' && !dia.cerrado && !sinOportunidades;
              const quien = estado === 'mio' ? 'Tú' : hueco.alumno || null;
              const esTurno = !!hueco.enTurno;
              const esAhora = hueco.inicio === turno?.porHorario;
              // Apartado y ANTERIOR al que está en el visor: ya pasó. Solo con el
              // visor como referencia; por la hora no, que el día va con retraso.
              const yaEntrevistado = hueco.ocupado && !!turno?.enTurno
                && hueco.inicio < turno.enTurno;
              return (
                <button
                  key={hueco.inicio}
                  // `libre` no tiene clase propia —es el aspecto de base—, y sin
                  // el `?? ''` acababa un "undefined" en el atributo.
                  className={[
                    styles.hueco,
                    styles[`hueco_${estado}`] ?? '',
                    esTurno ? styles.hueco_enTurno : '',
                    esAhora ? styles.hueco_ahora : '',
                    yaEntrevistado ? styles.hueco_yaEntrevistado : '',
                  ].join(' ')}
                  disabled={!puedo || guardando}
                  onClick={() => setEligiendo({ dia, hueco })}
                  title={{
                    libre: 'Libre: pulsa para apartarlo',
                    mio: `Tuyo: ${hueco.mia?.competencia ?? ''}`,
                    ocupado: hueco.alumno ? `Lo tomó ${hueco.alumno}` : 'Ya lo tomó alguien',
                    pronto: 'Ya no da tiempo: hay que apartar con al menos '
                      + `${reglas.horasHabilesAntelacion} horas hábiles de anticipación `
                      + `(sin contar el fin de semana). Lo más pronto que puedes es el `
                      + `${fechaYHora(agendableAhora)}.`,
                    pasado: 'Ya pasó',
                  }[estado]}
                >
                  {/* Una sola etiqueta: si el que está en entrevista es también
                      el de la hora, gana «en entrevista», que es lo real. */}
                  {esTurno
                    ? <span className={styles.etiquetaTurno}>En entrevista</span>
                    : esAhora && <span className={styles.etiquetaAhora}>Hora actual</span>}
                  <span className={styles.huecoHora}>{hora(hueco.inicio)}</span>
                  {quien && <span className={styles.huecoNombre}>{quien}</span>}
                </button>
              );
            })}
          </div>
        </section>
        );
      })}
      </>
      )}

      {eligiendo && (
        <Modal isOpen onClose={() => setEligiendo(null)} title={`Entrevista de ${fechaYHora(eligiendo.hueco.inicio)}`}>
          <p className={styles.hint}>¿Qué competencia vienes a evaluar?</p>
          <div className={styles.elegirComp}>
            {agenda.competencias.map((c) => {
              const agotada = c.usados >= reglas.maxIntentos;
              // El siguiente intento va en un día POSTERIOR al que ya tiene: el
              // mismo día es la misma entrevista repetida, y antes haría que el
              // «segundo» pasara primero. Lo decide el servidor; aquí solo se
              // evita ofrecer un botón que va a decir que no.
              const suyas = agenda.misCitas.filter((m) => m.competencia?.id === c.id);
              // Cuál de ellas estorba, para poder decir cuál es y cuándo.
              const estorba = agotada ? undefined : suyas.find(
                (m) => !puedeSerOtroIntento([m.inicio], eligiendo.hueco.inicio),
              );
              const bloqueada = agotada || !!estorba;

              /**
               * Por qué no se puede, en una frase.
               *
               * Antes decía «sin oportunidades» y «ya tienes una el dom 27»: los
               * dos son ciertos y ninguno explica nada. El alumno no ve la regla
               * —que solo hay dos intentos, o que el siguiente va DESPUÉS del
               * que ya tiene—, así que lee el botón apagado como una avería.
               *
               * El mismo día y un día anterior se dicen distinto a propósito:
               * son dos motivos distintos de estar bloqueado, y el alumno tiene
               * que saber hacia dónde moverse.
               */
              const mismoDia = estorba
                && claveFecha(estorba.inicio) === claveFecha(eligiendo.hueco.inicio);
              const motivo = agotada
                ? `Ya usaste tus ${reglas.maxIntentos} oportunidades en esta competencia.`
                : estorba
                  ? mismoDia
                    ? `Tu ${estorba.intento}.º intento es ese mismo día, a las `
                      + `${hora(estorba.inicio)}. El siguiente tiene que ser otro día.`
                    : `Tu ${estorba.intento}.º intento es el ${fechaCorta(estorba.inicio)}. `
                      + 'El siguiente tiene que ser en un día posterior, no antes.'
                  : null;

              return (
                <button
                  key={c.id}
                  className={styles.opcionComp}
                  disabled={bloqueada || guardando}
                  onClick={() => reservar(c.id)}
                  title={motivo ?? undefined}
                >
                  <span className={styles.opcionFila}>
                    <span>{c.nombre}</span>
                    {!bloqueada && (
                      <span className={styles.compCuenta}>{c.usados + 1}.º intento</span>
                    )}
                  </span>
                  {/* El motivo va DEBAJO y a lo ancho: al lado del nombre no
                      cabe una frase, y recortarla es volver a no decir nada. */}
                  {motivo && <span className={styles.opcionMotivo}>{motivo}</span>}
                </button>
              );
            })}
          </div>
        </Modal>
      )}
    </div>
  );
}
