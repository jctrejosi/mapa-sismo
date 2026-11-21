import { useCallback, useEffect, useRef, useState } from 'react'
import { Capacitor } from '@capacitor/core'
import { App as CapacitorApp } from '@capacitor/app'
import { checkForUpdate, installUpdate, type UpdateInfo } from '../services/appUpdate'

/**
 * Aviso emergente de nueva versión de la APK.
 *
 * Se muestra por encima de todo (incluido PermissionGate) al abrir la app, al
 * volver del segundo plano y cada 6 h. Ofrece «Actualizar ahora», que descarga
 * el APK y abre el instalador de Android, o «Más tarde», que silencia el aviso
 * 24 h para esa versión.
 *
 * Solo se monta dentro de la APK de Android (en la web no hay nada que instalar).
 */
const SNOOZE_KEY = 'monitor_update_snoozed'
const SNOOZE_MS = 24 * 60 * 60 * 1000
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000

type Snooze = { versionCode: number; until: number }

function readSnooze(): Snooze | null {
  try {
    const raw = localStorage.getItem(SNOOZE_KEY)
    return raw ? (JSON.parse(raw) as Snooze) : null
  } catch {
    return null
  }
}

function isSnoozed(versionCode: number): boolean {
  const s = readSnooze()
  return !!s && s.versionCode === versionCode && s.until > Date.now()
}

export default function UpdateNotice() {
  const [info, setInfo] = useState<UpdateInfo | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const alive = useRef(true)

  const runCheck = useCallback(async (manual = false) => {
    const found = await checkForUpdate()
    if (!alive.current || !found) return
    if (!manual && isSnoozed(found.versionCode)) return
    setMessage(null)
    setInfo(found)
  }, [])

  useEffect(() => {
    if (Capacitor.getPlatform() !== 'android') return
    alive.current = true
    void runCheck()

    const timer = window.setInterval(() => { void runCheck() }, CHECK_EVERY_MS)
    let remove: (() => void) | undefined
    CapacitorApp.addListener('resume', () => { void runCheck() })
      .then(handle => { remove = () => { void handle.remove() } })

    // Comprobación manual desde el menú «Más».
    const manual = () => { void runCheck(true) }
    window.addEventListener('monitor:check-update', manual)

    return () => {
      alive.current = false
      window.clearInterval(timer)
      window.removeEventListener('monitor:check-update', manual)
      remove?.()
    }
  }, [runCheck])

  if (!info) return null

  const onUpdate = async () => {
    setBusy(true)
    setMessage(null)
    try {
      const outcome = await installUpdate(info)
      if (outcome === 'needs-permission') {
        setMessage('Activa «Permitir desde esta app» y vuelve a pulsar Actualizar.')
      } else if (outcome === 'opened-browser') {
        setMessage('La descarga se abrió en el navegador; instálala desde la notificación.')
      } else {
        setMessage('Descarga lista: confirma la instalación en el aviso de Android.')
      }
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'No se pudo descargar la actualización.')
    } finally {
      setBusy(false)
    }
  }

  const onSnooze = () => {
    try {
      const snooze: Snooze = { versionCode: info.versionCode, until: Date.now() + SNOOZE_MS }
      localStorage.setItem(SNOOZE_KEY, JSON.stringify(snooze))
    } catch { /* sin storage */ }
    setInfo(null)
  }

  return (
    <div className="update-overlay" role="dialog" aria-modal="true" aria-labelledby="update-title">
      <div className="update-card">
        <div className="update-icon" aria-hidden>⬆️</div>
        <h2 id="update-title" className="update-title">Nueva versión {info.versionName}</h2>
        <p className="update-text">
          {message ?? info.notes ?? 'Actualiza para recibir las mejoras y correcciones de la app.'}
        </p>
        {info.size ? (
          <p className="update-meta">{(info.size / (1024 * 1024)).toFixed(1)} MB · se instala sobre la versión actual</p>
        ) : null}
        <div className="update-actions">
          <button className="btn btn-primary" onClick={onUpdate} disabled={busy}>
            {busy ? 'Descargando…' : 'Actualizar ahora'}
          </button>
          <button className="btn btn-outline" onClick={onSnooze} disabled={busy}>
            Más tarde
          </button>
        </div>
      </div>
    </div>
  )
}
