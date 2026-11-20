import { useEffect, useRef, useState } from 'react'
import {
  getEmergency,
  onEmergencyStatus,
  startEmergency,
  type EmergencyStatus,
} from '../services/sosBeacon'

/**
 * Disparador in-app del protocolo de emergencia.
 *
 * El botón de bloqueo físico no se puede interceptar desde una app; en Android
 * además se detectan 3 apagados de pantalla seguidos (plugin nativo). Este botón
 * permite el mismo gesto (3 toques) en iOS y para probar.
 */
export default function EmergencySosButton() {
  const [st, setSt] = useState<EmergencyStatus>(getEmergency())
  const [msg, setMsg] = useState('')
  const taps = useRef<number[]>([])

  useEffect(() => onEmergencyStatus(setSt), [])

  const tap = async () => {
    const now = Date.now()
    taps.current = [...taps.current.filter((t) => now - t < 1500), now]

    if (taps.current.length < 3) {
      setMsg(`Toca ${3 - taps.current.length} vez/veces más para activar el SOS`)
      return
    }

    taps.current = []
    setMsg('')
    const res = await startEmergency({ tipo: 'Auxilio', descripcion: 'Necesito ayuda' })
    if (!res.ok) setMsg(res.error || 'No se pudo activar el SOS')
  }

  if (st.state !== 'idle') return null

  return (
    <div
      style={{
        position: 'fixed', left: 14, bottom: 78, zIndex: 2200,
        display: 'grid', gap: 6, justifyItems: 'start',
      }}
    >
      {msg && (
        <span
          style={{
            background: '#fff', border: '1px solid #e1e4e9', borderRadius: 8,
            padding: '4px 8px', fontSize: 11, color: '#6b7280', maxWidth: 210,
          }}
        >
          {msg}
        </span>
      )}
      <button
        onClick={tap}
        aria-label="SOS: toca 3 veces"
        style={{
          width: 52, height: 52, borderRadius: '50%',
          border: '2px solid #fff', background: '#b91c1c', color: '#fff',
          fontWeight: 800, fontSize: 12, cursor: 'pointer',
          boxShadow: '0 4px 12px rgba(185,28,28,0.4)',
        }}
      >
        SOS
      </button>
    </div>
  )
}
