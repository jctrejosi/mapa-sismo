import { PENDIENTE } from '../offline'
import { CircleCheckBigIcon, WifiOffIcon } from 'lucide-react'

interface Props {
  pin?: string
  radicado?: string
  onClose: () => void
}

export default function PinModal({ pin, radicado, onClose }: Props) {
  if (pin === PENDIENTE || radicado === PENDIENTE) {
    return (
      <div className="modal-overlay">
        <div className="modal-box" style={{ maxWidth: 380, textAlign: 'center' }}>
          <div style={{ padding: '32px 28px' }}>
            <div className="pin-hero pin-hero-warn"><WifiOffIcon size={30} aria-hidden /></div>
            <h3 style={{ fontSize: 20, fontWeight: 800, color: 'var(--c-brand-text)', marginBottom: 8 }}>Guardado sin conexión</h3>
            <p style={{ fontSize: 14, color: 'var(--c-muted)', marginBottom: 20 }}>
              Tu reporte quedó guardado en este teléfono y se enviará solo cuando vuelva la señal.
              Mantén la app abierta si puedes. Al enviarse verás tu {radicado ? 'número de radicado' : 'código de edición'} en
              las notificaciones (la campana) y, si registraste tu teléfono, también te llegará por WhatsApp.
            </p>
            <button onClick={onClose} className="btn btn-primary" style={{ width: '100%' }}>Entendido</button>
          </div>
        </div>
      </div>
    )
  }
  return (
    <div className="modal-overlay">
      <div className="modal-box" style={{ maxWidth: 380, textAlign: 'center' }}>
        <div style={{ padding: '32px 28px' }}>
          <div className="pin-hero"><CircleCheckBigIcon size={30} aria-hidden /></div>
          <h3 style={{ fontSize: 20, fontWeight: 800, color: 'var(--c-brand-text)', marginBottom: 8 }}>¡Publicado con éxito!</h3>
          {pin && (
            <>
              <p style={{ fontSize: 14, color: 'var(--c-muted)', marginBottom: 16 }}>
                Guarda este código — es el único modo de editar tu publicación. Nadie más podrá modificarla sin él.
              </p>
              <div style={{
                background: 'var(--c-tint-1)', border: '2px dashed var(--c-brand-text)', borderRadius: 12,
                padding: '16px 24px', marginBottom: 20
              }}>
                <p style={{ fontSize: 12, color: 'var(--c-brand-text)', fontWeight: 700, marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                  Tu código de edición
                </p>
                <p style={{ fontSize: 40, fontWeight: 800, color: 'var(--c-brand-text)', letterSpacing: 12, margin: 0 }}>{pin}</p>
              </div>
            </>
          )}
          {radicado && (
            <>
              <p style={{ fontSize: 14, color: 'var(--c-muted)', marginBottom: 16 }}>
                Guarda este número de radicado para consultar el estado de tu reporte.
              </p>
              <div style={{
                background: 'var(--c-tint-1)', border: '2px dashed var(--c-brand-text)', borderRadius: 12,
                padding: '16px 24px', marginBottom: 20
              }}>
                <p style={{ fontSize: 12, color: 'var(--c-brand-text)', fontWeight: 700, marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                  Número de radicado
                </p>
                <p style={{ fontSize: 28, fontWeight: 800, color: 'var(--c-brand-text)', letterSpacing: 4, margin: 0 }}>{radicado}</p>
              </div>
            </>
          )}
          <p style={{ fontSize: 12, color: 'var(--c-subtle)', margin: '-4px 0 16px' }}>
            Si registraste tu teléfono, también te enviamos el código por WhatsApp para que edites o confirmes tu reporte.
          </p>
          <button onClick={onClose} className="btn btn-primary" style={{ width: '100%' }}>Entendido, ya lo guardé</button>
        </div>
      </div>
    </div>
  )
}
