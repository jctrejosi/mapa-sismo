/**
 * Preferencia de tema (claro / oscuro / automático).
 *
 * - `system`: sin atributo en <html>; manda `prefers-color-scheme` (ver index.css).
 * - `light` / `dark`: se fuerza con `data-theme` en <html>.
 *
 * La elección se guarda en localStorage. index.html aplica lo mismo con un
 * script en línea antes de pintar, para que no haya un destello de tema claro.
 */
export type ThemePreference = 'system' | 'light' | 'dark'
export type ResolvedTheme = 'light' | 'dark'

const STORAGE_KEY = 'cr_theme'

/** Color de la barra del navegador / estado del sistema en cada tema. */
const THEME_COLOR: Record<ResolvedTheme, string> = {
  light: '#ffffff',
  dark: '#1c2119',
}

const NEXT: Record<ThemePreference, ThemePreference> = {
  system: 'light',
  light: 'dark',
  dark: 'system',
}

export function nextPreference(current: ThemePreference): ThemePreference {
  return NEXT[current]
}

export function readPreference(): ThemePreference {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    if (stored === 'light' || stored === 'dark') return stored
  } catch {
    /* almacenamiento bloqueado: se sigue al sistema */
  }
  return 'system'
}

export function savePreference(preference: ThemePreference): void {
  try {
    if (preference === 'system') localStorage.removeItem(STORAGE_KEY)
    else localStorage.setItem(STORAGE_KEY, preference)
  } catch {
    /* sin almacenamiento la elección dura solo esta sesión */
  }
}

export function resolveTheme(preference: ThemePreference): ResolvedTheme {
  if (preference !== 'system') return preference
  const prefersDark = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches
  return prefersDark ? 'dark' : 'light'
}

/** Aplica la preferencia al documento y al color de la barra del navegador. */
export function applyPreference(preference: ThemePreference): void {
  const root = document.documentElement
  if (preference === 'system') root.removeAttribute('data-theme')
  else root.setAttribute('data-theme', preference)

  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', THEME_COLOR[resolveTheme(preference)])
}
