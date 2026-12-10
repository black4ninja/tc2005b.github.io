import { Outlet, Navigate, useLocation } from 'react-router';
import Sidebar from '../../organisms/Sidebar/Sidebar';
import DashboardHeader from '../../organisms/DashboardHeader/DashboardHeader';
import { useSidebarCollapse } from '../../../../hooks/useSidebarCollapse';
import { useAuth } from '../../../../context/AuthContext';
import { ColeccionArbolProvider } from '../../../../context/ColeccionArbolContext';
import { DiagramasNavProvider } from '../../../../context/DiagramasNavContext';
import { EjerciciosNavProvider } from '../../../../context/EjerciciosNavContext';
import { AgendaSidebarProvider } from '../../../../context/AgendaSidebarContext';
import styles from './DashboardLayout.module.css';
import type { DashboardRole } from '../../../../types/dashboard';
import ErrorBoundary from '../../../common/ErrorBoundary/ErrorBoundary';
import FranjaPrueba from '../../organisms/FranjaPrueba/FranjaPrueba';

interface DashboardLayoutProps {
  role: DashboardRole;
}

export default function DashboardLayout({ role }: DashboardLayoutProps) {
  const { isLoading, isAuthenticated, user } = useAuth();
  const { collapsed, mobileOpen, toggle, closeMobile } = useSidebarCollapse();
  const { pathname } = useLocation();

  if (isLoading) {
    return <div className={styles.loading}>Cargando...</div>;
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  // El profesor vive en el árbol de rutas admin (mismas pantallas de grupo), pero
  // su rol EFECTIVO es 'profesor': el sidebar/header le muestran solo su grupo, no
  // el panel global. App.tsx sigue pasando role="admin"; aquí se especializa.
  const effectiveRole: DashboardRole =
    role === 'admin' && user?.userType === 'profesor' ? 'profesor' : role;

  return (
    // El provider envuelve Sidebar y Outlet: el árbol de la colección abierta lo
    // pinta el sidebar y lo muta la página, así que ambos comparten una fuente.
    <ColeccionArbolProvider>
      {/* Ídem para Diagramas: el árbol lo pinta el sidebar, el avance el topbar
          y el listado la página. Con tres consultas independientes, resolver un
          ejercicio actualizaría una y dejaría las otras dos mintiendo. */}
      <DiagramasNavProvider>
        {/* Y para Ejercicios, por lo mismo. */}
        <EjerciciosNavProvider>
          {/* «Mi agenda» pinta sus calendarios dentro del sidebar. */}
          <AgendaSidebarProvider collapsed={collapsed} mobileOpen={mobileOpen} toggleSidebar={toggle}>
          <div className={styles.layout}>
            <Sidebar role={effectiveRole} collapsed={collapsed} mobileOpen={mobileOpen} onCloseMobile={closeMobile} />
            <DashboardHeader role={effectiveRole} collapsed={collapsed} onToggleSidebar={toggle} />
            <main
              className={styles.content}
              style={{
                marginLeft: collapsed ? 'var(--sidebar-width-collapsed)' : 'var(--sidebar-width)',
                // Que la franja de la vista de prueba no tape el final de la página.
                ...(user?.esPrueba ? { paddingBottom: 96 } : {}),
              }}
            >
              {/* Por dentro del layout, para conservar menú y cabecera: desde
                  una sección rota se puede ir a otra sin recargar. */}
              <ErrorBoundary resetKey={pathname} ambito="esta sección">
                <Outlet />
              </ErrorBoundary>
            </main>
            <FranjaPrueba collapsed={collapsed} />
          </div>
          </AgendaSidebarProvider>
        </EjerciciosNavProvider>
      </DiagramasNavProvider>
    </ColeccionArbolProvider>
  );
}
