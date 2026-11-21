interface Props {
  pin?: string
  radicado?: string
  onClose: () => void
}

export default function PinModal({ pin, radicado, onClose }: Props) {
  return (
    <div className="modal-overlay">
      <div className="modal-box" style={{ maxWidth: 380, textAlign: 'center' }}>
        <div style={{ padding: '32px 28px' }}>
          <div style={{ fontSize: 48, marginBottom: 12 }}>✅</div>
          <h3 style={{ fontSize: 20, fontWeight: 800, color: 'var(--c-brand-text)', marginBottom: 8 }}>¡Publicado con éxito!</h3>
          {pin && (
            <>
              <p style={{ fontSize: 14, color: 'var(--c-muted)', marginBottom: 16 }}>
                Guarda este código — es el único modo de editar tu publicación. Nadie más podrá modificarla sin él.
              </p>
              <div style={{
                background: 'var(--c-tint-1)', border: '2px dashed #5f7a1a', borderRadius: 12,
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
                background: 'var(--c-tint-1)', border: '2px dashed #647e1e', borderRadius: 12,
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
            📲 Si registraste tu teléfono, también te enviamos el código por WhatsApp para que edites o confirmes tu reporte.
          </p>
          <button onClick={onClose} className="btn btn-primary" style={{ width: '100%' }}>Entendido, ya lo guardé</button>
        </div>
      </div>
    </div>
  )
}
