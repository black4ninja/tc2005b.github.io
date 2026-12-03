/**
 * Reglas de la agenda de entrevistas, sin Parse ni Express.
 *
 * Aquí no se toca la base: son las cuentas que deciden cuándo se puede agendar,
 * hasta cuándo se puede cancelar y en qué huecos se parte un día. Están aparte
 * para poder probarlas —son reglas con fechas y con fines de semana, justo lo
 * que se rompe en silencio— y para que el alumno y el profesor apliquen las
 * mismas.
 */
import { ZONA_CURSO, HORAS_HABILES_ANTELACION, MARGEN_CANCELACION_MINUTOS } from '../constants/preguntas.js';

/**
 * Paso con el que se avanza al contar horas hábiles.
 *
 * Un MINUTO, y no media hora como antes. El paso se ancla en `desde`, así que su
 * tamaño es también el grano con el que se mueve el resultado: con media hora,
 * el umbral daba saltos de 30 minutos y —peor— RETROCEDÍA 29 al cruzar la noche
 * del viernes, porque al avanzar `desde` un minuto cambiaba qué pasos caían en
 * fin de semana. Un hueco cerrado volvía a abrirse y se cerraba otra vez.
 *
 * Con un minuto el umbral avanza minuto a minuto y nunca retrocede, que es como
 * se espera que se vayan cerrando los huecos.
 */
const PASO_MS = 60 * 1000;

/**
 * El formateador se construye UNA vez y se reutiliza.
 *
 * Con el paso de un minuto esto se llama hasta unos pocos miles de veces por
 * cuenta —24 horas hábiles son 1440 pasos, y un fin de semana por medio suma
 * dos días más—, y construir un `Intl.DateTimeFormat` cada vez costaba más que
 * toda la consulta a la base.
 */
const DIA_SEMANA = new Map<string, Intl.DateTimeFormat>();

function formateador(zona: string): Intl.DateTimeFormat {
  let f = DIA_SEMANA.get(zona);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: zona, weekday: 'short' });
    DIA_SEMANA.set(zona, f);
  }
  return f;
}

/**
 * Respuestas ya calculadas de `esDiaHabil`, por minuto.
 *
 * Reutilizar el `Intl.DateTimeFormat` quitó el coste de CONSTRUIRLO, pero no el
 * de `format()`, que sigue siendo lo caro y se llamaba una vez por cada minuto
 * que avanza la cuenta: unos 1440 por llamada, más de dos mil si hay un fin de
 * semana en medio.
 *
 * La clave es el minuto absoluto porque el día de la semana no cambia dentro de
 * un minuto —los días empiezan en frontera de minuto en cualquier zona— y porque
 * los tramos que recorren dos cuentas seguidas se solapan casi enteros: pedir el
 * umbral de las 10:00 y el de las 10:15 recorre casi los mismos días.
 */
const DIA_HABIL = new Map<string, Map<number, boolean>>();

/**
 * Tope de la caché. Un semestre de minutos son ~260 000 entradas, así que esto
 * no se llena en uso normal; está para que un proceso de vida larga que barra
 * fechas raras no la haga crecer sin fin. Al llegar al tope se vacía entera en
 * vez de ir echando la más vieja: llevar el orden de uso costaría más que
 * recalcular, y lo que se pierde son unos milisegundos.
 */
const MAX_DIA_HABIL = 200_000;

/**
 * Lo mismo que `esDiaHabil` pero sobre el instante en crudo.
 *
 * Existe para el bucle de `sumarHorasHabiles`, que da miles de pasos: envolver
 * cada uno en un `Date` solo para desenvolverlo aquí era basura que recoger por
 * millones. Un mapa por zona, y dentro el minuto como número: sin claves de
 * texto que construir en cada vuelta.
 */
function esDiaHabilEn(t: number, zona: string): boolean {
  let porMinuto = DIA_HABIL.get(zona);
  if (!porMinuto) {
    porMinuto = new Map<number, boolean>();
    DIA_HABIL.set(zona, porMinuto);
  }
  const minuto = Math.floor(t / PASO_MS);
  const cacheado = porMinuto.get(minuto);
  if (cacheado !== undefined) return cacheado;

  const dia = formateador(zona).format(new Date(t));
  const habil = dia !== 'Sat' && dia !== 'Sun';
  if (porMinuto.size >= MAX_DIA_HABIL) porMinuto.clear();
  porMinuto.set(minuto, habil);
  return habil;
}

/** ¿Ese instante cae en día hábil (lunes a viernes) en la zona del curso? */
export function esDiaHabil(momento: Date, zona = ZONA_CURSO): boolean {
  return esDiaHabilEn(momento.getTime(), zona);
}

/**
 * `desde` más N horas HÁBILES: el reloj corre de lunes a viernes y se para el
 * fin de semana. Agendar el viernes a las 10:00 abre el lunes a las 10:00.
 *
 * Avanza a saltos en vez de calcular a mano los tramos porque el fin de semana
 * no es el único caso: la zona del curso cambia de horario dos veces al año y un
 * cálculo en milisegundos se desfasaría una hora sin avisar.
 */
export function sumarHorasHabiles(desde: Date, horas = HORAS_HABILES_ANTELACION, zona = ZONA_CURSO): Date {
  // La cuenta va en MINUTOS ENTEROS. Restando fracciones de hora, los 1440
  // pasos de un día acumulaban un error de coma flotante que dejaba un resto
  // positivo minúsculo al final: una vuelta de más y el umbral salía un minuto
  // tarde. Con el paso de media hora no se notaba porque 0,5 es exacto en
  // binario; al afinar el paso, sí.
  let restantes = Math.round(horas * 60);
  let t = desde.getTime();
  // Tope de seguridad: 24 h hábiles nunca pasan de una semana natural.
  const limite = t + 30 * 24 * 60 * 60 * 1000;
  while (restantes > 0 && t < limite) {
    // Cuenta el tramo por donde EMPIEZA, no por donde acaba: el salto de las
    // 23:59 del domingo a las 00:00 del lunes no es tiempo hábil, y midiéndolo
    // por el final se colaba un minuto que dejaba el límite corto.
    if (esDiaHabilEn(t, zona)) restantes -= 1;
    t += PASO_MS;
  }
  return new Date(t);
}

/** ¿Le da tiempo al alumno de agendar esa hora? */
export function puedeAgendar(inicio: Date, ahora: Date, zona = ZONA_CURSO): boolean {
  return inicio.getTime() >= sumarHorasHabiles(ahora, HORAS_HABILES_ANTELACION, zona).getTime();
}

/**
 * ¿Sigue a tiempo de cancelar? Hasta `MARGEN_CANCELACION_MINUTOS` antes de su
 * hora. Después la cita cuenta como celebrada, se presente o no.
 */
export function puedeCancelar(inicio: Date, ahora: Date): boolean {
  return ahora.getTime() < inicio.getTime() - MARGEN_CANCELACION_MINUTOS * 60 * 1000;
}

/**
 * Los huecos de un día: desde `inicio`, de `duracionSegundos` en
 * `duracionSegundos`, mientras quepan enteros antes de `fin`.
 *
 * El último hueco no se recorta: media entrevista no es una entrevista.
 */
export function huecosDelDia(inicio: Date, fin: Date, duracionSegundos: number): Date[] {
  const paso = Math.max(1, Math.round(duracionSegundos)) * 1000;
  const huecos: Date[] = [];
  // Tope de seguridad por si alguien guarda un día de tres semanas.
  for (let t = inicio.getTime(); t + paso <= fin.getTime() && huecos.length < 500; t += paso) {
    huecos.push(new Date(t));
  }
  return huecos;
}

/** Caché de formateadores de fecha, por el mismo motivo que el de días. */
const CLAVE_DIA = new Map<string, Intl.DateTimeFormat>();

/** `2026-09-03`: qué día del calendario del curso es ese instante. */
export function claveDia(momento: Date, zona = ZONA_CURSO): string {
  let f = CLAVE_DIA.get(zona);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit',
    });
    CLAVE_DIA.set(zona, f);
  }
  return f.format(momento);
}

/**
 * Si una entrevista nueva puede ir en ese hueco, habiendo ya estas otras de la
 * MISMA competencia.
 *
 * Tiene que caer en un día POSTERIOR a todas ellas. Dos motivos, y los dos
 * salen de para qué es el segundo intento:
 *
 *  - El mismo día no sirve: entre una y otra hay que poder repasar lo que
 *    salió mal, y dos entrevistas de lo mismo con una hora de diferencia son
 *    la misma entrevista repetida.
 *  - Y antes, menos: el número de intento se deduce del ORDEN DE RESERVA, así
 *    que quedaba abierto agendar el «primero» el día 3 y el «segundo» el día 1.
 *    El segundo intento pasaba antes que el primero, que es justo lo que no
 *    quiere decir «segundo».
 */
export function puedeSerOtroIntento(
  previas: Date[],
  candidato: Date,
  zona = ZONA_CURSO,
): boolean {
  const dia = claveDia(candidato, zona);
  return previas.every((p) => claveDia(p, zona) < dia);
}

/**
 * Si un hueco admite reservas del alumno.
 *
 * Manda el hueco: cerrar uno suelto es lo que el profesor usa de verdad —tapar
 * la hora de la comida, el rato en que tiene clase—, y cerrar el día entero es
 * el caso raro. Cerrado el día, lo están todos sus huecos; abierto, solo los que
 * no se hayan cerrado a mano.
 */
export function huecoAbierto(diaCerrado: boolean, cerrados: string[], inicio: Date): boolean {
  return !diaCerrado && !cerrados.includes(inicio.toISOString());
}

/**
 * En qué intento va cada cita de un alumno en una competencia: la que APARTÓ
 * primero es el 1.º y así.
 *
 * Se calcula al leer y no se guarda a propósito. Si el alumno cancela su primera
 * cita, la que le queda pasa a ser la primera —y le toca la primera pregunta—,
 * que es lo que espera cualquiera; con el número guardado se quedaría en un
 * segundo intento sin haber tenido el primero.
 *
 * Pero el orden es el de RESERVA, no el de la hora. Ordenando por hora, cambiar
 * a alguien de sitio le renumeraba los intentos: pasar su primera entrevista
 * después de la segunda las intercambiaba, y con ellas las preguntas que le
 * tocaban. Mover a alguien de hueco es cambiarlo de sitio y nada más; el
 * profesor lo hace mirando su agenda del día, no las oportunidades de nadie.
 */
export function numerarIntentos<T extends { creada: Date; id?: string }>(citas: T[]): Map<string, number> {
  const orden = [...citas].sort((a, b) => {
    const d = a.creada.getTime() - b.creada.getTime();
    // Empate: el id desempata para que el número no baile entre cargas.
    return d !== 0 ? d : (a.id ?? '').localeCompare(b.id ?? '');
  });
  return new Map(orden.map((c, i) => [c.id ?? String(i), i + 1]));
}

/** Lo mínimo de una cita para numerarla: quién, de qué y cuándo la apartó. */
export interface CitaParaNumerar {
  id: string;
  alumnoId: string;
  competenciaId: string;
  creada: Date;
}

/**
 * `numerarIntentos` aplicado a todas las citas de un grupo: el intento de cada
 * cita, por alumno y competencia. Es el MISMO número con el que la agenda elige
 * la pregunta, así que quien quiera saber qué hueco ocupa una cita tiene que
 * sacarlo de aquí y no recontarlo por su cuenta.
 */
export function intentosPorCita(citas: CitaParaNumerar[]): Map<string, number> {
  const porAlumnoYCompetencia = new Map<string, CitaParaNumerar[]>();
  for (const c of citas) {
    const clave = `${c.alumnoId}::${c.competenciaId}`;
    porAlumnoYCompetencia.set(clave, [...(porAlumnoYCompetencia.get(clave) ?? []), c]);
  }
  const numeros = new Map<string, number>();
  for (const grupo of porAlumnoYCompetencia.values()) {
    for (const [id, intento] of numerarIntentos(grupo)) numeros.set(id, intento);
  }
  return numeros;
}

/**
 * Si la entrevista de esa cita ya se hizo: su hueco TERMINÓ.
 *
 * Es la misma frontera que usa el panel para dejar de tapar la pregunta
 * (`intentoTerminado` en el cliente): mientras el hueco corre la entrevista
 * está en marcha y todavía se puede corregir; cerrado, es historia.
 */
export function entrevistaTerminada(inicio: Date, duracionSegundos: number, ahora: Date): boolean {
  const fin = inicio.getTime() + Math.max(0, duracionSegundos) * 1000;
  return Number.isFinite(fin) && ahora.getTime() >= fin;
}

/**
 * Los huecos `alumnoId::competenciaId::intento` cuya entrevista ya pasó.
 *
 * Con esto se CONGELA la pregunta de ese intento: ya se le hizo al alumno, y
 * cambiarla —o quitarla, que destapa la anterior— reescribiría lo que se le
 * preguntó. Se numera con TODAS las citas vivas y no solo con las pasadas: el
 * intento de una cita depende de las demás.
 */
export function huecosConEntrevistaPasada(
  citas: (CitaParaNumerar & { inicio: Date; duracionSegundos: number })[],
  ahora: Date,
): Set<string> {
  const intentos = intentosPorCita(citas);
  const cerrados = new Set<string>();
  for (const c of citas) {
    if (!entrevistaTerminada(c.inicio, c.duracionSegundos, ahora)) continue;
    cerrados.add(`${c.alumnoId}::${c.competenciaId}::${intentos.get(c.id) ?? 1}`);
  }
  return cerrados;
}

/**
 * Si cancelar esa cita le cambiaría el intento a una entrevista que YA pasó.
 *
 * Al cancelar, las citas que se apartaron después bajan un número, y con él
 * cambian de pregunta. Si una de ellas ya se hizo, se le estaría reescribiendo
 * la pregunta que se le planteó. `citas` son las vivas del mismo alumno y
 * competencia, incluida la que se quiere cancelar.
 */
export function cancelarRenumeraUnaPasada(
  citaId: string,
  citas: (CitaParaNumerar & { inicio: Date; duracionSegundos: number })[],
  ahora: Date,
): boolean {
  const intentos = intentosPorCita(citas);
  const suyo = intentos.get(citaId);
  if (suyo === undefined) return false;
  return citas.some((c) => c.id !== citaId
    && (intentos.get(c.id) ?? 0) > suyo
    && entrevistaTerminada(c.inicio, c.duracionSegundos, ahora));
}

/* ------------------------------------------------------------------ */
/*  Abrir días en lote                                                 */
/* ------------------------------------------------------------------ */

export interface Rango { inicio: Date; fin: Date }

/** Qué se va a hacer con cada bloque pedido, y por qué. */
export type EstadoPlan = 'nuevo' | 'duplicado' | 'solapa';

export interface FilaPlan extends Rango {
  estado: EstadoPlan;
  /** Con qué choca, cuando no es nuevo. Para poder decirlo, no solo negarlo. */
  choca?: Rango;
}

/** ¿Se pisan estos dos tramos? Tocarse por el extremo no es pisarse. */
function seSolapan(a: Rango, b: Rango): boolean {
  return a.inicio.getTime() < b.fin.getTime() && b.inicio.getTime() < a.fin.getTime();
}

function esElMismo(a: Rango, b: Rango): boolean {
  return a.inicio.getTime() === b.inicio.getTime() && a.fin.getTime() === b.fin.getTime();
}

/**
 * Qué bloques de los pedidos se pueden abrir, y cuáles se saltan.
 *
 * Abrir un mes de entrevistas es pedir decenas de bloques de golpe, y algunos
 * van a chocar con lo que ya hay: se repite un día que ya estaba, o el horario
 * nuevo se mete dentro de uno abierto. Eso NO puede crearse. Un día que se pisa
 * con otro parte las mismas horas dos veces, y entonces un hueco de las 10:00
 * existe por duplicado: dos alumnos lo ven libre, los dos lo reservan y solo uno
 * cabe. Hasta ahora nada lo impedía —el alta suelta tampoco miraba—.
 *
 * Se distinguen dos maneras de chocar porque no se explican igual: el DUPLICADO
 * exacto es «esto ya lo tienes» y no hay nada que decidir; el SOLAPE parcial es
 * «esto se pisa con aquello» y a lo mejor lo que quiere es mover el horario.
 *
 * Y los candidatos se comparan también entre ellos: dos bloques del mismo lote
 * pueden pisarse sin que exista todavía ninguno de los dos.
 *
 * Pura y por instantes: el calendario —qué fechas caen en martes— se resuelve
 * en el navegador del profesor, que es quien sabe en qué zona está.
 */
export function planificarBloques(candidatos: Rango[], existentes: Rango[]): FilaPlan[] {
  const yaHay: Rango[] = [...existentes];
  return candidatos.map((c) => {
    const igual = yaHay.find((e) => esElMismo(c, e));
    if (igual) return { ...c, estado: 'duplicado' as const, choca: igual };
    const pisa = yaHay.find((e) => seSolapan(c, e));
    if (pisa) return { ...c, estado: 'solapa' as const, choca: pisa };
    // Entra en la lista: el siguiente candidato tiene que verlo para que dos
    // bloques del mismo lote no se pisen entre ellos.
    yaHay.push(c);
    return { ...c, estado: 'nuevo' as const };
  });
}

// Vive en el paquete de evaluación: la agenda y la pantalla del alumno tienen
// que decidir «evaluado» con el MISMO criterio.
export { periodoEvaluado } from '@tc2005b/evaluacion';

/**
 * A qué cita va una evidencia que el alumno entrega desde su competencia, sin
 * elegir entrevista: a la PRÓXIMA que tenga de esa competencia. Las que ya
 * pasaron no —esa entrevista ya se hizo— y sin ninguna por delante, a ninguna:
 * se queda suelta y se engancha sola a la siguiente que agende.
 */
export function citaParaEvidencia(
  citas: { id: string; inicio: Date }[],
  ahora: Date,
): string | null {
  const proximas = citas
    .filter((c) => c.inicio.getTime() > ahora.getTime())
    .sort((a, b) => a.inicio.getTime() - b.inicio.getTime());
  return proximas[0]?.id ?? null;
}

/**
 * Cuánto tiempo, antes o después de su hora, una cita puede seguir siendo «la
 * que está en el visor». Cubre retrasos de varias horas, pero deja fuera la
 * proyección que se quedó puesta de un día anterior: esa fila no se borra al
 * terminar, y sin este corte el alumno vería en entrevista a alguien de ayer.
 */
export const VENTANA_TURNO_MS = 6 * 60 * 60 * 1000;

/**
 * Qué cita es la que el profesor tiene AHORA en el visor de preguntas.
 *
 * El visor proyecta una ASIGNACIÓN (alumno + competencia + intento), no una
 * cita; las dos se cruzan por la misma llave que usa el panel del profesor,
 * `alumnoId::competenciaId::intento`. Devuelve null si no hay nada proyectado,
 * si lo proyectado no tiene cita —una asesoría, por ejemplo— o si la cita cae
 * lejos de ahora.
 */
export function citaEnElVisor(
  proyectada: { alumnoId: string; hueco: string } | null,
  citas: { id: string; alumnoId: string; competenciaId: string; intento: number; inicio: Date }[],
  ahora: Date,
): string | null {
  if (!proyectada) return null;
  const llave = `${proyectada.alumnoId}::${proyectada.hueco}`;
  const cita = citas.find((c) => `${c.alumnoId}::${c.competenciaId}::${c.intento}` === llave);
  if (!cita) return null;
  return Math.abs(cita.inicio.getTime() - ahora.getTime()) <= VENTANA_TURNO_MS ? cita.id : null;
}

/**
 * Sin nadie en el visor, cuánto tiempo después de su hora se le sigue enseñando
 * al alumno su turno. Con retraso el día se alarga; pasado esto se da por hecho
 * que ya entró y se deja de enseñar.
 */
export const TOLERANCIA_SIN_VISOR_MS = 60 * 60 * 1000;

export interface TurnoAlumno {
  /** Quién está en el visor ahora. Null = el profesor no tiene a nadie puesto. */
  enTurno: { nombre: string; inicio: string } | null;
  /** La hora de la cita del alumno que sigue pendiente hoy. */
  miCita: string;
  /** Citas que quedan antes de la suya, sin contar la que está dentro. */
  antesDeTi: number;
  esTuTurno: boolean;
}

/**
 * El turno de un alumno HOY, para el indicador de la barra superior.
 *
 * Null —no se enseña nada— si no tiene cita hoy o si la suya ya pasó: lo que
 * enseña es «cuántos faltan para ti», y fuera de eso solo confundiría. «Ya
 * pasó» se decide con el visor si lo hay (su cita es anterior a la que está
 * dentro); sin visor, por la hora con una hora de tolerancia.
 *
 * Cuenta desde quien está en el visor; sin visor, desde la hora actual. Es la
 * misma cuenta que hace la pantalla de la agenda (`turnoDelDia`).
 */
export function turnoDelAlumno(
  citas: { id: string; alumnoId: string; nombre: string; inicio: Date }[],
  enTurnoId: string | null,
  alumnoId: string,
  ahora: Date,
  zona = ZONA_CURSO,
): TurnoAlumno | null {
  const dia = new Intl.DateTimeFormat('en-CA', { timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit' });
  const hoy = dia.format(ahora);
  const deHoy = citas
    .filter((c) => dia.format(c.inicio) === hoy)
    .sort((a, b) => a.inicio.getTime() - b.inicio.getTime());
  const enTurno = deHoy.find((c) => c.id === enTurnoId) ?? null;
  const mia = deHoy.find((c) => c.alumnoId === alumnoId && (enTurno
    ? c.inicio.getTime() >= enTurno.inicio.getTime()
    : ahora.getTime() <= c.inicio.getTime() + TOLERANCIA_SIN_VISOR_MS));
  if (!mia) return null;

  const esTuTurno = enTurno?.id === mia.id;
  const desde = enTurno ? enTurno.inicio.getTime() : ahora.getTime();
  const antesDeTi = esTuTurno ? 0 : deHoy.filter((c) => c.id !== mia.id
    && c.inicio.getTime() > desde && c.inicio.getTime() < mia.inicio.getTime()).length;

  return {
    enTurno: enTurno ? { nombre: enTurno.nombre, inicio: enTurno.inicio.toISOString() } : null,
    miCita: mia.inicio.toISOString(),
    antesDeTi,
    esTuTurno,
  };
}
