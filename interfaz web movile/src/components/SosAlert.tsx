import { useEffect, useMemo, useRef, useState } from 'react'
import { onSosCaptured, type SosMessage } from '../services/sosBeacon'
import { SosBeacon } from '../services/sosNative'
import { posicionActual, type Posicion } from '../services/ubicacion'
import { cardinal, distanciaLegible, distanciaYRumbo, lecturaSenal } from '../services/geoRumbo'
import { LifeBuoyIcon, MapPinIcon, NavigationIcon } from 'lucide-react'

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

type Orientacion = DeviceOrientationEvent & { webkitCompassHeading?: number }

/**
 * Alerta global: se monta en App y se muestra sin importar la página actual
 * cuando el servicio capta una señal de auxilio.
 *
 * Si el otro dispositivo compartió su ubicación, la alerta muestra el rumbo
 * (brújula) y la distancia hasta él; si no, se guía por la potencia de la señal.
 */
export default function SosAlert({ onVerMapa }: { onVerMapa?: (lat: number, lng: number) => void }) {
  const [msg, setMsg] = useState<SosMessage | null>(null)
  const [pos, setPos] = useState<Posicion | null>(null)
  /** Rumbo hacia el que apunta la parte de arriba del teléfono (0 = norte). */
  const [heading, setHeading] = useState<number | null>(null)
  /** Alertas que el buscador ya cerró: no se reabren si llega otra copia. */
  const cerradasRef = useRef<Set<string>>(new Set())
  const actualIdRef = useRef<string | null>(null)

  useEffect(() => onSosCaptured((m) => {
    if (cerradasRef.current.has(m.id)) return
    const esNueva = actualIdRef.current !== m.id
    actualIdRef.current = m.id
    // Misma señal otra vez: puede traer la ubicación que el GPS resolvió tarde.
    setMsg((prev) => (prev && prev.id === m.id ? { ...prev, ...m } : m))
    if (esNueva) signalAlert()
  }), [])

  /** Cierra la alerta y no la vuelve a abrir si el emisor sigue repitiendo la señal. */
  const cerrar = () => {
    if (msg) cerradasRef.current.add(msg.id)
    actualIdRef.current = null
    setMsg(null)
  }

  // Posición propia: sirve para calcular rumbo y distancia. No bloquea la alerta.
  useEffect(() => {
    if (!msg) return
    let vivo = true
    setPos(null)
    void posicionActual(2500).then((p) => { if (vivo) setPos(p) })
    return () => { vivo = false }
  }, [msg])

  // Brújula del teléfono, si el WebView la expone (Android suele hacerlo con
  // deviceorientationabsolute; iOS con webkitCompassHeading).
  useEffect(() => {
    if (!msg) return
    const onOrient = (e: Event) => {
      const o = e as Orientacion
      if (typeof o.webkitCompassHeading === 'number' && Number.isFinite(o.webkitCompassHeading)) {
        setHeading(o.webkitCompassHeading)
        return
      }
      if (typeof o.alpha === 'number' && o.absolute !== false) {
        // alpha crece en sentido antihorario: se invierte para tener rumbo horario.
        setHeading((360 - o.alpha) % 360)
      }
    }
    window.addEventListener('deviceorientationabsolute', onOrient, true)
    window.addEventListener('deviceorientation', onOrient, true)
    return () => {
      window.removeEventListener('deviceorientationabsolute', onOrient, true)
      window.removeEventListener('deviceorientation', onOrient, true)
    }
  }, [msg])

  const rumbo = useMemo(() => {
    if (!msg || !pos) return null
    if (typeof msg.lat !== 'number' || typeof msg.lng !== 'number') return null
    return distanciaYRumbo(pos, { lat: msg.lat, lng: msg.lng })
  }, [msg, pos])

  if (!msg) return null

  const tieneCoords = typeof msg.lat === 'number' && typeof msg.lng === 'number'
  // Si conocemos el rumbo del teléfono, la flecha es "hacia adelante"; si no, norte arriba.
  const aguja = rumbo ? (rumbo.grados - (heading ?? 0) + 360) % 360 : 0
  const senal = typeof msg.rssi === 'number' ? lecturaSenal(msg.rssi) : null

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

        {/* Brújula: rumbo y distancia al dispositivo que pide ayuda. */}
        {tieneCoords && (
          <div
            style={{
              display: 'flex', alignItems: 'center', gap: 14,
              background: 'var(--c-danger-bg)',
              border: '1px solid rgba(215, 38, 61, 0.28)',
              borderRadius: 12, padding: '12px 14px', marginBottom: 12,
            }}
          >
            <div
              aria-hidden
              style={{
                width: 78, height: 78, flex: '0 0 auto',
                borderRadius: '50%',
                border: '1px solid var(--c-border-strong)',
                background: 'radial-gradient(circle at 50% 50%, var(--c-surface) 58%, var(--c-danger-bg) 100%)',
                display: 'grid', placeItems: 'center',
                position: 'relative',
              }}
            >
              <span style={{ position: 'absolute', top: 3, fontSize: 10, fontWeight: 800, color: 'var(--c-subtle)' }}>N</span>
              <NavigationIcon
                size={38}
                aria-hidden
                style={{
                  color: 'var(--c-danger)',
                  transform: `rotate(${aguja}deg)`,
                  transition: 'transform 180ms linear',
                }}
              />
            </div>
            <div style={{ minWidth: 0 }}>
              {rumbo ? (
                <>
                  <div style={{ fontSize: 17, fontWeight: 800, color: 'var(--c-text)' }}>
                    {distanciaLegible(rumbo.metros)} al {cardinal(rumbo.grados, true)}
                  </div>
                  <div style={{ fontSize: 12.5, color: 'var(--c-subtle)', lineHeight: 1.35 }}>
                    {heading === null
                      ? `Hacia el ${cardinal(rumbo.grados)} de tu posición (flecha con el norte arriba).`
                      : 'La flecha apunta hacia el otro dispositivo según tu brújula.'}
                  </div>
                </>
              ) : (
                <div style={{ fontSize: 13, color: 'var(--c-subtle)', lineHeight: 1.4 }}>
                  Buscando tu ubicación para calcular el rumbo…
                </div>
              )}
            </div>
          </div>
        )}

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
          {tieneCoords && (
            <div><strong>Ubicación:</strong> {msg.lat!.toFixed(5)}, {msg.lng!.toFixed(5)}</div>
          )}
          {senal ? (
            <div>
              <strong>Señal:</strong> {senal.texto} ({msg.rssi} dBm). {senal.detalle}
            </div>
          ) : null}
          <div style={{ fontSize: 12.5, color: 'var(--c-subtle)' }}>
            <strong>Recibida por:</strong>{' '}
            {msg.source === 'wifi' ? 'red local (nodo)' : msg.source === 'ble' ? 'Bluetooth' : 'simulador'}
          </div>
        </div>

        {tieneCoords && onVerMapa && (
          <button
            className="btn btn-outline"
            style={{ marginTop: 16, width: '100%', justifyContent: 'center' }}
            onClick={() => {
              const { lat, lng } = msg
              cerrar()
              if (typeof lat === 'number' && typeof lng === 'number') onVerMapa(lat, lng)
            }}
          >
            <MapPinIcon className="ico" size="1em" aria-hidden /> Ver en el mapa
          </button>
        )}
        <button
          className="btn btn-primary"
          style={{ marginTop: 10, width: '100%', justifyContent: 'center' }}
          onClick={cerrar}
        >
          Entendido
        </button>
      </div>
    </div>
  )
}
