import { useSyncExternalStore } from 'react'
import { getSaverPreference, getSaverReasons, getSaverSnapshot, isSaverOn, nextSaverPreference, setSaverPreference, subscribeSaver, type SaverPreference } from '../saver'

const NAME: Record<SaverPreference, string> = {
  auto: 'automático',
  on: 'activado',
  off: 'desactivado',
}

function describe(preference: SaverPreference, active: boolean, reasons: readonly string[]): string {
  if (preference !== 'auto') return `Modo ahorro ${NAME[preference]}`
  return active ? `Modo ahorro automático: activo (${reasons.join(', ')})` : 'Modo ahorro automático: inactivo'
}

/** Hoja con borde punteado (automático), llena (activado) o solo contorno (desactivado). */
function LeafIcon({ preference, active }: { preference: SaverPreference; active: boolean }) {
  const filled = preference === 'on' || (preference === 'auto' && active)
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" strokeDasharray={preference === 'auto' ? '3 2.4' : undefined} aria-hidden="true">
      <path d="M5 19c0-8 5-14 14-14 0 9-6 14-14 14Z" />
      <path d="M5 19c3-5 6-8 11-10" stroke={filled ? 'var(--c-surface)' : 'currentColor'} strokeDasharray="none" />
    </svg>
  )
}

interface Props {
  /** `icon`: botón del encabezado (PC). `row`: fila con texto para el menú lateral (móvil). */
  variant: 'icon' | 'row'
}

/** Alterna el modo ahorro: automático → activado → desactivado. */
export default function SaverToggle({ variant }: Props) {
  useSyncExternalStore(subscribeSaver, getSaverSnapshot)
  const preference = getSaverPreference()
  const active = isSaverOn()
  const label = describe(preference, active, getSaverReasons())
  const upcoming = nextSaverPreference(preference)
  const handleClick = () => setSaverPreference(upcoming)

  if (variant === 'icon') {
    return (
      <button type="button" className="theme-toggle hide-on-mobile" onClick={handleClick} aria-label={`${label}. Cambiar a ${NAME[upcoming]}`} title={`${label}. Cambiar a ${NAME[upcoming]}`}>
        <LeafIcon preference={preference} active={active} />
      </button>
    )
  }

  return (
    <button type="button" className="saver-row" onClick={handleClick} aria-label={`${label}. Cambiar a ${NAME[upcoming]}`}>
      <span className="saver-row-icon"><LeafIcon preference={preference} active={active} /></span>
      <span className="saver-row-text">
        <span className="saver-row-title">Modo ahorro</span>
        <span className="saver-row-state">{label.replace('Modo ahorro ', '')}</span>
      </span>
    </button>
  )
}
