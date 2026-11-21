interface Props {
  /** Clase extra (por ejemplo `hide-on-mobile` en el encabezado). */
  className?: string
}

import { TriangleAlertIcon } from 'lucide-react'

/** Aviso del evento vigente. Se muestra en el encabezado (PC) y en el menú lateral (móvil). */
export default function EmergencyBadge({ className }: Props) {
  return (
    <span className={`emergency-badge${className ? ` ${className}` : ''}`}>
      <TriangleAlertIcon size={13} aria-hidden /> Terremoto 10/08/26
    </span>
  )
}
