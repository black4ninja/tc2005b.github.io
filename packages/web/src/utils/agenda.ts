/** Utilidades puras de la agenda de entrevistas. */

const ZONA = 'America/Mexico_City';

/** `9:05` — la hora de un hueco, en la zona del curso. */
export function hora(iso: string): string {
  return new Intl.DateTimeFormat('es-MX', {
    timeZone: ZONA, hour: 'numeric', minute: '2-digit', hour12: false,
  }).format(new Date(iso));
}

/** `mié 27 de agosto` — la cabecera de un día. */
export function fechaLarga(iso: string): string {
  return new Intl.DateTimeFormat('es-MX', {
    timeZone: ZONA, weekday: 'short', day: 'numeric', month: 'long',
  }).format(new Date(iso));
}

/**
 * `lunes, 7 de sep` — el día con su nombre entero.
 *
 * Para elegir día en una tira: «lun» abreviado se lee como un código y hay que
 * traducirlo mentalmente, y lo que el profesor tiene en la cabeza es «el
 * martes», no «el 8».
 */
export function fechaConDia(iso: string): string {
  return new Intl.DateTimeFormat('es-MX', {
    timeZone: ZONA, weekday: 'long', day: 'numeric', month: 'short',
  }).format(new Date(iso));
}

/** `2026-09-07` — la fecha del calendario del curso, para agrupar por día. */
export function claveFecha(iso: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: ZONA, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date(iso));
}

/** `mié 27 ago` — la columna de fecha de una lista, donde el mes largo no cabe. */
export function fechaCorta(iso: string): string {
  return new Intl.DateTimeFormat('es-MX', {
    timeZone: ZONA, weekday: 'short', day: 'numeric', month: 'short',
  }).format(new Date(iso));
}

/**
 * `3` — el día del mes, suelto.
 *
 * Para el chip de fecha de la agenda, donde el número va grande y solo: es el
 * dato con el que el profesor cuadra la tira con su propio calendario.
 */
export function diaDelMes(iso: string): string {
  return new Intl.DateTimeFormat('es-MX', { timeZone: ZONA, day: 'numeric' }).format(new Date(iso));
}

/**
 * `jue` — el día de la semana abreviado.
 *
 * Abreviado aquí sí, al revés que en `fechaConDia`: debajo del número grande no
 * hay que traducir nada, el día entero se lee de las dos cosas juntas.
 */
export function diaSemanaCorto(iso: string): string {
  return new Intl.DateTimeFormat('es-MX', { timeZone: ZONA, weekday: 'short' }).format(new Date(iso));
}

/** `sep` — el mes abreviado, para separar la tira de días por meses. */
export function mesCorto(iso: string): string {
  return new Intl.DateTimeFormat('es-MX', { timeZone: ZONA, month: 'short' }).format(new Date(iso));
}

/**
 * ¿Ese instante cae HOY en la zona del curso?
 *
 * Por `claveFecha` y no restando milisegundos: lo que se compara es el día del
 * calendario de Querétaro, que es donde se dan las entrevistas, y no el del
 * navegador —que en una demo desde otra zona señalaría el día equivocado—.
 */
export function esHoy(iso: string, ahora: Date = new Date()): boolean {
  return claveFecha(iso) === claveFecha(ahora.toISOString());
}

/** `mié 27 ago, 9:05` — para una cita suelta, fuera de su día. */
export function fechaYHora(iso: string): string {
  return `${new Intl.DateTimeFormat('es-MX', {
    timeZone: ZONA, weekday: 'short', day: 'numeric', month: 'short',
  }).format(new Date(iso))}, ${hora(iso)}`;
}

/** `9:00 – 13:00`, el rango de un día. */
export function rangoHoras(inicio: string, fin: string): string {
  return `${hora(inicio)} – ${hora(fin)}`;
}

/**
 * Estado de un hueco para el alumno. Se calcula fuera del componente porque son
 * cuatro condiciones y encadenarlas en el JSX se vuelve ilegible enseguida.
 *
 * `agendableDesde` viene del SERVIDOR ya resuelto: si cada navegador dedujera
 * las 24 horas hábiles por su cuenta, dos alumnos con el reloj distinto verían
 * huecos distintos y uno de los dos se llevaría un rechazo al pulsar.
 */
export type EstadoHueco = 'libre' | 'mio' | 'ocupado' | 'pronto' | 'pasado';

/**
 * Adelanta una marca de tiempo del servidor lo que ha corrido el reloj local.
 *
 * La agenda llega con dos instantes del SERVIDOR —qué hora es y desde cuándo se
 * puede agendar— y se refresca cada minuto. Entre refresco y refresco esos dos
 * valores se quedaban congelados, así que la pantalla seguía enseñando como
 * libre un hueco que el servidor ya había cerrado: el alumno lo pulsaba y le
 * salía un «no se puede» que desde su lado parecía falso.
 *
 * Adelantar aquí lo que ha pasado desde que llegó la respuesta cierra esa
 * ventana sin duplicar la regla —la cuenta de las horas hábiles sigue siendo
 * del servidor— porque entre semana el umbral avanza al mismo ritmo que el
 * reloj: un minuto por minuto.
 */
export function adelantar(iso: string, transcurridoMs: number): string {
  return new Date(new Date(iso).getTime() + Math.max(0, transcurridoMs)).toISOString();
}

export function estadoHueco(
  hueco: { inicio: string; ocupado: boolean; mia: unknown | null },
  agendableDesde: string,
  ahora: string,
): EstadoHueco {
  if (hueco.mia) return 'mio';
  if (hueco.ocupado) return 'ocupado';
  if (new Date(hueco.inicio) < new Date(ahora)) return 'pasado';
  if (new Date(hueco.inicio) < new Date(agendableDesde)) return 'pronto';
  return 'libre';
}

/**
 * Qué día de la agenda enseñar sin que se lo pidan: el más próximo que no haya
 * TERMINADO.
 *
 * Manda la hora y no la fecha. Un día de 9 a 11 a las diez de la noche ya pasó,
 * aunque siga siendo hoy, y lo que el profesor quiere ver entonces es el
 * siguiente. Si ya terminaron todos, el último: es donde están las entrevistas
 * que acaba de hacer, y una agenda en blanco no dice nada.
 */
export function diaMasProximo<T extends { id: string; inicio: string; fin: string }>(
  dias: T[],
  ahora: Date = new Date(),
): string | null {
  if (dias.length === 0) return null;
  const enOrden = [...dias].sort((a, b) => a.inicio.localeCompare(b.inicio));
  const vivo = enOrden.find((d) => new Date(d.fin).getTime() >= ahora.getTime());
  return (vivo ?? enOrden[enOrden.length - 1]).id;
}

/**
 * Si esa hora sirve para otro intento de una competencia en la que el alumno ya
 * tiene estas otras.
 *
 * Espeja la regla del servidor (`puedeSerOtroIntento`), que es quien decide:
 * aquí solo sirve para no ofrecerle un botón que le va a decir que no. Tiene que
 * caer en un día POSTERIOR a todas —el mismo día son la misma entrevista
 * repetida, y antes convertiría al «segundo» intento en el que pasa primero—.
 */
export function puedeSerOtroIntento(previas: string[], candidato: string): boolean {
  const dia = claveFecha(candidato);
  return previas.every((p) => claveFecha(p) < dia);
}

/**
 * Cuándo se da por HECHO un intento: cuando tuvo cita y su hueco ya terminó.
 *
 * No basta con que exista la cita ni con que sea de hoy. El módulo se usa para
 * enseñarle al alumno su pregunta y darle la retroalimentación, y una pregunta
 * de una entrevista que todavía no ha pasado es una pregunta que se le está
 * adelantando: si tiene el primer intento el 2 y el segundo el 4, el día 3 solo
 * puede ver la del 2.
 *
 * Sin cita no está hecho —no hay nada que haya pasado—, y mientras el hueco
 * corre tampoco: se declara terminado cuando se cierra la hora que le tocaba.
 */
export function intentoTerminado(
  cita: { inicio: string; duracionSegundos: number } | null | undefined,
  ahora: Date,
): boolean {
  if (!cita) return false;
  const fin = new Date(cita.inicio).getTime() + cita.duracionSegundos * 1000;
  return Number.isFinite(fin) && ahora.getTime() >= fin;
}

/* ── Abrir días en lote ───────────────────────────────────────────────── */

/** Un horario pedido: en qué fechas y de qué hora a qué hora. */
export interface BloqueFechas {
  /** `yyyy-mm-dd`, las que el profesor picó en el calendario. */
  fechas: string[];
  /** `HH:MM` en la zona del profesor, como el alta de un día suelto. */
  desde: string;
  hasta: string;
}

/**
 * Convierte «el 7, el 8 y el 9, de 9 a 11» en los instantes que hay que abrir.
 *
 * Antes esto era un rango de fechas cruzado con los días de la semana —«del 7 al
 * 18, martes y jueves»—, y el profesor tenía que traducir mentalmente las fechas
 * que quería a una regla que las produjera. Se pican y ya.
 *
 * El calendario se resuelve AQUÍ y no en el servidor: a qué instante corresponde
 * «las 9:00» depende de la zona del profesor, y su navegador es quien la sabe.
 * Al servidor le llegan instantes absolutos y él decide cuáles entran.
 *
 * Salen en orden cronológico porque así se leen en la vista previa.
 */
export function expandirFechas(bloques: BloqueFechas[]): { inicio: string; fin: string }[] {
  const salida: { inicio: string; fin: string }[] = [];
  for (const bloque of bloques) {
    for (const fecha of bloque.fechas) {
      const inicio = new Date(`${fecha}T${bloque.desde}`);
      const fin = new Date(`${fecha}T${bloque.hasta}`);
      if (Number.isNaN(inicio.getTime()) || Number.isNaN(fin.getTime())) continue;
      if (fin <= inicio) continue;
      salida.push({ inicio: inicio.toISOString(), fin: fin.toISOString() });
    }
  }
  return salida.sort((a, b) => a.inicio.localeCompare(b.inicio));
}

/** `yyyy-mm-dd` de una fecha local, que es como se pican en el calendario. */
export function claveLocal(fecha: Date): string {
  const mm = String(fecha.getMonth() + 1).padStart(2, '0');
  const dd = String(fecha.getDate()).padStart(2, '0');
  return `${fecha.getFullYear()}-${mm}-${dd}`;
}

/**
 * Las semanas de un mes para pintar un calendario, empezando en LUNES.
 *
 * Se rellenan los huecos de los extremos con los días del mes vecino para que
 * la rejilla salga cuadrada; `delMes` dice cuáles son de verdad de este mes.
 */
export function semanasDelMes(anio: number, mes: number): {
  fecha: Date; clave: string; dia: number; delMes: boolean;
}[][] {
  const primero = new Date(anio, mes, 1);
  // getDay(): 0 = domingo. Con la semana empezando en lunes, el domingo va al 6.
  const desplazamiento = (primero.getDay() + 6) % 7;
  const arranque = new Date(anio, mes, 1 - desplazamiento);

  const semanas: { fecha: Date; clave: string; dia: number; delMes: boolean }[][] = [];
  const cursor = new Date(arranque);
  // Seis semanas cubren cualquier mes: 31 días con seis de desplazamiento.
  for (let semana = 0; semana < 6; semana += 1) {
    const dias = [];
    for (let i = 0; i < 7; i += 1) {
      dias.push({
        fecha: new Date(cursor),
        clave: claveLocal(cursor),
        dia: cursor.getDate(),
        delMes: cursor.getMonth() === mes,
      });
      cursor.setDate(cursor.getDate() + 1);
    }
    semanas.push(dias);
    // Si la semana que viene ya no pisa el mes, se corta: una fila entera del
    // mes siguiente no dice nada y desplaza el resto del formulario.
    if (cursor.getMonth() !== mes && cursor > new Date(anio, mes + 1, 0)) break;
  }
  return semanas;
}

/** `L M X J V S D` — la cabecera del calendario, empezando en lunes. */
export const INICIALES_SEMANA = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];

/** `septiembre de 2026` — el título del mes que se está mirando. */
export function nombreMes(anio: number, mes: number): string {
  return new Intl.DateTimeFormat('es-MX', { month: 'long', year: 'numeric' })
    .format(new Date(anio, mes, 1));
}

/* ── Evidencias a tiempo ───────────────────────────────────────────────── */

/**
 * Con cuánta antelación hay que tener subida la evidencia: 24 horas HÁBILES,
 * como para agendar. El fin de semana no cuenta, así que para una entrevista
 * del lunes a las 12:15 el límite es el viernes a las 12:15; subirla el sábado
 * ya es tarde.
 *
 * Antes se contaba en horas de reloj. Se cambió a petición de los profesores:
 * la regla que aplican y explican en clase es la de horas hábiles, y la
 * pantalla daba por buena justo la entrega del fin de semana que ellos marcan
 * como tarde.
 */
export const HORAS_ANTELACION_EVIDENCIA = 24;

/** ¿Ese instante cae en un día hábil (lunes a viernes) en la zona del curso? */
const DIA_SEMANA = new Intl.DateTimeFormat('en-US', { timeZone: ZONA, weekday: 'short' });
/** Por hora: el día de la semana no cambia a mitad de una hora en ninguna zona real. */
const habilPorHora = new Map<number, boolean>();
function esHabil(t: number): boolean {
  const h = Math.floor(t / 3_600_000);
  let v = habilPorHora.get(h);
  if (v === undefined) {
    const d = DIA_SEMANA.format(new Date(h * 3_600_000));
    v = d !== 'Sat' && d !== 'Sun';
    if (habilPorHora.size > 5000) habilPorHora.clear();
    habilPorHora.set(h, v);
  }
  return v;
}

/**
 * `hasta` MENOS N horas hábiles. Es el espejo de `sumarHorasHabiles` del
 * servidor: minuto a minuto, saltándose el fin de semana, para que el cambio de
 * horario no desfase el resultado una hora.
 */
export function restarHorasHabiles(hasta: Date, horas: number): Date {
  let restantes = Math.round(horas * 60);
  let t = hasta.getTime();
  const tope = t - 30 * 24 * 3_600_000;
  while (restantes > 0 && t > tope) {
    // El minuto que TERMINA en t es [t-1min, t): se juzga por donde empieza.
    t -= 60_000;
    if (esHabil(t)) restantes -= 1;
  }
  return new Date(t);
}

/** `mié 2 sep, 18:42` — cuándo se subió algo. */
export function fechaYHoraCorta(iso: string): string {
  return `${new Intl.DateTimeFormat('es-MX', {
    timeZone: ZONA, weekday: 'short', day: 'numeric', month: 'short',
  }).format(new Date(iso))}, ${hora(iso)}`;
}

/**
 * Cuántas horas antes de la cita se subió. Negativo = después de empezar.
 *
 * Se devuelve el número y no un simple sí/no porque lo que el profesor quiere
 * saber con el alumno delante no es «llegó tarde», que ya lo ve, sino POR
 * CUÁNTO: dos horas tarde y dos semanas tarde no se hablan igual.
 */
export function horasDeAntelacion(subidaIso: string, citaIso: string): number {
  return (new Date(citaIso).getTime() - new Date(subidaIso).getTime()) / 3_600_000;
}

/**
 * Cuántas horas HÁBILES hay entre dos instantes (0 si `hasta` no es posterior).
 * Para decir con cuánta antelación real llegó algo: «50 h antes» de sábado a
 * lunes engaña, porque de esas solo cuentan las del lunes.
 */
export function horasHabilesEntre(desdeIso: string, hastaIso: string): number {
  let t = new Date(desdeIso).getTime();
  const fin = Math.min(new Date(hastaIso).getTime(), t + 30 * 24 * 3_600_000);
  let minutos = 0;
  while (t < fin) {
    if (esHabil(t)) minutos += 1;
    t += 60_000;
  }
  return minutos / 60;
}

/** ¿Esa evidencia llegó con la antelación pedida? El límite exacto cuenta. */
export function evidenciaATiempo(subidaIso: string, citaIso: string): boolean {
  return new Date(subidaIso).getTime() <= limiteDeEntrega(citaIso).getTime();
}

const limites = new Map<string, Date>();

/**
 * El instante a partir del cual ya es tarde para subir nada de esa cita: su
 * hora menos 24 horas hábiles. Se guarda por cita: la tabla del profesor lo
 * pregunta por cada evidencia y el cálculo es de minuto en minuto.
 */
export function limiteDeEntrega(citaIso: string): Date {
  let l = limites.get(citaIso);
  if (!l) {
    l = restarHorasHabiles(new Date(citaIso), HORAS_ANTELACION_EVIDENCIA);
    if (limites.size > 2000) limites.clear();
    limites.set(citaIso, l);
  }
  return l;
}

export type ProblemaEvidencias =
  /** Subió algo, pero dentro de las horas de antelación. */
  | 'tarde'
  /** Pasó el límite y no hay nada subido. */
  | 'sin-entregar';

/**
 * ¿Hay que señalar esta cita? Y si sí, por qué.
 *
 * `null` = todo en orden, que incluye el caso de no haber entregado nada
 * TODAVÍA: mientras no venza el plazo eso es normal, no un problema, y pintarlo
 * de rojo desde que se reserva la cita dejaría la tabla en rojo permanente y
 * enseñaría al profesor a no mirarla.
 *
 * `ahora` se pasa de fuera —el reloj del servidor, no el del navegador— porque
 * decide si el plazo venció, y un portátil con la hora mal señalaría a quien no
 * debe.
 */
export function problemaDeEvidencias(
  evidencias: { createdAt: string }[],
  citaIso: string,
  ahora: Date,
): ProblemaEvidencias | null {
  if (evidencias.length === 0) {
    return ahora.getTime() > limiteDeEntrega(citaIso).getTime() ? 'sin-entregar' : null;
  }
  // Basta con que UNA llegue tarde: la entrega es el conjunto, y colar a última
  // hora la pieza que faltaba es justamente lo que la regla quiere ver.
  return evidencias.some((e) => !evidenciaATiempo(e.createdAt, citaIso)) ? 'tarde' : null;
}

/**
 * En qué punto va un día de entrevistas, visto por el alumno.
 *
 * Hay dos referencias y a propósito no se mezclan:
 * - `porHorario`: el hueco cuya hora es AHORA. Es lo que «debería» estar
 *   pasando según la agenda.
 * - `enTurno`: el hueco que el profesor tiene en el visor de preguntas. Es lo
 *   que pasa DE VERDAD, y lo que vale cuando el día va con retraso.
 *
 * `retrasoMin` compara las dos: cuántos minutos lleva de retraso (o de
 * adelanto, en negativo) el que está en entrevista respecto de su hora. Y
 * `antesDeTi` cuenta las citas que quedan entre quien está ahora —el del visor,
 * o la hora actual si el visor no tiene a nadie— y la tuya, sin contar ninguna
 * de las dos.
 *
 * Null si ese día no es hoy: fuera de su día no hay nada que seguir.
 */
export interface TurnoDelDia {
  porHorario: string | null;
  enTurno: string | null;
  retrasoMin: number | null;
  antesDeTi: number | null;
  esTuTurno: boolean;
}

export function turnoDelDia(
  dia: {
    inicio: string;
    fin: string;
    duracionSegundos: number;
    huecos: { inicio: string; ocupado: boolean; mia: unknown | null; enTurno?: boolean }[];
  },
  ahora: string,
): TurnoDelDia | null {
  if (claveFecha(dia.inicio) !== claveFecha(ahora)) return null;
  const t = new Date(ahora).getTime();
  const dur = dia.duracionSegundos * 1000;
  const porHorario = dia.huecos.find((h) => {
    const i = new Date(h.inicio).getTime();
    return i <= t && t < i + dur;
  })?.inicio ?? null;
  const turno = dia.huecos.find((h) => h.enTurno) ?? null;
  const enTurno = turno?.inicio ?? null;
  const retrasoMin = enTurno ? Math.round((t - new Date(enTurno).getTime()) / 60000) : null;
  const mia = dia.huecos.find((h) => h.mia);
  const esTuTurno = !!turno?.mia;

  // Desde dónde se cuenta: el visor manda; sin visor, la hora actual. Antes de
  // que empiece el día, desde el principio.
  const desde = enTurno ?? porHorario;
  let antesDeTi: number | null = null;
  if (mia && !esTuTurno) {
    const fin = new Date(mia.inicio).getTime();
    const ini = desde ? new Date(desde).getTime() : -Infinity;
    if (fin > ini) {
      antesDeTi = dia.huecos.filter((h) => {
        const i = new Date(h.inicio).getTime();
        // `desde` no cuenta: es quien está ahora, no quien espera.
        return h.ocupado && !h.mia && i < fin && (desde ? i > ini : true);
      }).length;
    }
  }
  return { porHorario, enTurno, retrasoMin, antesDeTi, esTuTurno };
}
