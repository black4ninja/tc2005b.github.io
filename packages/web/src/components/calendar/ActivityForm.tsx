import { useState, useEffect, useId, useRef } from 'react';
import type { ActividadTipo, PersonaStaff } from '@/types/calendario';
import type { PaginaResumen } from '@/types/pagina';
import { TIPOS_FORMULARIO_CALENDARIO, formularioTipo } from '@/data/tiposActividad';
import { partirEnlaceWiki, revisarEnlaceWiki, type Wiki } from '@/utils/wikiCalendario';
import { useIndiceWiki } from '@/hooks/useIndiceWiki';
import ContenidoPicker from '@/components/dashboard/organisms/ContenidoPicker/ContenidoPicker';
import DashButton from '@/components/dashboard/atoms/DashButton/DashButton';
import styles from './ActivityForm.module.css';

interface DocumentoResumen {
  nombre: string;
  extension: string;
  ruta: string;
}

interface LecturaResumen {
  nombre: string;
  ruta: string;
}

interface EjercicioResumen {
  nombre: string;
  ruta: string;
}

const API_BASE = '/api';


export interface ActivityFormData {
  tipo: ActividadTipo;
  titulo?: string;
  descripcion?: string;
  enlace?: string;
  externo?: boolean;
  duracion?: string;
  fechaEntrega?: string;
  /** Presentación: archivo nuevo por subir tras guardar la actividad. */
  archivo?: File | null;
  /** Presentación: quitar el adjunto que ya tenía. */
  quitarArchivo?: boolean;
  /** Hora propia de la actividad; vacías = la de la clase del grupo. */
  horaInicio?: string;
  horaFin?: string;
  /** Ids del staff que la da; vacío = todos. */
  responsables?: string[];
}

interface ActivityFormProps {
  onSave: (data: ActivityFormData) => void;
  onCancel: () => void;
  loading?: boolean;
  initialData?: Partial<ActivityFormData>;
  mode?: 'create' | 'edit';
  /**
   * Grupo del calendario que se está editando. Acota el picker de páginas a las
   * colecciones asignadas a ese grupo (su materia). Sin él, el picker ofrece
   * todas las páginas publicadas del sitio.
   */
  grupoId?: string;
  /** Nombre del adjunto que ya tiene la actividad (solo en edición). */
  archivoActual?: string;
  /** Staff del grupo, para elegir quién da la actividad. */
  staff?: PersonaStaff[];
  /** Wikis que los alumnos del grupo pueden abrir. Sin ellas no se ofrece el selector. */
  wikis?: Wiki[];
  /** Actividad previa a la sesión: no tiene hora ni responsables. */
  esPrevio?: boolean;
}

/** «Eduardo Pérez» → «Eduardo». */
function nombreCorto(nombre: string): string {
  return nombre.trim().split(/\s+/)[0] || nombre;
}

/** Quita las cadenas vacías: al crear solo se mandan los campos con contenido. */
function limpiarVacios(data: ActivityFormData): ActivityFormData {
  const limpio: ActivityFormData = { tipo: data.tipo };
  if (data.titulo) limpio.titulo = data.titulo;
  if (data.descripcion) limpio.descripcion = data.descripcion;
  if (data.enlace) {
    limpio.enlace = data.enlace;
    limpio.externo = data.externo;
  }
  if (data.duracion) limpio.duracion = data.duracion;
  if (data.fechaEntrega) limpio.fechaEntrega = data.fechaEntrega;
  if (data.archivo) limpio.archivo = data.archivo;
  if (data.quitarArchivo) limpio.quitarArchivo = data.quitarArchivo;
  return limpio;
}

/** Tamaño máximo del adjunto, igual que el límite de multer en el API. */
const ARCHIVO_MAX_BYTES = 50 * 1024 * 1024;

function formatearBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function ActivityForm({ onSave, onCancel, loading, initialData, mode = 'create', grupoId, archivoActual, staff = [], wikis, esPrevio = false }: ActivityFormProps) {
  const [tipo, setTipo] = useState<ActividadTipo>(initialData?.tipo ?? 'lab');
  const [titulo, setTitulo] = useState(initialData?.titulo ?? '');
  const [descripcion, setDescripcion] = useState(initialData?.descripcion ?? '');
  const [enlace, setEnlace] = useState(initialData?.enlace ?? '');
  const [externo, setExterno] = useState(initialData?.externo ?? false);
  const [duracion, setDuracion] = useState(initialData?.duracion ?? '');
  const [fechaEntrega, setFechaEntrega] = useState(initialData?.fechaEntrega ?? '');
  const [horaInicio, setHoraInicio] = useState(initialData?.horaInicio ?? '');
  const [horaFin, setHoraFin] = useState(initialData?.horaFin ?? '');
  const [responsables, setResponsables] = useState<string[]>(initialData?.responsables ?? []);
  const [horaError, setHoraError] = useState<string | null>(null);

  // Con un solo profesor no hay nada que repartir. Un responsable que ya no
  // está en el staff se conserva tal cual: el API lo rechazaría si se mandara.
  const ofreceResponsables = !esPrevio && staff.length > 1;

  function toggleResponsable(id: string | null) {
    if (id === null) { setResponsables([]); return; }
    setResponsables((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  /**
   * Hora y responsables, o null si la hora no es válida. En edición van
   * siempre (para poder borrarlos); al crear, solo si hay algo.
   */
  function camposDeSesion(): Partial<ActivityFormData> | null {
    if (esPrevio) return {};
    const i = horaInicio.trim();
    const f = horaFin.trim();
    if ((i && !f) || (!i && f)) { setHoraError('Pon la hora de inicio y la de fin, o deja las dos vacías.'); return null; }
    if (i && f && i >= f) { setHoraError('La hora de fin tiene que ser después de la de inicio.'); return null; }
    setHoraError(null);
    const campos: Partial<ActivityFormData> = {};
    if (mode === 'edit' || i) { campos.horaInicio = i; campos.horaFin = f; }
    if (ofreceResponsables && (mode === 'edit' || responsables.length > 0)) campos.responsables = responsables;
    return campos;
  }

  // Presentación: enlace o archivo, nunca los dos.
  const [fuente, setFuente] = useState<'enlace' | 'archivo'>(
    archivoActual ? 'archivo' : 'enlace',
  );
  const [archivo, setArchivo] = useState<File | null>(null);
  const [archivoError, setArchivoError] = useState<string | null>(null);
  // El adjunto existente se quita al guardar, no antes: cancelar no debe borrarlo.
  const [archivoQuitado, setArchivoQuitado] = useState(false);

  const esPresentacion = tipo === 'presentacion';
  const usaArchivo = esPresentacion && fuente === 'archivo';
  const archivoVigente = archivoQuitado ? undefined : archivoActual;

  function elegirArchivo(file: File | null) {
    setArchivoError(null);
    if (file && file.size > ARCHIVO_MAX_BYTES) {
      setArchivo(null);
      setArchivoError(`El archivo pesa ${formatearBytes(file.size)}; el máximo son 50 MB.`);
      return;
    }
    setArchivo(file);
    if (file) setArchivoQuitado(false);
  }

  // Página del wiki como enlace de la actividad
  const enlaceId = useId();
  const [eligiendoWiki, setEligiendoWiki] = useState(false);
  const tituloSugerido = useRef('');
  const slugWiki = partirEnlaceWiki(enlace)?.slug;
  const indiceWiki = useIndiceWiki(wikis?.some((w) => w.slug === slugWiki) ? slugWiki! : '');
  const revisionWiki = wikis ? revisarEnlaceWiki(enlace, wikis, indiceWiki.paginas) : null;

  function elegirDelWiki(ruta: string, tituloPagina: string) {
    setEnlace(ruta);
    setExterno(false);
    // El título es lo que el alumno pulsa: se propone el de la página, sin
    // pisar nunca uno escrito a mano.
    if (!titulo.trim() || titulo === tituloSugerido.current) {
      setTitulo(tituloPagina);
      tituloSugerido.current = tituloPagina;
    }
  }

  // Page picker state
  const [paginas, setPaginas] = useState<PaginaResumen[]>([]);
  const [showPicker, setShowPicker] = useState(false);
  const [pickerFilter, setPickerFilter] = useState('');
  const [paginasLoaded, setPaginasLoaded] = useState(false);
  // false = el grupo no tiene colecciones asignadas y el API devolvió todas las
  // páginas del sitio en vez de dejar el picker vacío.
  const [paginasFiltradas, setPaginasFiltradas] = useState(true);
  const pickerRef = useRef<HTMLDivElement>(null);

  // Document picker state
  const [documentos, setDocumentos] = useState<DocumentoResumen[]>([]);
  const [showDocPicker, setShowDocPicker] = useState(false);
  const [docFilter, setDocFilter] = useState('');
  const [docsLoaded, setDocsLoaded] = useState(false);
  const docPickerRef = useRef<HTMLDivElement>(null);

  // Lectura picker state
  const [lecturas, setLecturas] = useState<LecturaResumen[]>([]);
  const [showLecturaPicker, setShowLecturaPicker] = useState(false);
  const [lecturaFilter, setLecturaFilter] = useState('');
  const [lecturasLoaded, setLecturasLoaded] = useState(false);
  const lecturaPickerRef = useRef<HTMLDivElement>(null);

  // Ejercicio picker state
  const [ejercicios, setEjercicios] = useState<EjercicioResumen[]>([]);
  const [showEjercicioPicker, setShowEjercicioPicker] = useState(false);
  const [ejercicioFilter, setEjercicioFilter] = useState('');
  const [ejerciciosLoaded, setEjerciciosLoaded] = useState(false);
  const ejercicioPickerRef = useRef<HTMLDivElement>(null);

  function closeAllPickers() {
    setShowPicker(false);
    setShowDocPicker(false);
    setShowLecturaPicker(false);
    setShowEjercicioPicker(false);
  }

  // Close pickers on outside click
  useEffect(() => {
    if (!showPicker && !showDocPicker && !showLecturaPicker && !showEjercicioPicker) return;
    function handleClick(e: MouseEvent) {
      if (showPicker && pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setShowPicker(false);
      }
      if (showDocPicker && docPickerRef.current && !docPickerRef.current.contains(e.target as Node)) {
        setShowDocPicker(false);
      }
      if (showLecturaPicker && lecturaPickerRef.current && !lecturaPickerRef.current.contains(e.target as Node)) {
        setShowLecturaPicker(false);
      }
      if (showEjercicioPicker && ejercicioPickerRef.current && !ejercicioPickerRef.current.contains(e.target as Node)) {
        setShowEjercicioPicker(false);
      }
    }
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, [showPicker, showDocPicker, showLecturaPicker, showEjercicioPicker]);

  async function loadPaginas() {
    closeAllPickers();
    if (paginasLoaded) {
      setShowPicker(true);
      return;
    }
    try {
      const url = grupoId
        ? `${API_BASE}/paginas?grupoId=${encodeURIComponent(grupoId)}`
        : `${API_BASE}/paginas`;
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        setPaginas(data.paginas ?? []);
        setPaginasFiltradas(data.filtrado !== false);
        setPaginasLoaded(true);
      }
    } catch {
      // silently fail
    }
    setShowPicker(true);
  }

  async function loadDocumentos() {
    closeAllPickers();
    if (docsLoaded) {
      setShowDocPicker(true);
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/documentos`);
      if (res.ok) {
        const data = await res.json();
        setDocumentos(data.documentos ?? []);
        setDocsLoaded(true);
      }
    } catch {
      // silently fail
    }
    setShowDocPicker(true);
  }

  function selectPagina(p: PaginaResumen) {
    setEnlace(`/paginas/${p.slug}`);
    setExterno(false);
    setShowPicker(false);
    setPickerFilter('');
  }

  function selectDocumento(d: DocumentoResumen) {
    setEnlace(d.ruta);
    setExterno(false);
    setShowDocPicker(false);
    setDocFilter('');
  }

  async function loadLecturas() {
    closeAllPickers();
    if (lecturasLoaded) {
      setShowLecturaPicker(true);
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/lecturas`);
      if (res.ok) {
        const data = await res.json();
        setLecturas(data.lecturas ?? []);
        setLecturasLoaded(true);
      }
    } catch {
      // silently fail
    }
    setShowLecturaPicker(true);
  }

  function selectLectura(l: LecturaResumen) {
    setEnlace(l.ruta);
    setExterno(false);
    setShowLecturaPicker(false);
    setLecturaFilter('');
  }

  async function loadEjercicios() {
    closeAllPickers();
    if (ejerciciosLoaded) {
      setShowEjercicioPicker(true);
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/ejercicios`);
      if (res.ok) {
        const data = await res.json();
        setEjercicios(data.ejercicios ?? []);
        setEjerciciosLoaded(true);
      }
    } catch {
      // silently fail
    }
    setShowEjercicioPicker(true);
  }

  function selectEjercicio(ej: EjercicioResumen) {
    setEnlace(ej.ruta);
    setExterno(false);
    setShowEjercicioPicker(false);
    setEjercicioFilter('');
  }

  // Find matching page name for the current enlace
  const matchedPagina = enlace.startsWith('/paginas/')
    ? paginas.find((p) => `/paginas/${p.slug}` === enlace)
    : undefined;

  // Find matching document for the current enlace
  const matchedDocumento = enlace.startsWith('/documentos/')
    ? documentos.find((d) => d.ruta === enlace)
    : undefined;

  const filteredPaginas = pickerFilter
    ? paginas.filter((p) =>
        p.titulo.toLowerCase().includes(pickerFilter.toLowerCase()) ||
        p.slug.toLowerCase().includes(pickerFilter.toLowerCase())
      )
    : paginas;

  const filteredDocs = docFilter
    ? documentos.filter((d) =>
        d.nombre.toLowerCase().includes(docFilter.toLowerCase())
      )
    : documentos;

  // Find matching lectura for the current enlace
  const matchedLectura = enlace.startsWith('/lecturas/')
    ? lecturas.find((l) => l.ruta === enlace)
    : undefined;

  const filteredLecturas = lecturaFilter
    ? lecturas.filter((l) =>
        l.nombre.toLowerCase().includes(lecturaFilter.toLowerCase())
      )
    : lecturas;

  // Find matching ejercicio for the current enlace
  const matchedEjercicio = enlace.startsWith('/ejercicios/')
    ? ejercicios.find((ej) => ej.ruta === enlace)
    : undefined;

  const filteredEjercicios = ejercicioFilter
    ? ejercicios.filter((ej) =>
        ej.nombre.toLowerCase().includes(ejercicioFilter.toLowerCase())
      )
    : ejercicios;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const sesion = camposDeSesion();
    if (!sesion) return;
    const data: ActivityFormData = { tipo };

    if (usaArchivo) {
      // Con archivo no hay enlace: el propio adjunto es el destino del clic.
      data.titulo = titulo.trim();
      data.descripcion = descripcion.trim();
      data.enlace = '';
      data.externo = false;
      data.duracion = duracion.trim();
      data.fechaEntrega = fechaEntrega.trim();
      if (archivo) data.archivo = archivo;
      if (archivoQuitado && !archivo) data.quitarArchivo = true;
      onSave({ ...(mode === 'edit' ? data : limpiarVacios(data)), ...sesion });
      return;
    }

    // Cambiar de «archivo» a «enlace» en una presentación quita el adjunto.
    if (esPresentacion && archivoActual) data.quitarArchivo = true;

    if (mode === 'edit') {
      // En modo edición, enviar todos los campos para permitir limpiarlos
      data.titulo = titulo.trim();
      data.descripcion = descripcion.trim();
      data.enlace = enlace.trim();
      data.externo = enlace.trim() ? externo : false;
      data.duracion = duracion.trim();
      data.fechaEntrega = fechaEntrega.trim();
    } else {
      // En modo creación, solo enviar campos con contenido
      if (titulo.trim()) data.titulo = titulo.trim();
      if (descripcion.trim()) data.descripcion = descripcion.trim();
      if (enlace.trim()) {
        data.enlace = enlace.trim();
        data.externo = externo;
      }
      if (duracion.trim()) data.duracion = duracion.trim();
      if (fechaEntrega.trim()) data.fechaEntrega = fechaEntrega.trim();
    }

    onSave({ ...data, ...sesion });
  };

  return (
    <>
    <form className={styles.form} onSubmit={handleSubmit}>
      <div className={styles.field}>
        <label>Tipo de actividad *</label>
        <select value={tipo} onChange={(e) => setTipo(e.target.value as ActividadTipo)}>
          {TIPOS_FORMULARIO_CALENDARIO.map((t) => (
            <option key={t} value={t}>{formularioTipo(t)}</option>
          ))}
        </select>
      </div>

      <div className={styles.field}>
        <label>Título</label>
        <input
          type="text"
          value={titulo}
          onChange={(e) => setTitulo(e.target.value)}
          placeholder="Título de la actividad"
        />
      </div>

      <div className={styles.field}>
        <label>Descripción</label>
        <textarea
          value={descripcion}
          onChange={(e) => setDescripcion(e.target.value)}
          placeholder="Descripción (opcional)"
        />
      </div>

      {esPresentacion && (
        <div className={styles.field}>
          <label>¿De dónde sale la presentación?</label>
          <div className={styles.fuenteRow}>
            <label className={styles.radioOption}>
              <input
                type="radio"
                name="fuente-presentacion"
                checked={fuente === 'enlace'}
                onChange={() => setFuente('enlace')}
              />
              Enlace a una URL
            </label>
            <label className={styles.radioOption}>
              <input
                type="radio"
                name="fuente-presentacion"
                checked={fuente === 'archivo'}
                onChange={() => setFuente('archivo')}
              />
              Subir un archivo
            </label>
          </div>
        </div>
      )}

      {usaArchivo && (
        <div className={styles.field}>
          <label>Archivo</label>
          {archivoVigente && !archivo && (
            <div className={styles.archivoActual}>
              <span className="material-icons">attach_file</span>
              <span className={styles.archivoNombre}>{archivoVigente}</span>
              <button
                type="button"
                className={styles.archivoQuitar}
                onClick={() => setArchivoQuitado(true)}
              >
                Quitar
              </button>
            </div>
          )}
          <input
            type="file"
            onChange={(e) => elegirArchivo(e.target.files?.[0] ?? null)}
          />
          {archivo && (
            <span className={styles.archivoHint}>
              {archivo.name} · {formatearBytes(archivo.size)}
            </span>
          )}
          {archivoError && <span className={styles.archivoError}>{archivoError}</span>}
          <span className={styles.archivoHint}>
            Un <code>.html</code> autocontenido se abre en el navegador; cualquier otro
            formato (PDF, PPTX…) se descarga. Máximo 50 MB. Solo lo abren las personas
            del grupo.
          </span>
        </div>
      )}

      <div className={styles.field} hidden={usaArchivo}>
        <label htmlFor={enlaceId}>Enlace</label>
        <div className={styles.enlaceWrapper} ref={pickerRef}>
          <div className={styles.enlaceInputRow}>
            <input
              id={enlaceId}
              type="text"
              value={enlace}
              onChange={(e) => setEnlace(e.target.value)}
              placeholder="URL o ruta interna (/labs/lab1)"
              className={styles.enlaceInput}
            />
            <button
              type="button"
              className={styles.pickerBtn}
              onClick={loadPaginas}
              title="Seleccionar página"
              aria-label="Seleccionar página"
            >
              <span className="material-icons" aria-hidden="true">article</span>
            </button>
            <button
              type="button"
              className={styles.pickerBtn}
              onClick={loadDocumentos}
              title="Seleccionar documento"
              aria-label="Seleccionar documento"
            >
              <span className="material-icons" aria-hidden="true">description</span>
            </button>
            <button
              type="button"
              className={styles.pickerBtn}
              onClick={loadLecturas}
              title="Seleccionar lectura"
              aria-label="Seleccionar lectura"
            >
              <span className="material-icons" aria-hidden="true">menu_book</span>
            </button>
            <button
              type="button"
              className={styles.pickerBtn}
              onClick={loadEjercicios}
              title="Seleccionar ejercicio"
              aria-label="Seleccionar ejercicio"
            >
              <span className="material-icons" aria-hidden="true">edit</span>
            </button>
          </div>
          {wikis && (
            <button type="button" className={styles.wikiBtn} onClick={() => { closeAllPickers(); setEligiendoWiki(true); }}>
              <span className="material-icons" aria-hidden="true">menu_book</span>
              {slugWiki ? 'Cambiar página del wiki' : 'Elegir del wiki'}
            </button>
          )}
          <div role="status">
            {revisionWiki?.titulo && <p className={styles.wikiElegida}>{revisionWiki.titulo}</p>}
            {revisionWiki?.aviso && <p className={styles.wikiAviso}>{revisionWiki.aviso}</p>}
          </div>
          {matchedPagina && (
            <span className={styles.paginaBadge}>
              <span className="material-icons">article</span>
              {matchedPagina.titulo}
            </span>
          )}
          {matchedDocumento && (
            <span className={styles.documentoBadge}>
              <span className="material-icons">description</span>
              {matchedDocumento.nombre}
            </span>
          )}
          {matchedLectura && (
            <span className={styles.lecturaBadge}>
              <span className="material-icons">menu_book</span>
              {matchedLectura.nombre}
            </span>
          )}
          {matchedEjercicio && (
            <span className={styles.ejercicioBadge}>
              <span className="material-icons">edit</span>
              {matchedEjercicio.nombre}
            </span>
          )}
          {showPicker && (
            <div className={styles.pickerDropdown}>
              <input
                type="text"
                className={styles.pickerSearch}
                value={pickerFilter}
                onChange={(e) => setPickerFilter(e.target.value)}
                placeholder="Buscar página..."
                autoFocus
              />
              {/* Solo si pedimos acotar y el API no pudo: sin grupoId el API
                  responde filtrado:false sin que eso sea una anomalía. */}
              {grupoId && !paginasFiltradas && (
                <div className={styles.pickerNotice}>
                  Este grupo no tiene colecciones asignadas: se muestran todas las
                  páginas del sitio.
                </div>
              )}
              {filteredPaginas.length === 0 ? (
                <div className={styles.pickerEmpty}>
                  {paginas.length > 0
                    ? 'Sin resultados'
                    : paginasFiltradas
                      ? 'No hay páginas publicadas en las colecciones de este grupo'
                      : 'No hay páginas publicadas'}
                </div>
              ) : (
                <ul className={styles.pickerList}>
                  {filteredPaginas.map((p) => (
                    <li key={p.id}>
                      <button
                        type="button"
                        className={styles.pickerItem}
                        onClick={() => selectPagina(p)}
                      >
                        <span className="material-icons">article</span>
                        <span className={styles.pickerItemText}>
                          <strong>{p.titulo}</strong>
                          <code>/paginas/{p.slug}</code>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {showDocPicker && (
            <div className={styles.pickerDropdown} ref={docPickerRef}>
              <input
                type="text"
                className={styles.pickerSearch}
                value={docFilter}
                onChange={(e) => setDocFilter(e.target.value)}
                placeholder="Buscar documento..."
                autoFocus
              />
              {filteredDocs.length === 0 ? (
                <div className={styles.pickerEmpty}>
                  {documentos.length === 0 ? 'No hay documentos' : 'Sin resultados'}
                </div>
              ) : (
                <ul className={styles.pickerList}>
                  {filteredDocs.map((d) => (
                    <li key={d.nombre}>
                      <button
                        type="button"
                        className={styles.pickerItem}
                        onClick={() => selectDocumento(d)}
                      >
                        <span className="material-icons">description</span>
                        <span className={styles.pickerItemText}>
                          <strong>{d.nombre}</strong>
                          <code>{d.ruta}</code>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {showLecturaPicker && (
            <div className={styles.pickerDropdown} ref={lecturaPickerRef}>
              <input
                type="text"
                className={styles.pickerSearch}
                value={lecturaFilter}
                onChange={(e) => setLecturaFilter(e.target.value)}
                placeholder="Buscar lectura..."
                autoFocus
              />
              {filteredLecturas.length === 0 ? (
                <div className={styles.pickerEmpty}>
                  {lecturas.length === 0 ? 'No hay lecturas' : 'Sin resultados'}
                </div>
              ) : (
                <ul className={styles.pickerList}>
                  {filteredLecturas.map((l) => (
                    <li key={l.nombre}>
                      <button
                        type="button"
                        className={styles.pickerItem}
                        onClick={() => selectLectura(l)}
                      >
                        <span className="material-icons">menu_book</span>
                        <span className={styles.pickerItemText}>
                          <strong>{l.nombre}</strong>
                          <code>{l.ruta}</code>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {showEjercicioPicker && (
            <div className={styles.pickerDropdown} ref={ejercicioPickerRef}>
              <input
                type="text"
                className={styles.pickerSearch}
                value={ejercicioFilter}
                onChange={(e) => setEjercicioFilter(e.target.value)}
                placeholder="Buscar ejercicio..."
                autoFocus
              />
              {filteredEjercicios.length === 0 ? (
                <div className={styles.pickerEmpty}>
                  {ejercicios.length === 0 ? 'No hay ejercicios' : 'Sin resultados'}
                </div>
              ) : (
                <ul className={styles.pickerList}>
                  {filteredEjercicios.map((ej) => (
                    <li key={ej.nombre}>
                      <button
                        type="button"
                        className={styles.pickerItem}
                        onClick={() => selectEjercicio(ej)}
                      >
                        <span className="material-icons">edit</span>
                        <span className={styles.pickerItemText}>
                          <strong>{ej.nombre}</strong>
                          <code>{ej.ruta}</code>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </div>

      {enlace.trim() && !usaArchivo && (
        <div className={`${styles.field} ${styles.checkboxField}`}>
          <input
            type="checkbox"
            id="externo-check"
            checked={externo}
            onChange={(e) => setExterno(e.target.checked)}
          />
          <label htmlFor="externo-check">Enlace externo (abre en nueva pestaña)</label>
        </div>
      )}

      {!esPrevio && (
        <div className={styles.field}>
          <label>Hora en la sesión</label>
          <div className={styles.horas}>
            <input
              type="time"
              aria-label="Hora de inicio"
              value={horaInicio}
              onChange={(e) => setHoraInicio(e.target.value)}
            />
            <span aria-hidden="true">a</span>
            <input
              type="time"
              aria-label="Hora de fin"
              value={horaFin}
              onChange={(e) => setHoraFin(e.target.value)}
            />
            {(horaInicio || horaFin) && (
              <button type="button" className={styles.limpiarHora} onClick={() => { setHoraInicio(''); setHoraFin(''); setHoraError(null); }}>
                Quitar hora
              </button>
            )}
          </div>
          {horaError
            ? <span className={styles.error} role="alert">{horaError}</span>
            : <span className={styles.ayuda}>Opcional. Con hora, la actividad es su propio bloque en «Mi agenda»; sin ella, va en el horario de la clase.</span>}
        </div>
      )}

      {ofreceResponsables && (
        <div className={styles.field}>
          <label>Quién la da</label>
          <div className={styles.personas} role="group" aria-label="Quién da la actividad">
            <button
              type="button"
              className={`${styles.personaChip} ${responsables.length === 0 ? styles.personaChipActiva : ''}`}
              aria-pressed={responsables.length === 0}
              onClick={() => toggleResponsable(null)}
            >
              Todos
            </button>
            {staff.map((p) => (
              <button
                key={p.id}
                type="button"
                className={`${styles.personaChip} ${responsables.includes(p.id) ? styles.personaChipActiva : ''}`}
                aria-pressed={responsables.includes(p.id)}
                title={p.name}
                onClick={() => toggleResponsable(p.id)}
              >
                {nombreCorto(p.name)}
              </button>
            ))}
          </div>
          <span className={styles.ayuda}>«Todos» si la dan entre todos o no se ha decidido; si no, elige una o varias personas.</span>
        </div>
      )}

      <div className={styles.field}>
        <label>Duración</label>
        <input
          type="text"
          value={duracion}
          onChange={(e) => setDuracion(e.target.value)}
          placeholder="ej. 30 min, 1h 50min"
        />
      </div>

      <div className={styles.field}>
        <label>Fecha de entrega</label>
        <input
          type="text"
          value={fechaEntrega}
          onChange={(e) => setFechaEntrega(e.target.value)}
          placeholder="ej. Viernes 27 de marzo"
        />
      </div>

      <div className={styles.actions}>
        <DashButton variant="outline" onClick={onCancel} disabled={loading}>
          Cancelar
        </DashButton>
        <DashButton variant="primary" type="submit" disabled={loading}>
          {loading ? 'Guardando...' : (mode === 'edit' ? 'Guardar cambios' : 'Crear actividad')}
        </DashButton>
      </div>
    </form>
    {/* Fuera del <form>: Enter en su buscador no debe guardar la actividad. */}
    <ContenidoPicker
      isOpen={eligiendoWiki}
      onClose={() => setEligiendoWiki(false)}
      onSelect={elegirDelWiki}
      wikis={wikis}
      enlaceActual={enlace}
    />
    </>
  );
}
