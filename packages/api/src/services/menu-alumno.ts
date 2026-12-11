/**
 * Las secciones que el menú del alumno enseña en un grupo, en UN sitio. Antes
 * se calculaban y luego se copiaban a mano a la respuesta, y la Calculadora se
 * quedó fuera de la copia: el alumno nunca la veía.
 */
export interface ModulosMenu {
  competencias: boolean;
  actividades: boolean;
  /** Sale del mismo interruptor que las actividades: es de donde se estampa. */
  malla: boolean;
  /** Del módulo «Preguntas» el alumno solo ve la agenda de entrevistas. */
  preguntas: boolean;
  scrum: boolean;
  happiness: boolean;
  calculadora: boolean;
}

export function modulosDelMenu(
  porModulo: Record<string, string[]>,
  herramientas: string[],
  conCalculadora: boolean,
): ModulosMenu {
  const encendido = (m: string) => (porModulo[m]?.length ?? 0) > 0;
  return {
    competencias: encendido('competencias'),
    actividades: encendido('actividades'),
    malla: encendido('actividades'),
    preguntas: encendido('preguntas'),
    // Scrum y Happiness Door son herramientas del grupo, no de una materia.
    scrum: herramientas.includes('scrum'),
    happiness: herramientas.includes('happiness'),
    calculadora: conCalculadora,
  };
}
