/** Franja bajo el header: sin red se ve la última copia y los reportes esperan en el teléfono. */
export default function OfflineBanner({ sinConexion, pendientes }: { sinConexion: boolean; pendientes: number }) {
  if (!sinConexion && !pendientes) return null
  const partes = [
    sinConexion ? '📡 Sin conexión: ves lo último que se guardó' : null,
    pendientes ? `${pendientes} reporte${pendientes > 1 ? 's' : ''} esperando señal para enviarse` : null,
  ].filter(Boolean)
  return (
    <div role="status" style={{
      background: 'var(--c-alert-bg, #fff4d6)', color: 'var(--c-alert-text, #6b4e00)',
      fontSize: 13, fontWeight: 600, padding: '6px 16px', textAlign: 'center',
    }}>
      {partes.join(' · ')}
    </div>
  )
}
