import { useCallback, useEffect, useRef, useState } from 'react'
import { Capacitor } from '@capacitor/core'
import { App as CapacitorApp } from '@capacitor/app'
import { checkForUpdate, installUpdate, type UpdateInfo } from '../services/appUpdate'
import { PartyPopperIcon } from 'lucide-react'

/**
 * Aviso de nueva versión de la APK.
 *
 * Consulta `apk/version.json` al abrir la app, al volver del segundo plano y
 * cada 6 h. Si hay una versión más nueva muestra una barra con dos acciones:
 * actualizar (descarga + instalador de Android) o posponer.
 *
 * Solo aparece dentro de la APK: en la web no hay nada que actualizar.
 */
const DISMISS_KEY = 'monitor_update_dismissed'
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000

export default function UpdateBanner() {
  const [info, setInfo] = useState<UpdateInfo | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const alive = useRef(true)

  const runCheck = useCallback(async () => {
    const found = await checkForUpdate()
    if (!alive.current || !found) return
    if (dismissedVersion() === String(found.versionCode)) return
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

    return () => {
      alive.current = false
      window.clearInterval(timer)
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
        setMessage('Activa «Permitir desde esta app» y vuelve a tocar Actualizar.')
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

  const onDismiss = () => {
    try { localStorage.setItem(DISMISS_KEY, String(info.versionCode)) } catch { /* sin storage */ }
    setInfo(null)
  }

  return (
    <div className="update-banner" role="status" aria-live="polite">
      <div className="update-banner-text">
        <strong><PartyPopperIcon className="ico" size="1em" aria-hidden /> Nueva versión {info.versionName} disponible</strong>
        <span>{message ?? info.notes ?? 'Actualiza para recibir las últimas mejoras.'}</span>
      </div>
      <div className="update-banner-actions">
        <button className="btn btn-primary btn-sm" onClick={onUpdate} disabled={busy}>
          {busy ? 'Descargando…' : 'Actualizar'}
        </button>
        <button className="btn btn-outline btn-sm" onClick={onDismiss} disabled={busy}>
          Ahora no
        </button>
      </div>
    </div>
  )
}

function dismissedVersion(): string {
  try { return localStorage.getItem(DISMISS_KEY) ?? '' } catch { return '' }
}
