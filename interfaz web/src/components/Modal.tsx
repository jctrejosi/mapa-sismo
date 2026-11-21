import { type ReactNode } from 'react'
import { XIcon } from 'lucide-react'

interface Props {
  title: string
  onClose: () => void
  onConfirm?: () => void
  confirmLabel?: string
  confirmClass?: string
  /** Deshabilita el botón de confirmar (p. ej. hasta que se acepten los términos). */
  confirmDisabled?: boolean
  children: ReactNode
  wide?: boolean
  hideCancel?: boolean
  /** Botón(es) extra junto al de confirmar (ej. desplegar el mapa de ubicación). */
  footerExtra?: ReactNode
}

export default function Modal({ title, onClose, onConfirm, confirmLabel = 'Guardar', confirmClass = 'btn btn-primary', confirmDisabled, children, wide, hideCancel, footerExtra }: Props) {
  return (
    <div className="modal-overlay" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="modal-box" style={{ maxWidth: wide ? 600 : 460 }}>
        <div className="modal-header">
          <h3 style={{ fontSize: 17, fontWeight: 700, color: 'var(--c-text)', margin: 0 }}>{title}</h3>
          <button onClick={onClose} style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 20, color: 'var(--c-subtle)', padding: 0, lineHeight: 1 }}><XIcon className="ico" size="1em" aria-hidden /></button>
        </div>
        <div className="modal-body">{children}</div>
        {onConfirm && (
          <div className="modal-footer">
            {!hideCancel && <button onClick={onClose} className="btn btn-outline">Cancelar</button>}
            {footerExtra}
            <button onClick={onConfirm} className={confirmClass} disabled={confirmDisabled}>{confirmLabel}</button>
          </div>
        )}
      </div>
    </div>
  )
}
