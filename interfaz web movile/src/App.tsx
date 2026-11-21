import { useEffect, useRef, useState } from 'react'
import { Capacitor } from '@capacitor/core'
import { App as CapacitorApp } from '@capacitor/app'
import { useStore } from './store'
import Header from './components/Header'
import NotificationToasts from './components/NotificationToasts'
import SosAlert from './components/SosAlert'
import EmergencyBanner from './components/EmergencyBanner'
import EmergencySosButton from './components/EmergencySosButton'
import PermissionGate from './components/PermissionGate'
import UpdateNotice from './components/UpdateNotice'
import OfflineBanner from './components/OfflineBanner'
import { installSosEmitter } from './services/bleTransport'
import { installNodeSos, startNodeSync } from './services/nodeSos'
import { checkUpdateStatus, installedVersion } from './services/appUpdate'
import { autoJoinSismico, startSismicoWatch } from './services/wifiNetwork'
import { SosBeacon } from './services/sosNative'
import MapPage from './pages/MapPage'
import SaverToggle from './components/SaverToggle'
import EmergencyBadge from './components/EmergencyBadge'
import OfrecimientosPage from './pages/OfrecimientosPage'
import MascotasPage from './pages/MascotasPage'
import DanosPage from './pages/DanosPage'
import PuntosApoyoPage from './pages/PuntosApoyoPage'
import EventosPage from './pages/EventosPage'
import DashboardPage from './pages/DashboardPage'
import AyudaPage from './pages/AyudaPage'
import BuscadorPage from './pages/BuscadorPage'
import TerminosPage from './pages/TerminosPage'
import { EVENTO_IR } from './navegar'
import { BarChart3Icon, CalendarIcon, CircleHelpIcon, ClipboardListIcon, FileTextIcon, HandHeartIcon, HouseIcon, MapIcon, MenuIcon, RadarIcon, StoreIcon, XIcon } from 'lucide-react'
import logo from '../assets/logo-sismico.webp'

const MAP_PAGES = new Set(['mapa'])

// Bottom tabs shown on mobile
const BOTTOM_TABS = [
  { id: 'mapa',          icon: MapIcon,       label: 'Mapa' },
  { id: 'ofrecimientos', icon: HandHeartIcon, label: 'Ofrece' },
  { id: 'danos',         icon: HouseIcon,     label: 'Daños' },
  { id: '__more__',      icon: MenuIcon,      label: 'Más' },
]

const ALL_NAV = [
  { id: 'mapa',          icon: MapIcon,           label: 'Mapa' },
  { id: 'reportes',      icon: ClipboardListIcon, label: 'Reportes' },
  { id: 'buscador',      icon: RadarIcon,         label: 'Modo buscador' },
  { id: 'puntos',        icon: StoreIcon,         label: 'Puntos de apoyo' },
  { id: 'eventos',       icon: CalendarIcon,      label: 'Eventos' },
  { id: 'ofrecimientos', icon: HandHeartIcon,     label: 'Ofrecimientos' },
  { id: 'danos',         icon: HouseIcon,         label: 'Daños (Manizales)' },
  { id: 'dashboard',     icon: BarChart3Icon,     label: 'Impacto' },
  { id: 'ayuda',         icon: CircleHelpIcon,    label: 'Cómo usar' },
  { id: 'terminos',      icon: FileTextIcon,      label: 'Términos y datos' },
]

export default function App() {
  const [page, setPage] = useState('mapa')
  const [drawerOpen, setDrawerOpen] = useState(false)
  // Contador: cada vez que se navega al tab de Reportes, MapPage abre el popup.
  const [reportesTick, setReportesTick] = useState(0)
  // Igual para «Necesito ayuda» (lo pide Sísmico ante una emergencia).
  const [ayudaTick, setAyudaTick] = useState(0)
  // Punto al que debe volar el mapa cuando se pulsa «Ver en el mapa» en la alerta de cercanía.
  const [focoSos, setFocoSos] = useState<{ lat: number; lng: number; tick: number } | null>(null)
  const store = useStore()
  const isMapPage = MAP_PAGES.has(page)

  // Versión instalada + comprobación manual de actualización (menú «Más»).
  const [appVersion, setAppVersion] = useState<string | null>(null)
  const [checkingUpdate, setCheckingUpdate] = useState(false)
  const [updateMsg, setUpdateMsg] = useState<string | null>(null)

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return
    void installedVersion().then(v => { if (v) setAppVersion(`${v.versionName} (${v.versionCode})`) })
  }, [])

  const onCheckUpdate = async () => {
    setCheckingUpdate(true)
    setUpdateMsg(null)
    try {
      const status = await checkUpdateStatus()
      if (status.state === 'available') {
        // El diálogo escucha este evento y se muestra aunque se hubiera pospuesto.
        window.dispatchEvent(new Event('monitor:check-update'))
        setDrawerOpen(false)
        return
      }
      // Los otros tres casos se explican en el propio menú; «al día» y «no se pudo
      // comprobar» son cosas distintas y no deben mostrar el mismo mensaje.
      const messages = {
        current: `Tu app está actualizada (versión ${status.state === 'current' ? status.installed : ''}).`,
        unreachable: 'No se pudo comprobar si hay una versión nueva. Revisa tu conexión e inténtalo de nuevo.',
        unsupported: 'La búsqueda de actualizaciones solo funciona en la app de Android.',
      } as const
      setUpdateMsg(messages[status.state])
      window.setTimeout(() => setUpdateMsg(null), 6000)
    } finally {
      setCheckingUpdate(false)
    }
  }

  // Emisor SOS + gesto de triple apagado de pantalla (no pide permiso de escaneo).
  useEffect(() => {
    void installSosEmitter()
  }, [])

  // Nodo de emergencia: canal WiFi para emitir/recibir SOS y cartero que sube
  // la cola del nodo al backend cuando hay internet.
  useEffect(() => {
    installNodeSos()
    startNodeSync()
  }, [])

  // Red local de emergencia: al volver a primer plano reintenta la unión al
  // nodo "sismico" (si ya está unido, la comprobación es instantánea).
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return
    const cleanups: Array<() => void> = []

    CapacitorApp.addListener('resume', () => {
      void autoJoinSismico()
      // La app está visible: el servicio nativo no debe duplicar la notificación.
      void SosBeacon.setSeekForeground({ foreground: true }).catch(() => {})
    }).then(handle => { cleanups.push(() => handle.remove()) })

    // Vigilancia del nodo mientras la app esté abierta: si aparece la red
    // «sismico» y no estamos en ella, se intenta la unión automáticamente.
    startSismicoWatch()

    CapacitorApp.addListener('pause', () => {
      void SosBeacon.setSeekForeground({ foreground: false }).catch(() => {})
    }).then(handle => { cleanups.push(() => handle.remove()) })

    return () => cleanups.forEach((c) => c())
  }, [])

  // Botón "atrás" de Android: cierra el menú, vuelve al mapa o minimiza la app.
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return
    let remove: (() => void) | undefined
    CapacitorApp.addListener('backButton', ({ canGoBack }) => {
      if (drawerOpen) {
        setDrawerOpen(false)
        return
      }
      if (page !== 'mapa') {
        setPage('mapa')
        window.scrollTo(0, 0)
        return
      }
      if (canGoBack) window.history.back()
      else CapacitorApp.minimizeApp()
    }).then(handle => { remove = () => handle.remove() })
    return () => remove?.()
  }, [drawerOpen, page])

  const navigate = (id: string) => {
    if (id === '__more__') { setDrawerOpen(true); return }
    if (id === 'necesito_ayuda') {
      setPage('mapa')
      setAyudaTick(t => t + 1)
      setDrawerOpen(false)
      return
    }
    if (id === 'reportes') {
      // El tab de Reportes vive sobre el mapa: navega al mapa y abre su popup.
      setPage('mapa')
      setReportesTick(t => t + 1)
      setDrawerOpen(false)
      window.scrollTo(0, 0)
      return
    }
    setPage(id)
    setDrawerOpen(false)
    window.scrollTo(0, 0)
  }

  // Otros componentes (avisos de privacidad, casillas de los formularios) piden cambiar de pantalla
  // con `irA()` sin recibir `setPage` por props. Se guarda la última `navigate` para no re-suscribir.
  const navigateRef = useRef(navigate)
  navigateRef.current = navigate
  useEffect(() => {
    const alIr = (e: Event) => navigateRef.current(String((e as CustomEvent).detail))
    window.addEventListener(EVENTO_IR, alIr)
    return () => window.removeEventListener(EVENTO_IR, alIr)
  }, [])

  return (
    <>
    <PermissionGate>
    <div className="app-root" style={{ display: 'flex', flexDirection: 'column', background: 'var(--c-bg)' }}>
      <EmergencyBanner />
      <Header currentPage={page} setPage={navigate} ciudad={store.ciudad} setCiudad={store.setCiudad} />
      <OfflineBanner sinConexion={store.sinConexion} pendientes={store.pendientes} />

      <main style={{
        flex: 1,
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
        overflow: isMapPage ? 'hidden' : 'auto',
      }}>
        {page === 'mapa'          && <MapPage store={store} setPage={navigate} openReportes={reportesTick} openAyuda={ayudaTick} focusSos={focoSos} />}
        {page === 'puntos'        && <PuntosApoyoPage store={store} />}
        {page === 'eventos'       && <EventosPage store={store} />}
        {page === 'ofrecimientos' && <OfrecimientosPage store={store} />}
        {page === 'mascotas'      && <MascotasPage store={store} />}
        {page === 'danos'         && <DanosPage store={store} />}
        {page === 'dashboard'     && <DashboardPage store={store} />}
        {page === 'ayuda'         && <AyudaPage setPage={navigate} />}
        {page === 'terminos'      && <TerminosPage />}
        {page === 'buscador'      && <BuscadorPage />}
      </main>

      {/* ── Mobile bottom tab bar ── */}
      <nav className="bottom-tab-bar">
        {BOTTOM_TABS.map(tab => {
          const isActive = tab.id !== '__more__' && page === tab.id
          const isMore = tab.id === '__more__'
          return (
            <button
              key={tab.id}
              onClick={() => navigate(tab.id)}
              className={`bottom-tab${isActive ? ' active' : ''}${isMore && drawerOpen ? ' active' : ''}`}
            >
              <span className="bottom-tab-icon"><tab.icon size={21} strokeWidth={isActive || (isMore && drawerOpen) ? 2.4 : 2} aria-hidden /></span>
              <span className="bottom-tab-label">{tab.label}</span>
            </button>
          )
        })}
      </nav>

      {/* ── Mobile nav drawer (from "Más" tab) ── */}
      {drawerOpen && (
        <div className="nav-drawer-backdrop" onClick={() => setDrawerOpen(false)}>
          <nav className="nav-drawer" onClick={e => e.stopPropagation()}>
            <div style={{ padding: '20px 20px 10px', borderBottom: '1px solid var(--c-border-soft)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontFamily: "'Work Sans', sans-serif", fontWeight: 800, fontSize: 16, color: 'var(--c-brand-text)' }}><img src={logo} alt="" className="logo-sismico" width={32} height={32} />Monitor sísmico</div>
                <div style={{ fontSize: 11, color: 'var(--c-subtle)', marginTop: 2 }}>Ciudad: {store.ciudad}</div>
                <div style={{ marginTop: 6 }}><EmergencyBadge /></div>
              </div>
              <button onClick={() => setDrawerOpen(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 6 }} aria-label="Cerrar">
                <XIcon size={20} color="var(--c-muted)" aria-hidden />
              </button>
            </div>
            <div style={{ padding: '8px 0 20px' }}>
              {ALL_NAV.map(n => (
                <button
                  key={n.id}
                  onClick={() => navigate(n.id)}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 12,
                    width: '100%', textAlign: 'left',
                    background: page === n.id ? 'var(--c-tint-1)' : 'none',
                    color: page === n.id ? 'var(--c-brand-text)' : 'var(--c-text)',
                    border: 'none',
                    borderLeft: page === n.id ? '3px solid var(--c-brand)' : '3px solid transparent',
                    padding: '13px 20px',
                    fontSize: 15, fontWeight: 600,
                    cursor: 'pointer', fontFamily: "'Nunito', sans-serif",
                  }}
                >
                  <n.icon size={19} aria-hidden style={{ width: 24, flexShrink: 0 }} />
                  {n.label}
                </button>
              ))}
              <div className="drawer-prefs"><SaverToggle variant="row" /></div>
              {Capacitor.isNativePlatform() && (
                <div className="drawer-version">
                  <span>Versión {appVersion ?? '—'}</span>
                  <button className="drawer-update-btn" onClick={onCheckUpdate} disabled={checkingUpdate}>
                    {checkingUpdate ? 'Buscando…' : 'Buscar actualización'}
                  </button>
                </div>
              )}
              {updateMsg && <div className="drawer-version-msg">{updateMsg}</div>}
            </div>
          </nav>
        </div>
      )}
      {/* Popups de notificaciones en tiempo real */}
      {store.toasts.length > 0 && (
        <NotificationToasts toasts={store.toasts} onDismiss={store.dismissToast} />
      )}
      {/* Alerta global del modo buscador */}
      <SosAlert
        onVerMapa={(lat, lng) => {
          setFocoSos({ lat, lng, tick: Date.now() })
          setPage('mapa')
          setDrawerOpen(false)
        }}
      />
      {/* El botón SOS es un flotante más: se oculta cuando el menú "Más" está abierto */}
      {!drawerOpen && <EmergencySosButton />}
    </div>
    </PermissionGate>
    <UpdateNotice />
    </>
  )
}
