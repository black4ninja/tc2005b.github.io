import { useState, useEffect, useMemo } from 'react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
} from 'recharts';
import { calcCalificacion, type PeriodoConfig } from '@tc2005b/evaluacion';
import { useAuth } from '../../../../context/AuthContext';
import { useGrupoActivo } from '../../../../context/GrupoActivoContext';
import AlumnoSinGrupo from './AlumnoSinGrupo';
import styles from './AlumnoDashboard.module.css';
import { CONTRASENAS_NO_COINCIDEN, errorDeNuevaContrasena } from '../../../../utils/contrasena';

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

interface ActividadAlumnoData {
  id: string;
  actividadGrupoId: string;
  nombre: string;
  tipo: string;
  aprendizajePlaneado: number;
  semanaPlaneada: number;
  aprendizajeGanado: number;
  semanaCompletada: number;
  observaciones: string;
  orden: number;
}

interface CompetenciaAlumnoData {
  competenciaId: string;
  [key: string]: unknown;
}

interface ChartPoint {
  semana: string;
  planeado: number;
  ganado: number;
}

interface PerfilData {
  experiencia: string;
  expectativas: string;
  compromiso: string;
  repositorioIndividual: string;
  situacionesEspeciales: string;
}

const PERFIL_EMPTY: PerfilData = {
  experiencia: '',
  expectativas: '',
  compromiso: '',
  repositorioIndividual: '',
  situacionesEspeciales: '',
};

const API_BASE = '/api';

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

function buildChartData(actividades: ActividadAlumnoData[]): ChartPoint[] {
  if (actividades.length === 0) return [];

  const maxSemana = Math.max(
    ...actividades.map((a) => a.semanaPlaneada),
    ...actividades.filter((a) => a.semanaCompletada > 0).map((a) => a.semanaCompletada),
  );

  const planeadoBySemana: Record<number, number> = {};
  const ganadoBySemana: Record<number, number> = {};

  for (const act of actividades) {
    planeadoBySemana[act.semanaPlaneada] =
      (planeadoBySemana[act.semanaPlaneada] ?? 0) + act.aprendizajePlaneado;
    if (act.semanaCompletada > 0) {
      ganadoBySemana[act.semanaCompletada] =
        (ganadoBySemana[act.semanaCompletada] ?? 0) + act.aprendizajeGanado;
    }
  }

  const data: ChartPoint[] = [];
  let cumPlaneado = 0;
  let cumGanado = 0;

  for (let s = 1; s <= maxSemana; s++) {
    cumPlaneado += planeadoBySemana[s] ?? 0;
    cumGanado += ganadoBySemana[s] ?? 0;
    data.push({
      semana: `Sem ${s}`,
      planeado: Math.round(cumPlaneado * 100) / 100,
      ganado: Math.round(cumGanado * 100) / 100,
    });
  }

  return data;
}

/* ------------------------------------------------------------------ */
/*  Validation                                                         */
/* ------------------------------------------------------------------ */

/**
 * Mismas reglas que `validarPerfil` de la API (`models/campos-perfil.ts`), que es
 * quien manda; esto solo evita el viaje de ida y vuelta. Los campos que el grupo
 * no pide se saltan: ni se enseñan ni se exigen.
 */
function validatePerfil(draft: PerfilData, apagados: string[]): Record<string, string> {
  const errors: Record<string, string> = {};
  const pide = (campo: string) => !apagados.includes(campo);

  if (pide('experiencia') && draft.experiencia.trim().length < 10) {
    errors.experiencia = 'Debe tener al menos 10 caracteres';
  }
  if (pide('expectativas') && draft.expectativas.trim().length < 10) {
    errors.expectativas = 'Debe tener al menos 10 caracteres';
  }
  if (pide('compromiso') && draft.compromiso.trim().length < 10) {
    errors.compromiso = 'Debe tener al menos 10 caracteres';
  }
  if (pide('repositorioIndividual')) {
    if (!draft.repositorioIndividual.trim().includes('github.com')) {
      errors.repositorioIndividual = 'Debe ser una URL válida de GitHub (github.com)';
    } else {
      try {
        new URL(draft.repositorioIndividual.trim());
      } catch {
        errors.repositorioIndividual = 'Debe ser una URL válida';
      }
    }
  }
  if (pide('situacionesEspeciales') && draft.situacionesEspeciales.trim().length < 5) {
    errors.situacionesEspeciales = 'Debe tener al menos 5 caracteres';
  }

  return errors;
}

/* ------------------------------------------------------------------ */
/*  Component                                                          */
/* ------------------------------------------------------------------ */

/**
 * Sin grupo activo no hay calendario, malla ni perfil que enseñar: solo las
 * wikis abiertas por permiso individual y la contraseña. Va en un componente
 * aparte para no tener que vigilar el «sin grupo» en cada efecto de este.
 */
export default function AlumnoDashboard() {
  const { user } = useAuth();
  if (user && (user.grupos?.length ?? 0) === 0) return <AlumnoSinGrupo />;
  return <AlumnoDashboardDeGrupo />;
}

function AlumnoDashboardDeGrupo() {
  const { user, sessionToken, updateUser } = useAuth();
  // El grupo ACTIVO, no el primero de la lista: con varios grupos, el panel
  // enseñaba el perfil y las calificaciones del primero aunque el menú tuviera
  // otro seleccionado.
  const { grupoActivoId } = useGrupoActivo();
  const grupoId = grupoActivoId || undefined;

  const [periodos, setPeriodos] = useState<PeriodoConfig[]>([]);
  const [actividades, setActividades] = useState<ActividadAlumnoData[]>([]);
  const [competencias, setCompetencias] = useState<CompetenciaAlumnoData[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [perfil, setPerfil] = useState<PerfilData>(PERFIL_EMPTY);
  const [perfilDraft, setPerfilDraft] = useState<PerfilData>(PERFIL_EMPTY);
  const [editingProfile, setEditingProfile] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [perfilCompleto, setPerfilCompleto] = useState(false);
  // Campos que ESTE grupo no pide; los manda el servidor con el perfil.
  const [camposApagados, setCamposApagados] = useState<string[]>([]);
  // La marca vive en el USUARIO, no en el vínculo al grupo.
  const passwordAsignada = user?.passwordAsignada === true;
  // ¿Su grupo usa la malla de evaluación? Mientras no responda el servidor se
  // asume que sí, para no parpadear escondiendo la tarjeta.
  // Sin malla en el grupo no se enseña la calificación acumulada: un 0.0 sobre
  // 100 en un curso que no la usa solo confunde. La señal es el 404 de la propia
  // carga de la malla, así no hace falta una petición extra para preguntarlo.
  const [usaMalla, setUsaMalla] = useState(true);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saveError, setSaveError] = useState('');

  // Password fields
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState('');

  const authHeaders: Record<string, string> = {
    'x-session-token': sessionToken ?? '',
  };

  useEffect(() => {
    if (!grupoId) {
      setLoading(false);
      return;
    }

    let cancelled = false;

    async function fetchData() {
      try {
        setLoading(true);
        setError('');

        const [mallaRes, planRes] = await Promise.all([
          fetch(`${API_BASE}/alumno/grupos/${grupoId}/malla`, { headers: authHeaders }),
          fetch(`${API_BASE}/alumno/grupos/${grupoId}/plan-evaluacion`, { headers: authHeaders }),
        ]);

        // 404 = el grupo no usa la malla (módulo "Actividades y malla" apagado).
        // No es un error que enseñarle al alumno: simplemente no hay malla, y
        // la tarjeta de calificación tampoco se pinta.
        const sinMalla = mallaRes.status === 404 && planRes.status === 404;
        if (!cancelled) setUsaMalla(!sinMalla);
        if (!sinMalla) {
          if (!mallaRes.ok) throw new Error('Error al cargar malla');
          if (!planRes.ok) throw new Error('Error al cargar plan de evaluación');

          const [mallaJson, planJson] = await Promise.all([mallaRes.json(), planRes.json()]);

          if (cancelled) return;

          setActividades(mallaJson.actividades ?? []);
          if (planJson.plan?.periodos) {
            setPeriodos(planJson.plan.periodos);
          }
        } else if (!cancelled) {
          setActividades([]);
          setPeriodos([]);
        }

        // Fetch competencias and perfil (both optional)
        try {
          const [compRes, perfilRes] = await Promise.all([
            fetch(`${API_BASE}/alumno/grupos/${grupoId}/competencias`, { headers: authHeaders }),
            fetch(`${API_BASE}/alumno/grupos/${grupoId}/perfil`, { headers: authHeaders }),
          ]);
          if (compRes.ok) {
            const compJson = await compRes.json();
            if (!cancelled) setCompetencias(compJson.competencias ?? []);
          }
          if (perfilRes.ok) {
            const perfilJson = await perfilRes.json();
            if (!cancelled) {
              const p = { ...PERFIL_EMPTY, ...perfilJson.perfil };
              setPerfil(p);
              setPerfilDraft(p);
              setCamposApagados(perfilJson.perfil?.camposDeshabilitados ?? []);
              const isComplete = perfilJson.perfil?.perfilCompleto ?? false;
              setPerfilCompleto(isComplete);
              updateUser({ perfilCompleto: isComplete });
              if (!isComplete) {
                setEditingProfile(true);
              }
            }
          }
        } catch {
          // Competencias and perfil are optional
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Error desconocido');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    fetchData();
    return () => { cancelled = true; };
  }, [grupoId]);

  /* ---------- Computed ---------- */

  const { periodos: periodoScores, calificacionActual } = useMemo(
    () => calcCalificacion(periodos, actividades, competencias),
    [periodos, actividades, competencias],
  );

  const chartData = useMemo(() => buildChartData(actividades), [actividades]);

  async function handleSavePerfil() {
    if (!grupoId) return;

    // Frontend validation
    const errors = validatePerfil(perfilDraft, camposApagados);

    // Password validation (only if user entered something)
    let hasPassword = false;
    if (newPassword || confirmPassword) {
      hasPassword = true;
      const error = errorDeNuevaContrasena(newPassword, confirmPassword);
      if (error) errors[error === CONTRASENAS_NO_COINCIDEN ? 'confirmPassword' : 'newPassword'] = error;
    }

    // Se exige solo a quien nunca ha elegido la suya (la que tiene se la dio el
    // sistema). Antes se miraba `perfilCompleto`, que es POR GRUPO: al alumno con
    // contraseña propia que entra a un grupo nuevo se le pedía cambiarla otra vez.
    if (passwordAsignada && !hasPassword) {
      errors.newPassword = 'Debes establecer tu propia contraseña';
    }

    setFieldErrors(errors);
    setPasswordError('');
    setSaveError('');

    if (Object.keys(errors).length > 0) return;

    setSavingProfile(true);
    try {
      // Change password first if provided
      if (hasPassword) {
        const pwRes = await fetch(`${API_BASE}/alumno/grupos/${grupoId}/cambiar-password`, {
          method: 'PUT',
          headers: { ...authHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({ newPassword, confirmPassword }),
        });
        if (!pwRes.ok) {
          const pwJson = await pwRes.json();
          setPasswordError(pwJson.message || 'Error al cambiar contraseña');
          setSavingProfile(false);
          return;
        }
      }

      // Save profile
      const res = await fetch(`${API_BASE}/alumno/grupos/${grupoId}/perfil`, {
        method: 'PUT',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify(perfilDraft),
      });

      if (res.ok) {
        const json = await res.json();
        const p = { ...PERFIL_EMPTY, ...json.perfil };
        setPerfil(p);
        setPerfilDraft(p);
        setEditingProfile(false);
        setPerfilCompleto(true);
        updateUser({ perfilCompleto: true, ...(hasPassword ? { passwordAsignada: false } : {}) });
        setNewPassword('');
        setConfirmPassword('');
        setFieldErrors({});
      } else {
        const json = await res.json();
        if (json.errors) {
          setFieldErrors(json.errors);
        } else {
          setSaveError(json.message || 'Error al guardar perfil');
        }
      }
    } catch {
      setSaveError('Error de conexión al guardar');
    } finally {
      setSavingProfile(false);
    }
  }

  /* ---------- Render ---------- */

  if (loading) {
    return (
      <div className={styles.page}>
        <h1 className={styles.heading}>Mi Dashboard</h1>
        <p>Cargando...</p>
      </div>
    );
  }

  // Lo que el grupo no pide no se pinta: ver `camposApagados`.
  const profileFields = ([
    { key: 'experiencia' as const, label: 'Experiencia (disciplinar y extracurricular)' },
    { key: 'expectativas' as const, label: 'Expectativas' },
    { key: 'compromiso' as const, label: 'Compromiso' },
    { key: 'repositorioIndividual' as const, label: 'Repositorio individual' },
    {
      key: 'situacionesEspeciales' as const,
      label: 'Situaciones/condiciones especiales o algo que debamos saber para apoyarte mejor',
    },
  ] as const).filter((c) => !camposApagados.includes(c.key));

  return (
    <div className={styles.page}>
      <h1 className={styles.heading}>Mi Dashboard</h1>

      {error && <div className={styles.error}>{error}</div>}

      {!perfilCompleto && (
        <div className={styles.profileBanner}>
          <span className="material-icons">info</span>
          Completa tu perfil y establece tu contraseña para acceder a las opciones bloqueadas del sidebar
        </div>
      )}

      {/* Stats cards */}
      <div className={styles.statsRow}>
        {periodoScores.map((ps) => (
          <div key={ps.nombre} className={styles.statCard}>
            <span className={`material-icons ${styles.statIcon}`} style={{ color: '#5d87ff' }}>
              assignment
            </span>
            <div className={styles.statContent}>
              <span className={styles.statTitle}>{ps.nombre}</span>
              <span className={styles.statValue}>
                {ps.totalGanado.toFixed(1)} / {ps.totalPlaneado.toFixed(1)} pts
              </span>
              <span className={styles.statSub}>
                {ps.totalPlaneado > 0
                  ? `${((ps.totalGanado / ps.totalPlaneado) * 100).toFixed(0)}% completado`
                  : 'Sin actividades'}
              </span>
            </div>
          </div>
        ))}

        {/* Sin malla no hay calificación que enseñar: un 0.0 sobre 100 en un
            curso que no la usa solo confunde. */}
        {usaMalla && (
          <div className={styles.statCard}>
            <span className={`material-icons ${styles.statIcon}`} style={{ color: '#13deb9' }}>
              emoji_events
            </span>
            <div className={styles.statContent}>
              <span className={styles.statTitle}>Calificación Acumulada</span>
              <span className={styles.statValue}>{calificacionActual.toFixed(1)}</span>
              <span className={styles.statSub}>sobre 100</span>
            </div>
          </div>
        )}
      </div>

      {/* Chart + Profile row */}
      <div className={styles.chartRow}>
        {chartData.length > 0 && (
          <div className={styles.chartCard}>
            <h3 className={styles.chartTitle}>Aprendizaje Planeado vs Ganado</h3>
            <ResponsiveContainer width="100%" height={300}>
              <AreaChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="semana" />
                <YAxis />
                <Tooltip />
                <Legend />
                <Area
                  type="monotone"
                  dataKey="planeado"
                  name="Plan de aprendizaje"
                  stroke="#5d87ff"
                  fill="#5d87ff"
                  fillOpacity={0.2}
                  dot={{ r: 4, strokeWidth: 2 }}
                />
                <Area
                  type="monotone"
                  dataKey="ganado"
                  name="Aprendizaje real"
                  stroke="#13deb9"
                  fill="#13deb9"
                  fillOpacity={0.2}
                  dot={{ r: 4, strokeWidth: 2 }}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}

        <div className={styles.profileCard}>
          <h3 className={styles.chartTitle}>Mi Perfil</h3>

          {saveError && <div className={styles.fieldError}>{saveError}</div>}

          {profileFields.map(({ key, label }) => (
            <div key={key} className={styles.profileField}>
              <span className={styles.profileLabel}>{label}</span>
              {editingProfile ? (
                <>
                  {key === 'repositorioIndividual' ? (
                    <input
                      className={`${styles.profileInput} ${fieldErrors[key] ? styles.inputError : ''}`}
                      type="url"
                      value={perfilDraft[key]}
                      onChange={(e) => setPerfilDraft({ ...perfilDraft, [key]: e.target.value })}
                      placeholder="https://github.com/..."
                    />
                  ) : (
                    <textarea
                      className={`${styles.profileTextarea} ${fieldErrors[key] ? styles.inputError : ''}`}
                      value={perfilDraft[key]}
                      onChange={(e) => setPerfilDraft({ ...perfilDraft, [key]: e.target.value })}
                      rows={2}
                    />
                  )}
                  {fieldErrors[key] && (
                    <span className={styles.fieldError}>{fieldErrors[key]}</span>
                  )}
                  {key === 'repositorioIndividual' && (
                    <span className={styles.repoWarning}>
                      Verifica que el repositorio sea público y visible para los profesores. Si al momento de evaluar no es visible, se asignará un 0 de calificación aunque se hayan realizado las actividades.
                    </span>
                  )}
                </>
              ) : (
                key === 'repositorioIndividual' && perfil[key] ? (
                  <a href={perfil[key]} target="_blank" rel="noopener noreferrer" className={styles.profileLink}>
                    {perfil[key]}
                  </a>
                ) : perfil[key] ? (
                  <span className={styles.profileValue}>{perfil[key]}</span>
                ) : (
                  <span className={styles.profileEmpty}>Sin información</span>
                )
              )}
            </div>
          ))}

          {/* Password section */}
          {editingProfile && (
            <div className={styles.passwordSection}>
              <h4 className={styles.passwordTitle}>
                {passwordAsignada ? 'Establece tu contraseña' : 'Cambiar contraseña (opcional)'}
              </h4>
              <p className={styles.passwordHint}>
                {passwordAsignada
                  ? 'La que usaste para entrar te la asignamos nosotros y la conocen otras personas. Elige una propia para continuar.'
                  : 'Ya tienes una contraseña tuya. Puedes cambiarla si quieres, pero no hace falta: deja estos campos vacíos para conservarla.'}
              </p>
              <div className={styles.profileField}>
                <span className={styles.profileLabel}>Nueva contraseña</span>
                <input
                  className={`${styles.profileInput} ${fieldErrors.newPassword ? styles.inputError : ''}`}
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Mínimo 8 caracteres"
                />
                {fieldErrors.newPassword && (
                  <span className={styles.fieldError}>{fieldErrors.newPassword}</span>
                )}
              </div>
              <div className={styles.profileField}>
                <span className={styles.profileLabel}>Confirmar contraseña</span>
                <input
                  className={`${styles.profileInput} ${fieldErrors.confirmPassword ? styles.inputError : ''}`}
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Repite la contraseña"
                />
                {fieldErrors.confirmPassword && (
                  <span className={styles.fieldError}>{fieldErrors.confirmPassword}</span>
                )}
              </div>
              {passwordError && (
                <span className={styles.fieldError}>{passwordError}</span>
              )}
            </div>
          )}

          <div className={styles.profileActions}>
            {editingProfile ? (
              <>
                <button className={styles.btnSave} onClick={handleSavePerfil} disabled={savingProfile}>
                  {savingProfile ? 'Guardando...' : 'Guardar'}
                </button>
                {perfilCompleto && (
                  <button
                    className={styles.btnCancel}
                    onClick={() => {
                      setPerfilDraft(perfil);
                      setEditingProfile(false);
                      setFieldErrors({});
                      setNewPassword('');
                      setConfirmPassword('');
                      setPasswordError('');
                      setSaveError('');
                    }}
                    disabled={savingProfile}
                  >
                    Cancelar
                  </button>
                )}
              </>
            ) : (
              <button className={styles.btnEdit} onClick={() => setEditingProfile(true)}>
                Editar
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
