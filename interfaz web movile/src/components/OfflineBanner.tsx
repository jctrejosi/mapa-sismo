import { WifiOffIcon } from 'lucide-react'

/** Franja bajo el header: sin red se ve la última copia y los reportes esperan en el teléfono. */
export default function OfflineBanner({ sinConexion, pendientes }: { sinConexion: boolean; pendientes: number }) {
  if (!sinConexion && !pendientes) return null
  const partes = [
    sinConexion ? 'Sin conexión: ves lo último que se guardó' : null,
    pendientes ? `${pendientes} reporte${pendientes > 1 ? 's' : ''} esperando señal para enviarse` : null,
  ].filter(Boolean)
  return (
    <div role="status" style={{
      background: 'var(--c-warn-bg)', color: 'var(--c-warn-text)',
      fontSize: 13, fontWeight: 700, padding: '6px 16px', textAlign: 'center',
      display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
    }}>
      <WifiOffIcon size={15} aria-hidden />
      {partes.join(' · ')}
    </div>
  )
}
