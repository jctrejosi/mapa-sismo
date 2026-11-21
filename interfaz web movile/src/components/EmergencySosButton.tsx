import { useEffect, useRef, useState } from 'react'
import {
  getEmergency,
  onEmergencyStatus,
  startEmergency,
  type EmergencyStatus,
} from '../services/sosBeacon'
import { posicionActual } from '../services/ubicacion'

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
    // La señal debe salir ya; la ubicación se añade si el GPS responde rápido.
    const pos = await posicionActual(2500)
    const res = await startEmergency({
      tipo: 'Auxilio',
      descripcion: 'Necesito ayuda',
      lat: pos?.lat,
      lng: pos?.lng,
    })
    if (!res.ok) setMsg(res.error || 'No se pudo activar el SOS')
  }

  if (st.state !== 'idle') return null

  return (
    <div className="sos-fab">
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
      {/* Debajo del botón: arriba queda el botón de Sísmico */}
      {msg && <span className="sos-fab-msg">{msg}</span>}
    </div>
  )
}
