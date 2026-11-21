import { useEffect, useState } from 'react'
import { onSosCaptured, type SosMessage } from '../services/sosBeacon'
import { SosBeacon } from '../services/sosNative'
import { LifeBuoyIcon } from 'lucide-react'

/** Vibración + pitido para que la alerta sea perceptible aunque el teléfono esté en el bolsillo. */
function signalAlert() {
  // Vibración nativa primero: el WebView no siempre expone la API y aquí sí
  // funciona con la app en primer plano.
  SosBeacon.vibrate?.().catch(() => { /* iOS/no soportado */ })

  try {
    const nav = navigator as Navigator & { vibrate?: (pattern: number[]) => boolean }
    nav.vibrate?.([250, 120, 250, 120, 500])
  } catch {
    /* noop */
  }

  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctx) return
    const ctx = new Ctx()
    ctx.resume().catch(() => { /* noop */ })
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.value = 880
    gain.gain.value = 0.15
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start()
    osc.stop(ctx.currentTime + 0.6)
    setTimeout(() => { ctx.close().catch(() => { /* noop */ }) }, 1200)
  } catch {
    /* noop */
  }
}

/**
 * Alerta global: se monta en App y se muestra sin importar la página actual
 * cuando el servicio capta una señal de auxilio.
 */
export default function SosAlert() {
  const [msg, setMsg] = useState<SosMessage | null>(null)

  useEffect(() => {
    return onSosCaptured((m) => {
      setMsg(m)
      signalAlert()
    })
  }, [])

  if (!msg) return null

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="sos-alert-title"
      style={{
        position: 'fixed', inset: 0, zIndex: 3000,
        // Oscurecido en los dos temas: el modal se lee igual de día y de noche.
        background: 'rgba(38, 6, 6, 0.66)',
        backdropFilter: 'blur(3px)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: 16,
      }}
    >
      <div
        className="card"
        style={{
          maxWidth: 430, width: '100%', padding: 24,
          border: '2px solid var(--c-danger)',
          maxHeight: '90vh', overflowY: 'auto',
          boxShadow: '0 24px 70px rgba(0, 0, 0, 0.45)',
        }}
      >
        <div
          aria-hidden
          style={{
            width: 64, height: 64, margin: '0 auto',
            display: 'grid', placeItems: 'center',
            borderRadius: '50%',
            background: 'var(--c-danger-bg)',
            color: 'var(--c-danger)',
            fontSize: 34, lineHeight: 1,
          }}
        >
          <LifeBuoyIcon className="ico" size="1em" />
        </div>
        <h2
          id="sos-alert-title"
          style={{ fontSize: 21, fontWeight: 800, color: 'var(--c-danger-text)', margin: '12px 0 6px', textAlign: 'center' }}
        >
          ¡Alerta cercana!
        </h2>
        <p style={{ fontSize: 14, color: 'var(--c-muted)', margin: '0 0 16px', textAlign: 'center' }}>
          Un dispositivo cercano pide ayuda. Acércate si puedes.
        </p>

        <div
          style={{
            // Antes el fondo era un gris fijo (#f8f9fb) con color: var(--c-text):
            // en modo oscuro quedaba texto claro sobre fondo claro. Ahora usa los
            // tokens de peligro del tema, que cambian con él y mantienen contraste.
            background: 'var(--c-danger-bg)',
            border: '1px solid rgba(215, 38, 61, 0.28)',
            borderRadius: 12,
            padding: '12px 14px',
            fontSize: 14,
            color: 'var(--c-text)',
            display: 'grid',
            gap: 6,
          }}
        >
          {msg.tipo && <div><strong>Motivo:</strong> {msg.tipo}</div>}
          {msg.descripcion && <div><strong>Requiere:</strong> {msg.descripcion}</div>}
          {msg.name && <div><strong>Nombre:</strong> {msg.name}</div>}
          {msg.phone && <div><strong>Teléfono:</strong> {msg.phone}</div>}
          {typeof msg.lat === 'number' && typeof msg.lng === 'number' && (
            <div><strong>Ubicación:</strong> {msg.lat.toFixed(5)}, {msg.lng.toFixed(5)}</div>
          )}
          {typeof msg.rssi === 'number' && <div><strong>Señal:</strong> {msg.rssi} dBm</div>}
          <div style={{ fontSize: 12.5, color: 'var(--c-subtle)' }}>
            <strong>Recibida por:</strong>{' '}
            {msg.source === 'wifi' ? 'red local (nodo)' : msg.source === 'ble' ? 'Bluetooth' : 'simulador'}
          </div>
        </div>

        <button
          className="btn btn-primary"
          style={{ marginTop: 16, width: '100%', justifyContent: 'center' }}
          onClick={() => setMsg(null)}
        >
          Entendido
        </button>
      </div>
    </div>
  )
}
