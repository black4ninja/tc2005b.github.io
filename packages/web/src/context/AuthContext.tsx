import { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import type { ReactNode } from 'react';

interface AppUserData {
  id: string;
  email: string;
  name: string;
  userType: string;
  grupo: string;
  grupos: {
    id: string;
    name: string;
    urlAgendaEntrevistas?: string | null;
    /** Categoría desplegada; de ella sale el color en el selector. */
    categoria?: { id: string; nombre: string; color: string } | null;
    /**
     * ¿Rellenó el perfil de ESTE grupo? Solo para alumnos. Decide a dónde entra
     * al autenticarse; el estado en vivo lo lleva `perfilCompleto` de abajo, que
     * es el del grupo activo y lo refresca el menú.
     */
    perfilCompleto?: boolean;
  }[];
  /** Tema elegido: 'claro' | 'oscuro' | 'auto'. Le sigue entre dispositivos. */
  preferenciaTema?: string;
  attributes: Record<string, unknown>;
  lastLogin?: string;
  perfilCompleto?: boolean;
  /** true = la contraseña la puso el sistema; hay que exigirle una propia. */
  passwordAsignada?: boolean;
  /** Último grupo que tenía abierto; con qué grupo se le reabre el panel. */
  ultimoGrupoId?: string;
  /** Estudiante de prueba: el panel pinta la franja para volver a la sesión del profesor. */
  esPrueba?: boolean;
}

interface AuthContextType {
  user: AppUserData | null;
  sessionToken: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (sessionToken: string, user: AppUserData) => void;
  logout: () => Promise<void>;
  fetchMe: () => Promise<void>;
  updateUser: (patch: Partial<AppUserData>) => void;
  /** Cambia a la sesión del estudiante de prueba guardando la del profesor. */
  entrarComoPrueba: (sessionToken: string, user: AppUserData, volverA: string) => Promise<void>;
  /** Cierra la sesión de prueba y vuelve a la del profesor. Devuelve a dónde regresar. */
  salirDePrueba: () => Promise<string>;
}

const AuthContext = createContext<AuthContextType | null>(null);

const API_BASE = '/api';
const TOKEN_KEY = 'session_token';
/** La sesión del profesor mientras mira como estudiante de prueba. */
const TOKEN_STAFF_KEY = 'session_token_staff';
/** A dónde volver al salir de la vista de estudiante. */
const VOLVER_KEY = 'prueba_volver';

/** Lee de localStorage sin romper si está bloqueado (modo privado, etc.). */
function leer(clave: string): string | null {
  try {
    return localStorage.getItem(clave);
  } catch {
    return null;
  }
}

/** La sesión del profesor guardada mientras mira como estudiante de prueba. */
export function tokenDelProfesor(): string | null {
  return leer(TOKEN_STAFF_KEY);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AppUserData | null>(null);
  const [sessionToken, setSessionToken] = useState<string | null>(
    () => localStorage.getItem(TOKEN_KEY),
  );
  const [isLoading, setIsLoading] = useState(!!localStorage.getItem(TOKEN_KEY));

  const login = useCallback((token: string, userData: AppUserData) => {
    // Un inicio de sesión normal descarta cualquier sesión de profesor guardada
    // de una vista de estudiante anterior. La de prueba se marca después.
    if (!userData.esPrueba) {
      localStorage.removeItem(TOKEN_STAFF_KEY);
      localStorage.removeItem(VOLVER_KEY);
    }
    localStorage.setItem(TOKEN_KEY, token);
    setSessionToken(token);
    setUser(userData);
  }, []);

  const logout = useCallback(async () => {
    // «Cerrar sesión» cierra TODO, también la del profesor guardada mientras
    // mira como estudiante: en una computadora compartida no puede quedar
    // abierta. Para volver a la suya está «Salir de la vista».
    const tokens = [localStorage.getItem(TOKEN_KEY), leer(TOKEN_STAFF_KEY)].filter((t): t is string => !!t);
    for (const token of tokens) {
      try {
        await fetch(`${API_BASE}/auth/logout`, {
          method: 'POST',
          headers: { 'x-session-token': token },
          credentials: 'include',
        });
      } catch {
        // Ignore errors on logout
      }
    }
    localStorage.removeItem(TOKEN_STAFF_KEY);
    localStorage.removeItem(VOLVER_KEY);
    localStorage.removeItem(TOKEN_KEY);
    setSessionToken(null);
    setUser(null);
  }, []);

  const updateUser = useCallback((patch: Partial<AppUserData>) => {
    setUser((prev) => prev ? { ...prev, ...patch } : prev);
  }, []);

  const fetchMe = useCallback(async () => {
    const token = localStorage.getItem(TOKEN_KEY);
    if (!token) {
      setIsLoading(false);
      return;
    }

    try {
      const res = await fetch(`${API_BASE}/auth/me`, {
        headers: { 'x-session-token': token },
        credentials: 'include',
      });

      if (!res.ok) {
        // Si caducó la sesión de prueba, se vuelve a la del profesor en vez de
        // dejarlo fuera del panel.
        const staff = leer(TOKEN_STAFF_KEY);
        localStorage.removeItem(TOKEN_STAFF_KEY);
        if (staff && staff !== token) {
          localStorage.setItem(TOKEN_KEY, staff);
          setSessionToken(staff);
          await fetchMeRef.current();
          return;
        }
        localStorage.removeItem(TOKEN_KEY);
        setSessionToken(null);
        setUser(null);
        return;
      }

      const data = await res.json();
      setUser(data.user);
    } catch {
      localStorage.removeItem(TOKEN_KEY);
      setSessionToken(null);
      setUser(null);
    } finally {
      setIsLoading(false);
    }
  }, []);

  const fetchMeRef = useRef(fetchMe);
  fetchMeRef.current = fetchMe;

  const entrarComoPrueba = useCallback(async (token: string, userData: AppUserData, volverA: string) => {
    const actual = localStorage.getItem(TOKEN_KEY);
    // Solo se guarda la del profesor la primera vez: entrar dos veces seguidas
    // no debe pisarla con la de prueba.
    if (actual && !leer(TOKEN_STAFF_KEY)) localStorage.setItem(TOKEN_STAFF_KEY, actual);
    localStorage.setItem(VOLVER_KEY, volverA);
    login(token, userData);
    // `/auth/me` deja la cookie con la sesión de prueba: el visor del wiki la usa.
    await fetchMeRef.current();
  }, [login]);

  const salirDePrueba = useCallback(async () => {
    const prueba = localStorage.getItem(TOKEN_KEY);
    const staff = leer(TOKEN_STAFF_KEY);
    const volverA = leer(VOLVER_KEY) ?? '/admin';
    if (prueba) {
      try {
        await fetch(`${API_BASE}/auth/logout`, {
          method: 'POST',
          headers: { 'x-session-token': prueba },
          credentials: 'include',
        });
      } catch {
        // Si falla, la sesión de prueba caduca sola en unas horas.
      }
    }
    localStorage.removeItem(TOKEN_STAFF_KEY);
    localStorage.removeItem(VOLVER_KEY);
    if (staff) {
      localStorage.setItem(TOKEN_KEY, staff);
      setSessionToken(staff);
      await fetchMeRef.current();
    } else {
      localStorage.removeItem(TOKEN_KEY);
      setSessionToken(null);
      setUser(null);
    }
    return volverA;
  }, []);

  useEffect(() => {
    if (sessionToken) {
      fetchMe();
    } else {
      setIsLoading(false);
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        sessionToken,
        isAuthenticated: !!user && !!sessionToken,
        isLoading,
        login,
        logout,
        fetchMe,
        updateUser,
        entrarComoPrueba,
        salirDePrueba,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextType {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
