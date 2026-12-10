import type { SidebarItem, DashboardRole } from '../../../../types/dashboard';

// La agenda de entrevistas dejó de ser una URL global hardcodeada: ahora es un
// campo del grupo (`Grupo.urlAgendaEntrevistas`). El admin la ve dentro del
// grupo (getGrupoDetailItems) y el alumno, la de SU grupo. Sin URL, no hay ítem.

// `docsHref` es el link del alumno al visor de Contenidos
// (/contenidos/<slug>/ de su primera colección); null = sin colecciones,
// el ítem no se muestra. El admin usa la sección "Contenidos".
export function getSidebarItems(
  role: DashboardRole,
  selectedGrupoId?: string,
  perfilCompleto?: boolean,
  docsHref: string | null = null,
  agendaHref: string | null = null,
  ejerciciosHref: string | null = null,
  /**
   * Secciones que el grupo comparte con sus alumnos. Malla y Competencias se
   * metían SIEMPRE, sin mirar los módulos: el alumno veía "Competencias" con el
   * módulo apagado, y el enlace llevaba a una pantalla vacía.
   * Por defecto en true: quien no pase el dato (el admin) no pierde ítems.
   */
  modulosGrupo: { malla?: boolean; competencias?: boolean; preguntas?: boolean; scrum?: boolean; happiness?: boolean; calculadora?: boolean } = {},
  /** La práctica personal de Scrum del alumno sin grupo, si se le abrió. */
  scrumPersonalHref: string | null = null,
): SidebarItem[] {
  if (role === 'admin') {
    return [
      { label: 'Dashboard', icon: 'dashboard', path: '/admin' },
      { label: 'Mi agenda', icon: 'calendar_month', path: '/admin/agenda' },
      { label: 'Grupos', icon: 'groups', path: '/admin/grupos' },
      // Debajo de Grupos a propósito: es el padrón entero, la vista que se usa
      // cuando lo que hace falta NO cabe en un grupo.
      { label: 'Alumnos', icon: 'school', path: '/admin/alumnos' },
      { label: 'Administradores', icon: 'admin_panel_settings', path: '/admin/administradores' },
      // "Páginas", "Competencias" y "Actividades" ya no son entradas propias: se
      // llega a ellas desde Contenidos, que es donde viven (las tres pertenecen a
      // una Coleccion). Cada colección tiene su acción, que las abre ya filtradas,
      // y esa pantalla conserva los accesos a las vistas globales.
      { label: 'Contenidos', icon: 'library_books', path: '/admin/contenidos' },
    ];
  }
  // El profesor nunca usa este menú global: su nav es SIEMPRE la de su grupo
  // (getGrupoDetailItems). Solo llega aquí si no tiene grupo asignado → sin menú.
  if (role === 'profesor') return [];
  const items: SidebarItem[] = [];
  if (selectedGrupoId) {
    items.push({
      label: 'Calendario',
      icon: 'calendar_month',
      path: `/alumno/grupos/${selectedGrupoId}/calendario`,
    });
    // Junto al calendario porque sale de él: el mismo material, ordenado para
    // reencontrarlo en vez de para saber qué toca esta semana. No se bloquea
    // por perfil incompleto, igual que el calendario del que se deriva.
    items.push({
      label: 'Hub',
      icon: 'inventory_2',
      path: `/alumno/grupos/${selectedGrupoId}/hub`,
    });
  }
  items.push({ label: 'Dashboard', icon: 'dashboard', path: '/alumno' });
  if (selectedGrupoId && modulosGrupo.malla !== false) {
    items.push({
      label: 'Malla',
      icon: 'grid_view',
      path: `/alumno/grupos/${selectedGrupoId}/malla`,
      disabled: !perfilCompleto,
    });
  }
  if (selectedGrupoId && modulosGrupo.competencias !== false) {
    items.push({
      label: 'Competencias',
      icon: 'emoji_events',
      path: `/alumno/grupos/${selectedGrupoId}/competencias`,
      disabled: !perfilCompleto,
    });
  }
  // Sin colecciones asignadas no hay wiki que enlazar.
  if (docsHref) {
    items.push({ label: 'Wiki', icon: 'menu_book', path: docsHref, external: true, disabled: !perfilCompleto });
  }
  // Solo si algún grupo del alumno tiene Ejercicios habilitado y con contenido.
  // No es `external`: el módulo vive dentro del shell, como el resto del menú.
  if (ejerciciosHref) {
    items.push({ label: 'Ejercicios', icon: 'terminal', path: ejerciciosHref, disabled: !perfilCompleto });
  }
  // Ídem para Diagramas, que se enciende por separado: un grupo puede tener uno
  // de los dos módulos y no el otro.
  // La agenda propia del módulo "Preguntas" GANA a la URL externa del grupo:
  // aplica de verdad las reglas que la hoja de cálculo solo podía escribir en su
  // cabecera —24 horas hábiles, cancelar hasta 5 minutos antes, dos
  // oportunidades por competencia—. La externa sigue para los grupos que no
  // tienen el módulo encendido.
  if (modulosGrupo.preguntas && selectedGrupoId) {
    items.push({
      label: 'Agendar Entrevistas',
      icon: 'event_available',
      path: `/alumno/grupos/${selectedGrupoId}/entrevistas`,
      disabled: !perfilCompleto,
    });
  } else if (agendaHref) {
    items.push({
      label: 'Agendar Entrevistas',
      icon: 'event_available',
      path: agendaHref,
      external: true,
      disabled: !perfilCompleto,
    });
  }
  // El tablero del equipo. A diferencia de "Preguntas", este módulo sí le da al
  // alumno una pantalla propia: sin equipo asignado la pantalla lo explica, así
  // que el ítem aparece en cuanto el módulo está encendido.
  if (modulosGrupo.scrum && selectedGrupoId) {
    items.push({
      label: 'Actividad de Scrum',
      icon: 'view_kanban',
      path: `/alumno/grupos/${selectedGrupoId}/scrum`,
      disabled: !perfilCompleto,
    });
  }
  if (scrumPersonalHref) {
    items.push({ label: 'Práctica de Scrum', icon: 'view_kanban', path: scrumPersonalHref });
  }
  if (modulosGrupo.happiness && selectedGrupoId) {
    items.push({
      label: 'Happiness Door',
      icon: 'sentiment_satisfied',
      path: `/alumno/grupos/${selectedGrupoId}/happiness`,
      disabled: !perfilCompleto,
    });
  }
  // Solo si alguna materia del grupo tiene plan de calculadora.
  if (modulosGrupo.calculadora && selectedGrupoId) {
    items.push({
      label: 'Calculadora',
      icon: 'calculate',
      path: `/alumno/grupos/${selectedGrupoId}/calculadora`,
      disabled: !perfilCompleto,
    });
  }
  return items;
}

/**
 * Menú contextual del detalle de grupo.
 *
 * Ojo con las tres "entrevistas", que no son lo mismo:
 *  - "Entrevistas TC2005B" → por equipo, con profesores (`/admin/grupos/:id/entrevistas`).
 *    Es una herramienta del grupo: sale solo si está encendida.
 *  - "Entrevistas TC2007B" → individuales con el banco de preguntas de la
 *    materia (`/admin/grupos/:id/preguntas`; módulo `preguntas`).
 *  - "Agendar Entrevistas" → enlace EXTERNO a la agenda del grupo (una hoja de
 *    cálculo, normalmente). Solo aparece si el grupo tiene URL.
 */
export function getGrupoDetailItems(
  grupoId: string,
  agendaHref: string | null = null,
  ejerciciosHref: string | null = null,
  /** Ruta del roster de Preguntas; null si ninguna materia lo tiene encendido. */
  preguntasHref: string | null = null,
  /** Ruta de Actividad de Scrum; null si el grupo no tiene la herramienta. */
  scrumHref: string | null = null,
  /** Ruta del Happiness Door; null si el grupo no tiene la herramienta. */
  happinessHref: string | null = null,
  /** Ruta de Entrevistas TC2005B; null si el grupo no tiene la herramienta. */
  entrevistasHref: string | null = null,
  /** Ruta de la calculadora; null si ninguna materia la tiene encendida. */
  calculadoraHref: string | null = null,
): SidebarItem[] {
  const items: SidebarItem[] = [
    { label: 'Calendario', icon: 'calendar_month', path: `/admin/grupos/${grupoId}/calendario` },
    // Junto al calendario, del que sale. El profesor ve exactamente lo mismo que
    // sus alumnos: sirve para comprobar qué material les está llegando, no para
    // editarlo — eso se sigue haciendo en el calendario.
    { label: 'Hub', icon: 'inventory_2', path: `/admin/grupos/${grupoId}/hub` },
    { label: 'Alumnos', icon: 'people', path: `/admin/grupos/${grupoId}` },
    { label: 'Actividades Evaluación', icon: 'assignment', path: `/admin/grupos/${grupoId}/actividades-evaluacion` },
    { label: 'Plan de Evaluación', icon: 'checklist', path: `/admin/grupos/${grupoId}/plan-evaluacion` },
    { label: 'Equipos', icon: 'group_work', path: `/admin/grupos/${grupoId}/equipos` },
  ];
  if (entrevistasHref) {
    items.push({ label: 'Entrevistas TC2005B', icon: 'record_voice_over', path: entrevistasHref });
  }
  // Solo si alguna materia del grupo tiene encendido el módulo `preguntas`.
  if (preguntasHref) {
    items.push({ label: 'Entrevistas TC2007B', icon: 'quiz', path: preguntasHref });
  }
  // Junto a Equipos sería lo natural, pero va aquí: los equipos de Scrum se
  // rehacen en cada dinámica y no son los del proyecto semestral. Ponerlos
  // seguidos invitaba a confundirlos.
  if (scrumHref) {
    items.push({ label: 'Actividad de Scrum', icon: 'view_kanban', path: scrumHref });
  }
  if (calculadoraHref) {
    items.push({ label: 'Calculadora', icon: 'calculate', path: calculadoraHref });
  }
  if (happinessHref) {
    items.push({ label: 'Happiness Door', icon: 'sentiment_satisfied', path: happinessHref });
  }
  // Probar los ejercicios del grupo como los ve el alumno. Aparece cuando el
  // grupo tiene el módulo 'ejercicios' encendido en alguna colección — tanto
  // para el profesor como para el admin que revisa. La ruta cuelga del grupo,
  // así que el menú no se pierde al entrar.
  if (ejerciciosHref) {
    items.push({ label: 'Ejercicios', icon: 'terminal', path: ejerciciosHref });
  }
  if (agendaHref) {
    items.push({ label: 'Agendar Entrevistas', icon: 'event_available', path: agendaHref, external: true });
  }
  return items;
}
