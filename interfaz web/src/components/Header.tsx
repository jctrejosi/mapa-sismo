import { useState } from 'react'
import Modal from './Modal'
import { CITIES } from '../data/mock'
import logoUn from '../../assets/logo-un.svg'

interface Props {
  currentPage: string
  setPage: (p: string) => void
  ciudad: string
  setCiudad: (c: string) => void
}

const NAV = [
  { id: 'mapa',          label: '🗺️ Mapa' },
  { id: 'reportes',      label: '📋 Reportes' },
  { id: 'puntos',        label: '🏪 Puntos de apoyo' },
  { id: 'eventos',       label: '📅 Eventos' },
  { id: 'ofrecimientos', label: '🤝 Ofrecimientos' },
  { id: 'danos',         label: '🏚️ Daños' },
  { id: 'dashboard',     label: '📊 Impacto' },
  { id: 'ayuda',         label: '❓ Cómo usar' },
]

export default function Header({ currentPage, setPage, ciudad, setCiudad }: Props) {
  const [cityOpen, setCityOpen] = useState(false)

  return (
    <header style={{ background: '#fff', boxShadow: '0 1px 0 #e1e4e9', position: 'sticky', top: 0, zIndex: 200, flexShrink: 0 }}>
      <div className="brand-band" />

      {/* Top bar */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 16px', flexWrap: 'nowrap', overflow: 'hidden' }}>
        <button
          onClick={() => setPage('mapa')}
          style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, flexShrink: 0, display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, overflow: 'hidden' }}
        >
          <img
            src={logoUn}
            alt="Universidad Nacional de Colombia"
            style={{ height: 34, width: 34, objectFit: 'contain', flexShrink: 0 }}
          />
          <span className="header-logo-name" style={{ fontFamily: "'Work Sans', sans-serif", fontWeight: 800, fontSize: 17, color: '#5f7a1a', letterSpacing: '-0.3px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            Monitor sísmico
          </span>
        </button>

        <span className="hide-on-mobile" style={{ fontSize: 11, color: '#5f7a1a', fontWeight: 700, background: '#eef3df', padding: '2px 8px', borderRadius: 999, whiteSpace: 'nowrap', flexShrink: 0 }}>
          ⚠️ Terremoto 10/08/26
        </span>

        <div style={{ flex: 1, minWidth: 0 }} />

        {/* Descarga de la app Android. El APK firmado lo publica
            "interfaz web movile/build-apk.sh" en public/apk/. */}
        <a
          className="header-apk-btn"
          href="/apk/monitor-sismico.apk"
          download="monitor-sismico.apk"
          title="Descargar la app para Android (APK)"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 3v12" />
            <path d="M7 11l5 5 5-5" />
            <path d="M4 20h16" />
          </svg>
          <span>APK</span>
        </a>

        {/* Selector de ciudad: <select> nativo en escritorio… */}
        <select
          className="form-select header-city-native"
          style={{ width: 'auto', fontSize: 13, padding: '5px 8px', maxWidth: 130, flexShrink: 0 }}
          value={ciudad}
          onChange={e => setCiudad(e.target.value)}
          aria-label="Ciudad"
        >
          {CITIES.map(c => <option key={c} value={c}>{c}</option>)}
        </select>

        {/* …y botón con modal en móvil (el select nativo se corta en pantallas estrechas) */}
        <button
          className="header-city-btn"
          onClick={() => setCityOpen(true)}
          aria-label="Cambiar ciudad"
        >
          📍 {ciudad}
          <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M2 3.5 L5 6.5 L8 3.5" />
          </svg>
        </button>
      </div>

      {/* Desktop nav */}
      <nav className="nav-desktop" style={{ display: 'flex', gap: 2, padding: '0 12px 8px', overflowX: 'auto', scrollbarWidth: 'none' }}>
        {NAV.map(n => (
          <button
            key={n.id}
            onClick={() => setPage(n.id)}
            style={{
              background: currentPage === n.id ? '#5f7a1a' : 'none',
              color: currentPage === n.id ? '#fff' : '#374151',
              border: 'none', borderRadius: 6,
              padding: '5px 10px', fontSize: 13, fontWeight: 600,
              cursor: 'pointer', fontFamily: "'Nunito', sans-serif", whiteSpace: 'nowrap',
              transition: 'background 0.12s, color 0.12s',
            }}
            onMouseEnter={e => { if (currentPage !== n.id) (e.currentTarget as HTMLButtonElement).style.background = '#f3f6e9' }}
            onMouseLeave={e => { if (currentPage !== n.id) (e.currentTarget as HTMLButtonElement).style.background = 'none' }}
          >
            {n.label}
          </button>
        ))}
      </nav>

      {/* Modal de ciudad (móvil) */}
      {cityOpen && (
        <Modal title="📍 Ciudad" onClose={() => setCityOpen(false)} hideCancel>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {CITIES.map(c => (
              <button
                key={c}
                onClick={() => { setCiudad(c); setCityOpen(false) }}
                style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                  width: '100%', textAlign: 'left', padding: '12px 14px', fontSize: 14, fontWeight: 600,
                  fontFamily: "'Nunito', sans-serif", color: c === ciudad ? '#5f7a1a' : '#1f2430',
                  background: c === ciudad ? '#eef3df' : '#fff',
                  border: c === ciudad ? '1.5px solid #5f7a1a' : '1.5px solid #e1e4e9',
                  borderRadius: 10, cursor: 'pointer',
                }}
              >
                <span>{c}</span>
                {c === ciudad && <span style={{ fontSize: 15 }}>✅</span>}
              </button>
            ))}
          </div>
        </Modal>
      )}
    </header>
  )
}
