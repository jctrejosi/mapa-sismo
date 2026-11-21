import { useEffect } from 'react'
import type { Notificacion } from '../store'

const ICONS: Record<string, string> = {
  sector: '📍',
  necesidad: '🆘',
  ofrecimiento: '🤝',
  mascota: '🐾',
  noticia: '📰',
  vivienda: '🏠',
  dano: '🏚️',
  centro: '📦',
  co2_alerta: '🌫️',
}

interface Props {
  toasts: Notificacion[]
  onDismiss: (id: string) => void
}

/**
 * Popups flotantes (modales) de notificaciones en tiempo real.
 * Aparecen abajo a la derecha y se cierran solos a los 8 s.
 */
export default function NotificationToasts({ toasts, onDismiss }: Props) {
  return (
    <div className="notif-toasts" style={{
      position: 'fixed', bottom: 16, right: 16, zIndex: 1000,
      display: 'flex', flexDirection: 'column', gap: 8,
      maxWidth: 340, width: 'calc(100% - 32px)', pointerEvents: 'none',
    }}>
      {toasts.map(t => <Toast key={t.id} t={t} onDismiss={onDismiss} />)}
    </div>
  )
}

function Toast({ t, onDismiss }: { t: Notificacion; onDismiss: (id: string) => void }) {
  useEffect(() => {
    const timer = setTimeout(() => onDismiss(t.id), 8000)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t.id])

  const isCo2 = t.type === 'co2_alerta'

  return (
    <div className="card" style={{
      padding: '12px 14px',
      borderLeft: `4px solid ${isCo2 ? '#b91c1c' : '#5f7a1a'}`,
      borderRadius: isCo2 ? 4 : undefined,
      background: isCo2 ? '#fffaf9' : '#fff',
      boxShadow: '0 8px 28px rgba(0,0,0,0.22)',
      display: 'flex', gap: 10, alignItems: 'flex-start',
      pointerEvents: 'auto', animation: 'toast-in 0.25s ease',
    }}>
      <span style={{ fontSize: 20, flexShrink: 0 }}>{ICONS[t.type] ?? '🔔'}</span>
      <div style={{ flex: 1, minWidth: 0 }}>
        {isCo2 && (
          <div style={{ fontSize: 10, fontWeight: 800, letterSpacing: '0.06em', color: '#b91c1c', marginBottom: 2 }}>
            PATENTE UNAL NC2022-0005468 · IONOSFERA CO₂
          </div>
        )}
        <p style={{ margin: 0, fontSize: 13, fontWeight: 700, color: 'var(--c-text)', fontVariantNumeric: 'tabular-nums' }}>{t.mensaje}</p>
        <p style={{ margin: '2px 0 0', fontSize: 11, color: 'var(--c-subtle)', fontVariantNumeric: 'tabular-nums' }}>
          {t.ciudad ?? 'Todas las ciudades'} · {new Date(t.at).toLocaleTimeString()}
        </p>
      </div>
      <button
        onClick={() => onDismiss(t.id)}
        style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--c-subtle)', fontSize: 14, padding: 0, lineHeight: 1 }}
        aria-label="Cerrar notificación"
      >✕</button>
    </div>
  )
}
