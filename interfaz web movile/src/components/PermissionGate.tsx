import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { ensurePermissions, openAppSettings, type PermissionsResult } from '../services/permissions'
import { autoJoinSismico } from '../services/wifiNetwork'
import { startAutoSeek } from '../services/autoSeek'
import { LockKeyholeIcon, MapPinIcon, SignalIcon } from 'lucide-react'

type State = 'checking' | 'granted' | 'denied'

/**
 * Bloquea la app al arrancar hasta tener los permisos necesarios.
 * Si ya están concedidos, deja pasar sin mostrar diálogos.
 */
export default function PermissionGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>('checking')
  const [result, setResult] = useState<PermissionsResult | null>(null)

  const check = useCallback(async () => {
    setState('checking')
    const res = await ensurePermissions()
    setResult(res)
    setState(res.ok ? 'granted' : 'denied')
  }, [])

  useEffect(() => {
    void check()
  }, [check])

  // Con permisos concedidos: nos unimos a la red local del nodo y quedamos
  // escuchando señales de auxilio de forma permanente.
  useEffect(() => {
    if (state !== 'granted') return
    void autoJoinSismico()
    void startAutoSeek()
  }, [state])

  if (state === 'granted') return <>{children}</>

  return (
    <div
      style={{
        position: 'fixed', inset: 0, zIndex: 4000,
        background: 'var(--c-bg)', display: 'flex', alignItems: 'center',
        justifyContent: 'center', padding: 20,
      }}
    >
      <div className="card" style={{ maxWidth: 420, width: '100%', padding: 24 }}>
        <div style={{ fontSize: 40 }}><LockKeyholeIcon className="ico" size="1em" aria-hidden /></div>
        <h2 style={{ fontSize: 20, fontWeight: 800, color: 'var(--c-text)', margin: '8px 0' }}>
          Permisos necesarios
        </h2>
        <p style={{ fontSize: 14, color: 'var(--c-muted)', margin: '0 0 12px', lineHeight: 1.5 }}>
          Para mostrar el mapa, enviar tu reporte y usar el SOS con Bluetooth, la app necesita:
        </p>
        <ul style={{ fontSize: 14, color: 'var(--c-text)', margin: '0 0 16px 18px', padding: 0, lineHeight: 1.8 }}>
          <li><MapPinIcon className="ico" size="1em" aria-hidden /> Ubicación</li>
          <li><SignalIcon className="ico" size="1em" aria-hidden /> Bluetooth activado</li>
        </ul>

        {state === 'checking' ? (
          <p style={{ fontSize: 14, color: 'var(--c-muted)' }}>Comprobando permisos…</p>
        ) : (
          <>
            {result && (!result.location || !result.bluetooth) && (
              <div className="alert-yellow" style={{ marginBottom: 14, fontSize: 13 }}>
                {!result.location && <div>Falta permiso de ubicación.</div>}
                {!result.bluetooth && <div>Falta permiso de Bluetooth o está apagado.</div>}
              </div>
            )}
            <button
              className="btn btn-primary"
              style={{ width: '100%', justifyContent: 'center' }}
              onClick={() => { void check() }}
            >
              Conceder permisos
            </button>
            <button
              className="btn btn-outline"
              style={{ width: '100%', justifyContent: 'center', marginTop: 8 }}
              onClick={() => { void openAppSettings() }}
            >
              Abrir ajustes
            </button>
          </>
        )}
      </div>
    </div>
  )
}
