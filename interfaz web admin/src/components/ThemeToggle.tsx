import { useEffect, useState } from 'react'
import { applyPreference, nextPreference, readPreference, savePreference, type ThemePreference } from '../theme'

const NAME: Record<ThemePreference, string> = {
  system: 'automático',
  light: 'claro',
  dark: 'oscuro',
}

function ThemeIcon({ preference }: { preference: ThemePreference }) {
  const common = { width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true }
  if (preference === 'light') {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
      </svg>
    )
  }
  if (preference === 'dark') {
    return (
      <svg {...common}>
        <path d="M20.5 14.2A8.5 8.5 0 1 1 9.8 3.5a6.8 6.8 0 0 0 10.7 10.7Z" />
      </svg>
    )
  }
  return (
    <svg {...common}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 3.5v17a8.5 8.5 0 0 0 0-17Z" fill="currentColor" stroke="none" />
    </svg>
  )
}

/** Botón que alterna: automático (sigue al sistema) → claro → oscuro. */
export default function ThemeToggle() {
  const [preference, setPreference] = useState<ThemePreference>(readPreference)

  useEffect(() => {
    applyPreference(preference)
  }, [preference])

  // En automático, si el sistema cambia de tema mientras la app está abierta.
  useEffect(() => {
    if (preference !== 'system' || typeof window.matchMedia !== 'function') return
    const query = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => applyPreference('system')
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [preference])

  const upcoming = nextPreference(preference)
  const label = `Tema ${NAME[preference]}. Cambiar a ${NAME[upcoming]}`

  const handleClick = () => {
    savePreference(upcoming)
    setPreference(upcoming)
  }

  return (
    <button type="button" className="theme-toggle" onClick={handleClick} aria-label={label} title={label}>
      <ThemeIcon preference={preference} />
    </button>
  )
}
