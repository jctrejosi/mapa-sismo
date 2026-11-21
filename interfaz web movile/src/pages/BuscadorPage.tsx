import { useEffect, useState } from 'react'
import { Capacitor } from '@capacitor/core'
import {
  startScan,
  stopScan,
  getScanStatus,
  onScanStatus,
  getCaptured,
  onCapturedChanged,
  clearCaptured,
  simulateIncoming,
  emitSos,
  stopEmitSos,
  type ScanStatus,
  type SosMessage,
} from '../services/sosBeacon'
import { installBleTransport } from '../services/bleTransport'
import { installNodeSos } from '../services/nodeSos'
import { FlaskConicalIcon, LifeBuoyIcon, MapPinIcon, PhoneIcon, RadioTowerIcon, SignalIcon, Trash2Icon, UserIcon } from 'lucide-react'

function fmtTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString()
  } catch {
    return iso
  }
}

/**
 * Modo buscador: escucha señales de auxilio de personas cercanas que no tienen
 * conexión. La alerta se muestra desde `SosAlert` (global) cuando se capta una.
 */
export default function BuscadorPage() {
  const [status, setStatus] = useState<ScanStatus>(getScanStatus())
  const [items, setItems] = useState<SosMessage[]>(getCaptured())
  const [busy, setBusy] = useState(false)
  const [emitting, setEmitting] = useState(false)
  const [emitMsg, setEmitMsg] = useState('')

  useEffect(() => onScanStatus(setStatus), [])
  useEffect(() => onCapturedChanged(() => setItems([...getCaptured()])), [])

  const toggle = async () => {
    setBusy(true)
    try {
      if (status.scanning) await stopScan()
      else {
        await installBleTransport()
        // Segundo canal: el nodo WiFi, si el teléfono está en su red.
        installNodeSos()
        await startScan({ allowSimulator: !Capacitor.isNativePlatform() })
      }
      setStatus(getScanStatus())
      setItems([...getCaptured()])
    } finally {
      setBusy(false)
    }
  }

  // Prueba del emisor: activa la baliza BLE con un mensaje de ejemplo.
  const toggleEmit = async () => {
    if (emitting) {
      await stopEmitSos()
      setEmitting(false)
      setEmitMsg('Baliza detenida.')
      return
    }

    const install = await installBleTransport()
    installNodeSos()
    if (!install.ok) {
      setEmitMsg(install.error || 'Bluetooth no disponible.')
      return
    }

    const res = await emitSos({
      tipo: 'Auxilio',
      descripcion: 'Necesito ayuda (baliza de prueba)',
      lat: 5.06889,
      lng: -75.51738,
    })
    if (res.ok) {
      setEmitting(true)
      setEmitMsg('Baliza activa: otros teléfonos pueden detectarla.')
    } else {
      setEmitMsg(res.error || 'No se pudo activar la baliza.')
    }
  }

  return (
    <div style={{ background: '#f4f5f7', minHeight: '100%' }}>
      <div style={{ maxWidth: 760, margin: '0 auto', padding: '24px 16px 80px', width: '100%' }}>
        <div className="page-header">
          <div>
            <h1 className="page-title"><LifeBuoyIcon className="ico" size="1em" aria-hidden /> Modo buscador</h1>
            <p className="page-subtitle">
              Escucha señales de auxilio de personas cercanas que no tienen conexión.
            </p>
          </div>
        </div>

        <div className="alert-yellow" style={{ marginBottom: 16 }}>
          Esta pantalla detecta señales del <strong>transporte activo</strong>. Si el plugin BLE
          no está instalado, se usa el <strong>simulador</strong> para probar la alerta.
        </div>

        <div className="card" style={{ padding: 20, marginBottom: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <span
              style={{
                width: 12, height: 12, borderRadius: '50%',
                background: status.scanning ? '#16a34a' : '#9AA0AC',
                boxShadow: status.scanning ? '0 0 0 4px rgba(22,163,74,0.15)' : 'none',
              }}
            />
            <strong style={{ fontSize: 15 }}>
              {status.scanning ? 'Buscando señales…' : 'Búsqueda detenida'}
            </strong>
            <span style={{ fontSize: 13, color: 'var(--c-muted)' }}>Transporte: {status.transport}</span>
          </div>

          {status.error && (
            <p style={{ color: '#b91c1c', fontSize: 13, marginTop: 8 }}>{status.error}</p>
          )}
          {emitMsg && (
            <p style={{ color: 'var(--c-muted)', fontSize: 13, marginTop: 8 }}>{emitMsg}</p>
          )}

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 16 }}>
            <button className="btn btn-primary" onClick={toggle} disabled={busy}>
              {status.scanning ? 'Detener búsqueda' : '▶️ Iniciar búsqueda'}
            </button>
            <button className="btn btn-outline" onClick={() => simulateIncoming()}>
              <FlaskConicalIcon className="ico" size="1em" aria-hidden /> Simular señal
            </button>
            <button className="btn btn-outline" onClick={toggleEmit}>
              {emitting ? 'Detener baliza' : 'Activar baliza (prueba)'}
            </button>
            {items.length > 0 && (
              <button
                className="btn btn-outline"
                onClick={() => { clearCaptured(); setItems([]) }}
              >
                <Trash2Icon className="ico" size="1em" aria-hidden /> Limpiar
              </button>
            )}
          </div>
        </div>

        <h2 style={{ fontSize: 16, fontWeight: 800, margin: '0 0 10px' }}>
          Señales captadas ({items.length})
        </h2>

        {items.length === 0 ? (
          <div className="card" style={{ padding: 24, textAlign: 'center', color: '#9AA0AC', fontSize: 14 }}>
            Aún no se ha captado ninguna señal.
          </div>
        ) : (
          <div style={{ display: 'grid', gap: 10 }}>
            {items.map((m) => (
              <div key={m.id} className="card" style={{ padding: 16 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
                  <strong style={{ fontSize: 15 }}>{m.tipo || 'Señal de auxilio'}</strong>
                  <span style={{ fontSize: 12, color: '#9AA0AC' }}>{fmtTime(m.receivedAt)}</span>
                </div>
                {m.descripcion && (
                  <p style={{ margin: '6px 0 0', fontSize: 14, color: 'var(--c-text)' }}>{m.descripcion}</p>
                )}
                <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginTop: 8, fontSize: 12.5, color: 'var(--c-muted)' }}>
                  <span><RadioTowerIcon className="ico" size="1em" aria-hidden /> {m.source}</span>
                  {m.name && <span><UserIcon className="ico" size="1em" aria-hidden /> {m.name}</span>}
                  {m.phone && <span><PhoneIcon className="ico" size="1em" aria-hidden /> {m.phone}</span>}
                  {typeof m.lat === 'number' && typeof m.lng === 'number' && (
                    <span><MapPinIcon className="ico" size="1em" aria-hidden /> {m.lat.toFixed(5)}, {m.lng.toFixed(5)}</span>
                  )}
                  {typeof m.rssi === 'number' && <span><SignalIcon className="ico" size="1em" aria-hidden /> {m.rssi} dBm</span>}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
