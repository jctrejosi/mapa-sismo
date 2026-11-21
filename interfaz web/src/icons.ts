import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  BarChart3Icon, BedDoubleIcon, BellIcon, BrainIcon, CircleCheckBigIcon, ClipboardListIcon, CopyIcon, FlameIcon, HandIcon, HourglassIcon,
  InboxIcon, LockIcon, MessageCircleIcon, ReceiptIcon, SettingsIcon, SirenIcon, TimerIcon, TrendingUpIcon, TriangleAlertIcon, UsersIcon, BrickWallIcon, CalendarIcon, CarIcon, CloudFogIcon, DropletIcon, DropletsIcon,
  EyeIcon, EyeOffIcon, HandHeartIcon, HospitalIcon, HouseIcon, LandmarkIcon, LifeBuoyIcon, MapPinIcon, NewspaperIcon,
  PackageIcon, PawPrintIcon, PillIcon, RadioTowerIcon, SearchIcon, ShirtIcon, StethoscopeIcon, StoreIcon, TentIcon,
  TractorIcon, TreePineIcon, UserIcon, UserRoundIcon, UtensilsIcon, type LucideIcon,
} from 'lucide-react'

const cache = new Map<string, string>()

/** SVG de un ícono lucide como texto, para el HTML de marcadores y popups de Leaflet. */
export function svg(Icon: LucideIcon, size: number | string = '1em', color = 'currentColor', strokeWidth = 2.2): string {
  const key = `${Icon.displayName}|${size}|${color}|${strokeWidth}`
  let html = cache.get(key)
  if (!html) {
    html = renderToStaticMarkup(createElement(Icon, { size, color, strokeWidth, 'aria-hidden': true, style: { verticalAlign: '-0.17em', flexShrink: 0 } }))
    cache.set(key, html)
  }
  return html
}

// Los datos (tipos de necesidad, puntos de apoyo, capas) guardan un emoji como clave del ícono;
// aquí se traduce a un ícono lucide para pintarlo. Sin selector de variación (U+FE0F).
const EMOJI: Record<string, LucideIcon> = {
  '💧': DropletsIcon, '🍞': UtensilsIcon, '⛺': TentIcon, '💊': PillIcon, '🩺': StethoscopeIcon, '🧥': ShirtIcon,
  '🚜': TractorIcon, '🧱': BrickWallIcon, '🆘': LifeBuoyIcon, '🏥': HospitalIcon, '🧠': BrainIcon, '🛏': BedDoubleIcon,
  '🚗': CarIcon, '🤝': HandHeartIcon, '🐾': PawPrintIcon, '🏪': StoreIcon, '🩸': DropletIcon, '👵': UserRoundIcon,
  '🏛': LandmarkIcon, '📦': PackageIcon, '👤': UserIcon, '🌲': TreePineIcon, '🌫': CloudFogIcon, '📡': RadioTowerIcon,
  '🔍': SearchIcon, '🔔': BellIcon, '📍': MapPinIcon, '📰': NewspaperIcon, '🏠': HouseIcon, '🏚': HouseIcon,
  '📅': CalendarIcon, '🙈': EyeOffIcon, '👁': EyeIcon,
  // Panel admin
  '📈': TrendingUpIcon, '📥': InboxIcon, '🔁': CopyIcon, '⚠': TriangleAlertIcon, '✅': CircleCheckBigIcon, '⏱': TimerIcon,
  '🙋': HandIcon, '💬': MessageCircleIcon, '📊': BarChart3Icon, '👥': UsersIcon, '🧾': ReceiptIcon, '⚙': SettingsIcon,
  '🔒': LockIcon, '🔥': FlameIcon, '🚨': SirenIcon, '⏳': HourglassIcon, '📋': ClipboardListIcon,
}

export function iconOf(emoji?: string | null, fallback: LucideIcon = StoreIcon): LucideIcon {
  return (emoji && EMOJI[emoji.replace(/️/g, '')]) || fallback
}

/** Ícono para un emoji de los datos, en JSX: <Emo e={needIcon(tipo)} />. */
export function Emo({ e, size = '1em', fallback }: { e?: string | null; size?: number | string; fallback?: LucideIcon }) {
  return createElement(iconOf(e, fallback), { className: 'ico', size, 'aria-hidden': true })
}

/** Lo mismo como texto SVG, para HTML de Leaflet. */
export function svgOf(emoji?: string | null, size: number | string = '1em', color = 'currentColor'): string {
  return svg(iconOf(emoji), size, color)
}
