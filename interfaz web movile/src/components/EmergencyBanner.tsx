import { useEffect, useState } from 'react'
import {
  getEmergency,
  onEmergencyStatus,
  stopEmergency,
  markEmergencyAcknowledged,
  type EmergencyStatus,
} from '../services/sosBeacon'

/**
 * Banner global del protocolo de emergencia.
 * - active: emitiendo baliza hasta que un dispositivo cercano confirme.
 * - acknowledged: un dispositivo cercano recibió la alerta.
 */
export default function EmergencyBanner() {
  const [st, setSt] = useState<EmergencyStatus>(getEmergency())

  useEffect(() => onEmergencyStatus(setSt), [])

  if (st.state === 'idle') return null

  const active = st.state === 'active'

  return (
    <div
      style={{
        position: 'fixed', top: 'max(env(safe-area-inset-top, 0px), 24px)', left: 0, right: 0, zIndex: 2500,
        background: active ? '#b91c1c' : '#166534',
        color: '#fff', padding: '12px 16px',
        display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap',
        boxShadow: '0 2px 8px rgba(0,0,0,0.25)',
      }}
    >
      <strong style={{ fontSize: 15 }}>
        {active ? 'SOS activo' : 'Ayuda notificada'}
      </strong>
      <span style={{ fontSize: 13, flex: 1, minWidth: 180 }}>
        {active
          ? 'Emitiendo señal de auxilio. Mantén la app abierta hasta que un dispositivo cercano la reciba.'
          : 'Un dispositivo cercano con la app recibió tu alerta.'}
      </span>

      {active && (
        <button
          className="btn btn-sm"
          style={{ background: 'var(--c-surface)', color: '#b91c1c' }}
          onClick={() => markEmergencyAcknowledged('demo')}
        >
          Simular llegada
        </button>
      )}

      <button
        className="btn btn-sm"
        style={{ background: 'transparent', color: '#fff', border: '1px solid #fff' }}
        onClick={() => { void stopEmergency() }}
      >
        {active ? 'Detener' : 'Cerrar'}
      </button>
    </div>
  )
}
