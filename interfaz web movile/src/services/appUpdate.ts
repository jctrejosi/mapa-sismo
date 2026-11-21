/**
 * Actualización de la APK instalada.
 *
 * El sitio publicado expone `apk/version.json` (lo genera
 * `build-apk.sh` en cada compilación) con el `versionCode` vigente, la URL del
 * APK y su SHA-256. La app compara ese dato con su propio `versionCode`
 * (`App.getInfo().build`) y avisa cuando hay una versión nueva.
 *
 * Para forzar otro manifiesto (p. ej. pruebas), define `VITE_UPDATE_URL`.
 */
import { App } from '@capacitor/app'
import { Capacitor, registerPlugin } from '@capacitor/core'
import { SITE_ORIGIN } from '../api/client'

interface AppUpdatePlugin {
  canInstall(): Promise<{ granted: boolean }>
  openInstallSettings(): Promise<{ opened: boolean }>
  downloadAndInstall(options: { url: string; sha256?: string; fileName?: string }): Promise<{ ok: boolean }>
  openDownloadPage(options: { url: string }): Promise<void>
}

const AppUpdate = registerPlugin<AppUpdatePlugin>('AppUpdate')

export interface UpdateInfo {
  versionCode: number
  versionName: string
  url: string
  sha256?: string
  notes?: string
  size?: number
  publishedAt?: string
}

export type InstallOutcome = 'started' | 'needs-permission' | 'opened-browser'

const MANIFEST_URL: string =
  (import.meta.env.VITE_UPDATE_URL as string | undefined) || `${SITE_ORIGIN}/apk/version.json`

function absoluteUrl(url: string): string {
  if (/^https?:\/\//i.test(url)) return url
  return `${SITE_ORIGIN}/${url.replace(/^\/+/, '')}`
}

/** Versión instalada (solo tiene sentido dentro de la APK de Android). */
export async function installedVersion(): Promise<{ versionName: string; versionCode: number } | null> {
  if (Capacitor.getPlatform() !== 'android') return null
  try {
    const info = await App.getInfo()
    return { versionName: info.version, versionCode: Number.parseInt(info.build, 10) || 0 }
  } catch {
    return null
  }
}

/**
 * Situación de la app frente a la versión publicada:
 * - `available`: hay una versión más nueva.
 * - `current`: la instalada es la última publicada.
 * - `unreachable`: no se pudo comprobar (sin red, servidor caído o manifiesto inválido).
 * - `unsupported`: no es la APK de Android, no hay nada que comparar.
 */
export type UpdateStatus =
  | { state: 'available'; info: UpdateInfo }
  | { state: 'current'; installed: string }
  | { state: 'unreachable' }
  | { state: 'unsupported' }

/** Compara la versión instalada con la publicada y dice en cuál de los casos está. */
export async function checkUpdateStatus(): Promise<UpdateStatus> {
  const local = await installedVersion()
  if (!local) return { state: 'unsupported' }

  try {
    const res = await fetch(MANIFEST_URL, { cache: 'no-store' })
    if (!res.ok) return { state: 'unreachable' }
    const raw = (await res.json()) as Partial<UpdateInfo>
    const versionCode = Number(raw.versionCode)
    if (!Number.isFinite(versionCode) || !raw.versionName || !raw.url) return { state: 'unreachable' }
    if (versionCode <= local.versionCode) return { state: 'current', installed: local.versionName }

    return {
      state: 'available',
      info: {
        versionCode,
        versionName: String(raw.versionName),
        url: absoluteUrl(String(raw.url)),
        sha256: raw.sha256,
        notes: raw.notes,
        size: raw.size,
        publishedAt: raw.publishedAt,
      },
    }
  } catch {
    // Sin red o manifiesto inválido: no se pudo comprobar, que no es lo mismo que «al día».
    return { state: 'unreachable' }
  }
}

/** Devuelve la versión publicada si es más nueva que la instalada; si no, null. */
export async function checkForUpdate(): Promise<UpdateInfo | null> {
  const status = await checkUpdateStatus()
  return status.state === 'available' ? status.info : null
}

/**
 * Descarga e instala la actualización.
 * - `needs-permission`: hay que activar «Instalar apps desconocidas» y reintentar.
 * - `opened-browser`: se abrió la descarga en el navegador (alternativa).
 */
export async function installUpdate(info: UpdateInfo): Promise<InstallOutcome> {
  if (Capacitor.getPlatform() !== 'android') {
    window.open(info.url, '_blank', 'noopener')
    return 'opened-browser'
  }

  try {
    const { granted } = await AppUpdate.canInstall()
    if (!granted) {
      await AppUpdate.openInstallSettings()
      return 'needs-permission'
    }

    await AppUpdate.downloadAndInstall({
      url: info.url,
      sha256: info.sha256,
      fileName: `monitor-sismico-${info.versionName}.apk`,
    })
    return 'started'
  } catch (err) {
    const code = (err as { code?: string }).code
    if (code === 'INSTALL_PERMISSION') return 'needs-permission'
    // Si la descarga nativa falla, que el navegador del sistema la haga.
    try {
      await AppUpdate.openDownloadPage({ url: info.url })
    } catch {
      window.open(info.url, '_blank', 'noopener')
    }
    return 'opened-browser'
  }
}
